-- VisionTime Phase 8.1 - Optional Gmail SMTP payslip delivery
-- Safe to run after VisionTime_Phase8_Payroll.sql. No email is sent by this migration.

BEGIN;

ALTER TABLE payroll_records
  ADD COLUMN IF NOT EXISTS payslip_email_status text NOT NULL DEFAULT 'NOT_SENT',
  ADD COLUMN IF NOT EXISTS payslip_email_to text,
  ADD COLUMN IF NOT EXISTS payslip_email_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS payslip_email_last_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS payslip_email_error text,
  ADD COLUMN IF NOT EXISTS payslip_email_send_count integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_records_email_status_check') THEN
    ALTER TABLE payroll_records ADD CONSTRAINT payroll_records_email_status_check
      CHECK (payslip_email_status IN ('NOT_SENT','SENDING','SENT','FAILED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_records_email_count_check') THEN
    ALTER TABLE payroll_records ADD CONSTRAINT payroll_records_email_count_check
      CHECK (payslip_email_send_count >= 0);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS payroll_records_email_status_idx
  ON payroll_records (company_id, payroll_period_id, payslip_email_status);

UPDATE companies
SET payroll_settings = jsonb_build_object(
  'payslipDelivery', 'PRINT'
) || COALESCE(payroll_settings, '{}'::jsonb);

COMMIT;

-- Verification: Phase 8.1 adds columns only, so the application table count stays 36.
SELECT count(*) AS visiontime_table_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'payroll_records'
  AND column_name IN (
    'payslip_email_status','payslip_email_to','payslip_email_sent_at',
    'payslip_email_last_attempt_at','payslip_email_error','payslip_email_send_count'
  )
ORDER BY column_name;
