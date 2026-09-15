-- VisionTime Phase 8.1 - Multi-tenant Company Gmail payslip delivery
-- Safe to run after VisionTime_Phase8_Payroll.sql.
-- No Gmail credential and no email is created or sent by this migration.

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

-- One encrypted Gmail configuration per company tenant.
CREATE TABLE IF NOT EXISTS company_email_settings (
  company_id uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'GMAIL_SMTP' CHECK (provider = 'GMAIL_SMTP'),
  sender_email text NOT NULL,
  sender_name text NOT NULL,
  app_password_ciphertext text NOT NULL,
  app_password_iv text NOT NULL,
  app_password_auth_tag text NOT NULL,
  credential_version integer NOT NULL DEFAULT 1 CHECK (credential_version >= 1),
  status text NOT NULL DEFAULT 'UNVERIFIED'
    CHECK (status IN ('UNVERIFIED','VERIFIED','FAILED')),
  verified_at timestamptz,
  last_tested_at timestamptz,
  last_error text,
  updated_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (company_id, updated_by_user_id)
    REFERENCES users(company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS payroll_records_email_status_idx
  ON payroll_records (company_id, payroll_period_id, payslip_email_status);

DROP TRIGGER IF EXISTS company_email_settings_set_updated_at ON company_email_settings;
CREATE TRIGGER company_email_settings_set_updated_at
  BEFORE UPDATE ON company_email_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

UPDATE companies
SET payroll_settings = jsonb_build_object('payslipDelivery', 'PRINT') ||
  COALESCE(payroll_settings, '{}'::jsonb);

COMMIT;

-- Verification: Phase 8.1 adds one tenant-scoped table, so the expected count is 37.
SELECT count(*) AS visiontime_table_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'company_email_settings' AND column_name IN (
      'company_id','sender_email','app_password_ciphertext','app_password_iv',
      'app_password_auth_tag','status','verified_at'
    )) OR
    (table_name = 'payroll_records' AND column_name IN (
      'payslip_email_status','payslip_email_to','payslip_email_sent_at',
      'payslip_email_last_attempt_at','payslip_email_error','payslip_email_send_count'
    ))
  )
ORDER BY table_name, column_name;
