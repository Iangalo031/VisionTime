-- VisionTime Inventory Module 1.0
-- Multi-tenant, multi-branch inventory, low-stock suggestions, and purchase orders.
-- Run after VisionTime Phase 10.6. Safe to run again. No sample inventory is created.

BEGIN;

INSERT INTO permissions (code, description) VALUES
  ('inventory.view', 'View branch inventory and stock history'),
  ('inventory.manage', 'Manage inventory items and branch stock'),
  ('inventory.import', 'Import inventory items from CSV'),
  ('inventory.order', 'Create and receive inventory purchase orders')
ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description;

INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, p.code
FROM roles r
CROSS JOIN permissions p
WHERE r.is_system_role
  AND r.name = 'Owner'
  AND p.code IN ('inventory.view', 'inventory.manage', 'inventory.import', 'inventory.order')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS inventory_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, name)
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  category_id uuid,
  sku text NOT NULL,
  barcode text,
  name text NOT NULL,
  description text,
  unit text NOT NULL DEFAULT 'pcs',
  cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (cost >= 0),
  selling_price numeric(14,4) CHECK (selling_price IS NULL OR selling_price >= 0),
  reorder_level numeric(14,4) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  target_stock numeric(14,4) NOT NULL DEFAULT 0 CHECK (target_stock >= reorder_level),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (company_id, id),
  UNIQUE (company_id, sku),
  FOREIGN KEY (company_id, category_id)
    REFERENCES inventory_categories(company_id, id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS inventory_items_company_barcode_uidx
  ON inventory_items (company_id, barcode)
  WHERE barcode IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS inventory_items_company_active_name_idx
  ON inventory_items (company_id, active, name)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS inventory_branch_stocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  item_id uuid NOT NULL,
  quantity numeric(14,4) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  reserved_quantity numeric(14,4) NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0),
  reorder_level numeric(14,4) CHECK (reorder_level IS NULL OR reorder_level >= 0),
  target_stock numeric(14,4),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, branch_id, item_id),
  CHECK (target_stock IS NULL OR target_stock >= COALESCE(reorder_level, 0)),
  FOREIGN KEY (company_id, branch_id) REFERENCES branches(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, item_id) REFERENCES inventory_items(company_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS inventory_branch_stocks_lookup_idx
  ON inventory_branch_stocks (company_id, branch_id, item_id);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL,
  item_id uuid NOT NULL,
  movement_type text NOT NULL CHECK (movement_type IN (
    'STOCK_IN','STOCK_OUT','ADJUSTMENT_IN','ADJUSTMENT_OUT',
    'TRANSFER_IN','TRANSFER_OUT','ORDER_RECEIPT','OPENING_STOCK'
  )),
  quantity numeric(14,4) NOT NULL CHECK (quantity > 0),
  previous_quantity numeric(14,4) NOT NULL CHECK (previous_quantity >= 0),
  new_quantity numeric(14,4) NOT NULL CHECK (new_quantity >= 0),
  unit_cost numeric(14,4) CHECK (unit_cost IS NULL OR unit_cost >= 0),
  reference text,
  note text,
  barcode text,
  source text NOT NULL DEFAULT 'MANUAL'
    CHECK (source IN ('MANUAL','BARCODE','CSV','PURCHASE_ORDER','SYSTEM')),
  created_by_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, branch_id) REFERENCES branches(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, item_id) REFERENCES inventory_items(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, created_by_user_id) REFERENCES users(company_id, id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS inventory_movements_company_branch_time_idx
  ON inventory_movements (company_id, branch_id, created_at DESC);

CREATE INDEX IF NOT EXISTS inventory_movements_company_item_time_idx
  ON inventory_movements (company_id, item_id, created_at DESC);

CREATE TABLE IF NOT EXISTS inventory_purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL,
  order_number text NOT NULL,
  supplier_name text,
  status text NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT','SUBMITTED','RECEIVED','CANCELLED')),
  note text,
  total_cost numeric(16,4) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  created_by_user_id uuid NOT NULL,
  submitted_at timestamptz,
  received_by_user_id uuid,
  received_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  UNIQUE (company_id, order_number),
  FOREIGN KEY (company_id, branch_id) REFERENCES branches(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, created_by_user_id) REFERENCES users(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, received_by_user_id) REFERENCES users(company_id, id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS inventory_orders_company_branch_status_idx
  ON inventory_purchase_orders (company_id, branch_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS inventory_purchase_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  purchase_order_id uuid NOT NULL,
  item_id uuid NOT NULL,
  suggested_quantity numeric(14,4) NOT NULL DEFAULT 0 CHECK (suggested_quantity >= 0),
  ordered_quantity numeric(14,4) NOT NULL CHECK (ordered_quantity > 0),
  received_quantity numeric(14,4) NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
  unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, purchase_order_id, item_id),
  FOREIGN KEY (company_id, purchase_order_id)
    REFERENCES inventory_purchase_orders(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, item_id)
    REFERENCES inventory_items(company_id, id) ON DELETE RESTRICT
);

DROP TRIGGER IF EXISTS inventory_categories_set_updated_at ON inventory_categories;
CREATE TRIGGER inventory_categories_set_updated_at BEFORE UPDATE ON inventory_categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS inventory_items_set_updated_at ON inventory_items;
CREATE TRIGGER inventory_items_set_updated_at BEFORE UPDATE ON inventory_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS inventory_branch_stocks_set_updated_at ON inventory_branch_stocks;
CREATE TRIGGER inventory_branch_stocks_set_updated_at BEFORE UPDATE ON inventory_branch_stocks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS inventory_orders_set_updated_at ON inventory_purchase_orders;
CREATE TRIGGER inventory_orders_set_updated_at BEFORE UPDATE ON inventory_purchase_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE OR REPLACE FUNCTION protect_inventory_movements()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'VisionTime inventory movements are append-only';
END
$$;

DROP TRIGGER IF EXISTS inventory_movements_append_only ON inventory_movements;
CREATE TRIGGER inventory_movements_append_only
  BEFORE UPDATE OR DELETE ON inventory_movements
  FOR EACH ROW EXECUTE FUNCTION protect_inventory_movements();

COMMIT;

-- Verification: Inventory adds six tables to the 38-table VisionTime database.
SELECT count(*) AS visiontime_table_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

SELECT
  to_regclass('public.inventory_items') IS NOT NULL AS inventory_items_ready,
  to_regclass('public.inventory_branch_stocks') IS NOT NULL AS branch_stocks_ready,
  to_regclass('public.inventory_purchase_orders') IS NOT NULL AS purchase_orders_ready,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'inventory_movements_append_only' AND NOT tgisinternal
  ) AS movements_append_only,
  count(DISTINCT rp.permission_code) AS inventory_permission_count,
  count(DISTINCT r.id) FILTER (WHERE r.is_system_role AND r.name = 'Owner') AS owner_roles_with_inventory
FROM role_permissions rp
JOIN roles r ON r.id = rp.role_id
WHERE rp.permission_code LIKE 'inventory.%';
