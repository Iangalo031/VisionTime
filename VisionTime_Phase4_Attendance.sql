-- VisionTime Phase 4: attendance correction and approval workflow.
-- Safe to run more than once in Neon SQL Editor.

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS attendance_days_company_id_uidx
  ON attendance_days (company_id, id);

CREATE TABLE IF NOT EXISTS attendance_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
  branch_id uuid NOT NULL,
  attendance_day_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  requested_by_user_id uuid NOT NULL,
  reason text NOT NULL,
  proposed_status text NOT NULL
    CHECK (proposed_status IN ('PRESENT','ABSENT','LATE','LEAVE','HOLIDAY','REST_DAY','INCOMPLETE')),
  proposed_first_time_in timestamptz,
  proposed_last_time_out timestamptz,
  proposed_regular_minutes integer NOT NULL DEFAULT 0 CHECK (proposed_regular_minutes >= 0),
  proposed_overtime_minutes integer NOT NULL DEFAULT 0 CHECK (proposed_overtime_minutes >= 0),
  proposed_late_minutes integer NOT NULL DEFAULT 0 CHECK (proposed_late_minutes >= 0),
  proposed_undertime_minutes integer NOT NULL DEFAULT 0 CHECK (proposed_undertime_minutes >= 0),
  proposed_break_minutes integer NOT NULL DEFAULT 0 CHECK (proposed_break_minutes >= 0),
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','APPROVED','REJECTED','CANCELLED')),
  reviewed_by_user_id uuid,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, branch_id)
    REFERENCES branches(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, attendance_day_id)
    REFERENCES attendance_days(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, employee_id)
    REFERENCES employees(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, requested_by_user_id)
    REFERENCES users(company_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id, reviewed_by_user_id)
    REFERENCES users(company_id, id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS attendance_corrections_company_status_idx
  ON attendance_corrections (company_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS attendance_corrections_day_idx
  ON attendance_corrections (company_id, attendance_day_id, created_at DESC);

DROP TRIGGER IF EXISTS attendance_corrections_set_updated_at ON attendance_corrections;
CREATE TRIGGER attendance_corrections_set_updated_at
  BEFORE UPDATE ON attendance_corrections
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;

-- Verification: should return attendance_corrections.
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name = 'attendance_corrections';
