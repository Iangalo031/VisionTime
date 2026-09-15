-- VisionTime Phase 7 - Leave requests, approvals, balances, and attendance sync
-- Safe to run after Phases 1-6. Adds configuration only; no fake requests.

BEGIN;

ALTER TABLE leave_types
  ADD COLUMN IF NOT EXISTS code text,
  ADD COLUMN IF NOT EXISTS color text NOT NULL DEFAULT '#2563eb',
  ADD COLUMN IF NOT EXISTS tracks_balance boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS allow_half_day boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE leave_types
SET code = upper(regexp_replace(name, '[^a-zA-Z0-9]+', '_', 'g'))
WHERE code IS NULL OR btrim(code) = '';

ALTER TABLE leave_types ALTER COLUMN code SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS leave_types_company_code_uidx
  ON leave_types (company_id, code);

ALTER TABLE leave_balances
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE leave_requests
  ADD COLUMN IF NOT EXISTS branch_id uuid,
  ADD COLUMN IF NOT EXISTS portion text NOT NULL DEFAULT 'FULL_DAY',
  ADD COLUMN IF NOT EXISTS submitted_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS cancelled_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_reason text,
  ADD COLUMN IF NOT EXISTS request_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE leave_requests lr
SET branch_id = e.branch_id
FROM employees e
WHERE e.company_id = lr.company_id AND e.id = lr.employee_id
  AND lr.branch_id IS NULL;

ALTER TABLE leave_requests ALTER COLUMN branch_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_portion_check') THEN
    ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_portion_check
      CHECK (portion IN ('FULL_DAY','FIRST_HALF','SECOND_HALF'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_company_branch_fk') THEN
    ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_company_branch_fk
      FOREIGN KEY (company_id, branch_id) REFERENCES branches(company_id, id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_submitted_by_fk') THEN
    ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_submitted_by_fk
      FOREIGN KEY (company_id, submitted_by_user_id) REFERENCES users(company_id, id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_cancelled_by_fk') THEN
    ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_cancelled_by_fk
      FOREIGN KEY (company_id, cancelled_by_user_id) REFERENCES users(company_id, id) ON DELETE SET NULL;
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS leave_requests_company_id_uidx
  ON leave_requests (company_id, id);

CREATE INDEX IF NOT EXISTS leave_requests_company_branch_status_idx
  ON leave_requests (company_id, branch_id, status, start_date DESC);

CREATE INDEX IF NOT EXISTS leave_requests_employee_dates_idx
  ON leave_requests (company_id, employee_id, start_date, end_date)
  WHERE status IN ('PENDING','APPROVED');

CREATE TABLE IF NOT EXISTS leave_balance_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  employee_id uuid NOT NULL,
  leave_type_id uuid NOT NULL,
  balance_year integer NOT NULL CHECK (balance_year BETWEEN 2000 AND 2200),
  adjustment_delta numeric(8,2) NOT NULL CHECK (adjustment_delta <> 0),
  previous_adjusted_balance numeric(8,2) NOT NULL,
  new_adjusted_balance numeric(8,2) NOT NULL,
  reason text NOT NULL,
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, employee_id)
    REFERENCES employees(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, leave_type_id)
    REFERENCES leave_types(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, created_by_user_id)
    REFERENCES users(company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS leave_balance_adjustments_employee_year_idx
  ON leave_balance_adjustments (company_id, employee_id, balance_year, created_at DESC);

DROP TRIGGER IF EXISTS leave_types_set_updated_at ON leave_types;
CREATE TRIGGER leave_types_set_updated_at
  BEFORE UPDATE ON leave_types
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS leave_balances_set_updated_at ON leave_balances;
CREATE TRIGGER leave_balances_set_updated_at
  BEFORE UPDATE ON leave_balances
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Initial company-level choices. Balances are editable and should be reviewed
-- against each company's policy before approving requests.
INSERT INTO leave_types (
  company_id, code, name, color, is_paid, default_annual_balance,
  tracks_balance, allow_half_day, status
)
SELECT c.id, defaults.code, defaults.name, defaults.color, defaults.is_paid,
       defaults.default_balance, defaults.tracks_balance, true, 'ACTIVE'
FROM companies c
CROSS JOIN (VALUES
  ('VACATION', 'Vacation', '#2563eb', true, 5.00::numeric, true),
  ('SICK', 'Sick', '#e11d48', true, 5.00::numeric, true),
  ('EMERGENCY', 'Emergency', '#f59e0b', false, 3.00::numeric, true),
  ('OTHER', 'Other', '#64748b', false, 0.00::numeric, false)
) AS defaults(code, name, color, is_paid, default_balance, tracks_balance)
ON CONFLICT (company_id, code) DO NOTHING;

COMMIT;

-- Verification: 36 tables after Phase 6's expected 35, plus the added fields.
SELECT count(*) AS visiontime_table_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public' AND table_name = 'leave_balance_adjustments';

SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'leave_types' AND column_name IN (
      'code','color','tracks_balance','allow_half_day','updated_at'
    ))
    OR (table_name = 'leave_balances' AND column_name = 'updated_at')
    OR (table_name = 'leave_requests' AND column_name IN (
      'branch_id','portion','submitted_by_user_id','submitted_at',
      'cancelled_by_user_id','cancelled_at','cancellation_reason','request_metadata'
    ))
  )
ORDER BY table_name, column_name;
