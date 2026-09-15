-- VisionTime Employee Scanner Void Hotfix 1.0
-- Adds append-only reversal links. Safe to run again. No records are deleted.

BEGIN;

ALTER TABLE inventory_movements
  ADD COLUMN IF NOT EXISTS reversal_of_movement_id uuid;

ALTER TABLE inventory_movements
  DROP CONSTRAINT IF EXISTS inventory_movements_movement_type_check;

ALTER TABLE inventory_movements
  ADD CONSTRAINT inventory_movements_movement_type_check CHECK (movement_type IN (
    'STOCK_IN','STOCK_OUT','ADJUSTMENT_IN','ADJUSTMENT_OUT',
    'TRANSFER_IN','TRANSFER_OUT','ORDER_RECEIPT','OPENING_STOCK','VOID_REVERSAL'
  ));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'inventory_movements_reversal_fk'
      AND conrelid = 'inventory_movements'::regclass
  ) THEN
    ALTER TABLE inventory_movements
      ADD CONSTRAINT inventory_movements_reversal_fk
      FOREIGN KEY (company_id, reversal_of_movement_id)
      REFERENCES inventory_movements(company_id, id) ON DELETE RESTRICT;
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS inventory_movements_one_reversal_uidx
  ON inventory_movements (company_id, reversal_of_movement_id)
  WHERE reversal_of_movement_id IS NOT NULL;

COMMIT;

SELECT count(*) AS visiontime_table_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

SELECT
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'inventory_movements'
      AND column_name = 'reversal_of_movement_id'
  ) AS reversal_link_ready,
  EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'inventory_movements_one_reversal_uidx'
  ) AS one_void_only_ready,
  EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'inventory_movements_movement_type_check'
      AND pg_get_constraintdef(oid) LIKE '%VOID_REVERSAL%'
  ) AS void_movement_type_ready;
