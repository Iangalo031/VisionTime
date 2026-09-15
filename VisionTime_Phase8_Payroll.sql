-- VisionTime Phase 8 - Payroll periods, approval workflow, and payslip-ready records
-- Safe to run after Phases 1-7. No payroll run or fake payroll data is created.

BEGIN;

ALTER TABLE payroll_periods
  ADD COLUMN IF NOT EXISTS name text,
  ADD COLUMN IF NOT EXISTS pay_frequency text NOT NULL DEFAULT 'SEMIMONTHLY',
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS submitted_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS paid_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS locked_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS calculation_version text NOT NULL DEFAULT 'phase8-1.0.0';

UPDATE payroll_periods
SET name = to_char(period_start, 'Mon DD') || ' - ' || to_char(period_end, 'Mon DD, YYYY')
WHERE name IS NULL OR btrim(name) = '';

ALTER TABLE payroll_periods ALTER COLUMN name SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_periods_frequency_check') THEN
    ALTER TABLE payroll_periods ADD CONSTRAINT payroll_periods_frequency_check
      CHECK (pay_frequency IN ('WEEKLY','BIWEEKLY','SEMIMONTHLY','MONTHLY','CUSTOM'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_periods_submitted_by_fk') THEN
    ALTER TABLE payroll_periods ADD CONSTRAINT payroll_periods_submitted_by_fk
      FOREIGN KEY (company_id, submitted_by_user_id) REFERENCES users(company_id, id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_periods_paid_by_fk') THEN
    ALTER TABLE payroll_periods ADD CONSTRAINT payroll_periods_paid_by_fk
      FOREIGN KEY (company_id, paid_by_user_id) REFERENCES users(company_id, id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_periods_locked_by_fk') THEN
    ALTER TABLE payroll_periods ADD CONSTRAINT payroll_periods_locked_by_fk
      FOREIGN KEY (company_id, locked_by_user_id) REFERENCES users(company_id, id) ON DELETE RESTRICT;
  END IF;
END
$$;

ALTER TABLE payroll_records
  ADD COLUMN IF NOT EXISTS branch_id uuid,
  ADD COLUMN IF NOT EXISTS days_worked numeric(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS paid_leave_days numeric(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hours_worked numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS overtime_hours numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS late_minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS undertime_minutes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS absent_days numeric(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS incomplete_days integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE payroll_records pr
SET branch_id = e.branch_id
FROM employees e
WHERE e.company_id = pr.company_id AND e.id = pr.employee_id AND pr.branch_id IS NULL;

ALTER TABLE payroll_records ALTER COLUMN branch_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_records_company_branch_fk') THEN
    ALTER TABLE payroll_records ADD CONSTRAINT payroll_records_company_branch_fk
      FOREIGN KEY (company_id, branch_id) REFERENCES branches(company_id, id) ON DELETE RESTRICT;
  END IF;
END
$$;

ALTER TABLE payroll_items
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'CALCULATED',
  ADD COLUMN IF NOT EXISTS editable boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_items_source_check') THEN
    ALTER TABLE payroll_items ADD CONSTRAINT payroll_items_source_check
      CHECK (source IN ('CALCULATED','MANUAL'));
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS payroll_items_company_id_uidx
  ON payroll_items (company_id, id);
CREATE INDEX IF NOT EXISTS payroll_periods_company_dates_idx
  ON payroll_periods (company_id, period_end DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS payroll_records_period_branch_idx
  ON payroll_records (company_id, payroll_period_id, branch_id);
CREATE INDEX IF NOT EXISTS payroll_items_record_sort_idx
  ON payroll_items (company_id, payroll_record_id, item_type, sort_order, created_at);

DROP TRIGGER IF EXISTS payroll_records_set_updated_at ON payroll_records;
CREATE TRIGGER payroll_records_set_updated_at
  BEFORE UPDATE ON payroll_records
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS payroll_items_set_updated_at ON payroll_items;
CREATE TRIGGER payroll_items_set_updated_at
  BEFORE UPDATE ON payroll_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- These are visible company-policy starting values, not hidden statutory tables.
-- Review them in Payroll settings before approving a real payroll period.
UPDATE companies
SET payroll_settings = jsonb_build_object(
  'standardDayHours', 8,
  'workingDaysPerYear', 261,
  'defaultFrequency', 'SEMIMONTHLY',
  'overtimeMultiplier', 1.25,
  'deductLateUndertime', true,
  'statutoryDeductionsMode', 'MANUAL',
  'settingsReviewed', false
) || payroll_settings;

COMMIT;

-- Verification: Phase 8 adds fields and indexes but no extra table (still 36 tables).
SELECT count(*) AS visiontime_table_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'payroll_periods' AND column_name IN (
      'name','pay_frequency','submitted_at','paid_at','locked_by_user_id','calculation_version'
    )) OR
    (table_name = 'payroll_records' AND column_name IN (
      'branch_id','days_worked','paid_leave_days','hours_worked','overtime_hours',
      'late_minutes','undertime_minutes','absent_days','incomplete_days','updated_at'
    )) OR
    (table_name = 'payroll_items' AND column_name IN ('source','editable','sort_order','updated_at'))
  )
ORDER BY table_name, column_name;
