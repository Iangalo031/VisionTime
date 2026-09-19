-- VisionTime Attendance Delete / Reset
--
-- A delete is implemented as a protected void: the current attendance day is
-- hidden from operations, accepted raw events are removed from active use, and
-- immutable snapshots remain in attendance_voids and audit_logs.
-- Safe to run more than once in Neon SQL Editor.

BEGIN;

INSERT INTO permissions (code, description)
VALUES ('attendance.void', 'Delete and reset an attendance day with an audit snapshot')
ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description;

-- Existing system Owners receive this high-impact permission. Custom roles can
-- be granted it later from Settings > Roles and permissions.
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'attendance.void'
FROM roles r
WHERE r.is_system_role
  AND r.name = 'Owner'
ON CONFLICT DO NOTHING;

ALTER TABLE attendance_days
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS void_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'attendance_days_voided_by_user_fk'
  ) THEN
    ALTER TABLE attendance_days
      ADD CONSTRAINT attendance_days_voided_by_user_fk
      FOREIGN KEY (company_id, voided_by_user_id)
      REFERENCES users(company_id, id)
      ON DELETE RESTRICT;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS attendance_voids (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  attendance_day_id uuid NOT NULL,
  work_date date NOT NULL,
  voided_by_user_id uuid NOT NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 5),
  attendance_day_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  events_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  corrections_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, branch_id)
    REFERENCES branches(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, employee_id)
    REFERENCES employees(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, voided_by_user_id)
    REFERENCES users(company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS attendance_voids_company_employee_date_idx
  ON attendance_voids (company_id, employee_id, work_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS attendance_voids_company_branch_time_idx
  ON attendance_voids (company_id, branch_id, created_at DESC);

CREATE OR REPLACE FUNCTION protect_attendance_voids()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'VisionTime attendance void records are append-only';
END
$$;

DROP TRIGGER IF EXISTS attendance_voids_append_only ON attendance_voids;
CREATE TRIGGER attendance_voids_append_only
  BEFORE UPDATE OR DELETE ON attendance_voids
  FOR EACH ROW EXECUTE FUNCTION protect_attendance_voids();

COMMIT;

-- Verification: every value should be true.
SELECT
  EXISTS (SELECT 1 FROM permissions WHERE code = 'attendance.void') AS void_permission_ready,
  to_regclass('public.attendance_voids') IS NOT NULL AS void_table_ready,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'attendance_days'
      AND column_name = 'voided_at'
  ) AS attendance_day_void_state_ready,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'attendance_voids_append_only'
      AND NOT tgisinternal
  ) AS void_audit_protected;
