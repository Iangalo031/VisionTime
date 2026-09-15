-- VisionTime Employee Stock Scanner 1.0
-- Adds one-time employee account activation and branch-locked stock consumption.
-- Run after VisionTime_Inventory_Module.sql. Safe to run again.

BEGIN;

INSERT INTO permissions (code, description)
VALUES ('inventory.consume', 'Scan and deduct stock in the employee assigned branch')
ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description;

ALTER TABLE users ADD COLUMN IF NOT EXISTS employee_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_company_employee_fk' AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users ADD CONSTRAINT users_company_employee_fk
      FOREIGN KEY (company_id, employee_id)
      REFERENCES employees(company_id, id) ON DELETE SET NULL;
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS users_company_employee_uidx
  ON users (company_id, employee_id)
  WHERE employee_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS inventory_employee_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL,
  email text NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, employee_id) REFERENCES employees(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, created_by_user_id) REFERENCES users(company_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS inventory_employee_invites_employee_time_idx
  ON inventory_employee_invites (company_id, employee_id, created_at DESC);

INSERT INTO roles (company_id, name, description, is_system_role)
SELECT c.id, 'Inventory Scanner',
       'Employee-only access to scan and consume stock in the assigned branch.', true
FROM companies c
WHERE c.deleted_at IS NULL
ON CONFLICT (company_id, name) DO UPDATE SET
  description = EXCLUDED.description,
  is_system_role = true;

INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'inventory.consume'
FROM roles r
WHERE r.name = 'Inventory Scanner'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION provision_inventory_scanner_role()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_role_id uuid;
BEGIN
  INSERT INTO roles (company_id, name, description, is_system_role)
  VALUES (NEW.id, 'Inventory Scanner',
          'Employee-only access to scan and consume stock in the assigned branch.', true)
  ON CONFLICT (company_id, name) DO UPDATE SET is_system_role = true
  RETURNING id INTO v_role_id;

  INSERT INTO role_permissions (role_id, permission_code)
  VALUES (v_role_id, 'inventory.consume')
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS companies_provision_inventory_scanner_role ON companies;
CREATE TRIGGER companies_provision_inventory_scanner_role
  AFTER INSERT ON companies
  FOR EACH ROW EXECUTE FUNCTION provision_inventory_scanner_role();

-- Existing Owner roles retain full access to newly introduced permissions.
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'inventory.consume'
FROM roles r
WHERE r.is_system_role AND r.name = 'Owner'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION sync_inventory_scanner_branch()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_user_id uuid;
  v_role_id uuid;
BEGIN
  IF NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
    SELECT id INTO v_user_id
    FROM users
    WHERE company_id = NEW.company_id
      AND employee_id = NEW.id
      AND deleted_at IS NULL;

    SELECT id INTO v_role_id
    FROM roles
    WHERE company_id = NEW.company_id
      AND name = 'Inventory Scanner';

    IF v_user_id IS NOT NULL AND v_role_id IS NOT NULL THEN
      DELETE FROM user_roles
      WHERE company_id = NEW.company_id
        AND user_id = v_user_id
        AND role_id = v_role_id;

      INSERT INTO user_roles (company_id, user_id, role_id, branch_id)
      VALUES (NEW.company_id, v_user_id, v_role_id, NEW.branch_id);
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS employees_sync_inventory_scanner_branch ON employees;
CREATE TRIGGER employees_sync_inventory_scanner_branch
  AFTER UPDATE OF branch_id ON employees
  FOR EACH ROW EXECUTE FUNCTION sync_inventory_scanner_branch();

COMMIT;

-- Verification: adds one table to the 44-table Inventory installation.
SELECT count(*) AS visiontime_table_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

SELECT
  EXISTS (SELECT 1 FROM permissions WHERE code = 'inventory.consume') AS consume_permission_ready,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'employee_id'
  ) AS employee_user_link_ready,
  to_regclass('public.inventory_employee_invites') IS NOT NULL AS employee_invites_ready,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'employees_sync_inventory_scanner_branch' AND NOT tgisinternal
  ) AS branch_sync_ready,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'companies_provision_inventory_scanner_role' AND NOT tgisinternal
  ) AS future_company_role_ready,
  count(DISTINCT r.company_id) AS companies_with_scanner_role
FROM roles r
JOIN role_permissions rp ON rp.role_id = r.id
WHERE r.name = 'Inventory Scanner' AND rp.permission_code = 'inventory.consume';
