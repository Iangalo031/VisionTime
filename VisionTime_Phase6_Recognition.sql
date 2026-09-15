-- VisionTime Phase 6 - Local face recognition and automatic attendance
-- Safe to run once after Phases 1-5. No demo biometric or attendance data.

BEGIN;

ALTER TABLE cameras
  ADD COLUMN IF NOT EXISTS attendance_mode text NOT NULL DEFAULT 'BOTH',
  ADD COLUMN IF NOT EXISTS recognition_threshold numeric(6,5) NOT NULL DEFAULT 0.50000,
  ADD COLUMN IF NOT EXISTS recognition_cooldown_seconds integer NOT NULL DEFAULT 90;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cameras_attendance_mode_check'
  ) THEN
    ALTER TABLE cameras ADD CONSTRAINT cameras_attendance_mode_check
      CHECK (attendance_mode IN ('ENTRY','EXIT','BOTH','MONITOR'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cameras_recognition_threshold_check'
  ) THEN
    ALTER TABLE cameras ADD CONSTRAINT cameras_recognition_threshold_check
      CHECK (recognition_threshold >= 0 AND recognition_threshold <= 1);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cameras_recognition_cooldown_check'
  ) THEN
    ALTER TABLE cameras ADD CONSTRAINT cameras_recognition_cooldown_check
      CHECK (recognition_cooldown_seconds BETWEEN 15 AND 3600);
  END IF;
END
$$;

ALTER TABLE face_embeddings
  ADD COLUMN IF NOT EXISTS native_dimension integer NOT NULL DEFAULT 128,
  ADD COLUMN IF NOT EXISTS sample_quality jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE attendance_events
  ADD COLUMN IF NOT EXISTS recognition_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS face_enrollment_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  edge_agent_id uuid NOT NULL,
  token_hash char(64) NOT NULL,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','PROCESSING','COMPLETED','FAILED','CANCELLED','EXPIRED')),
  notice_version text NOT NULL,
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  result_message text,
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (token_hash),
  UNIQUE (company_id, id),
  FOREIGN KEY (company_id, branch_id)
    REFERENCES branches(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, employee_id)
    REFERENCES employees(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, edge_agent_id)
    REFERENCES edge_agents(company_id, id) ON DELETE CASCADE,
  FOREIGN KEY (company_id, created_by_user_id)
    REFERENCES users(company_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS face_enrollment_jobs_pending_idx
  ON face_enrollment_jobs (company_id, edge_agent_id, status, expires_at)
  WHERE status IN ('PENDING','PROCESSING');

CREATE INDEX IF NOT EXISTS face_enrollment_jobs_employee_idx
  ON face_enrollment_jobs (company_id, employee_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS face_enrollments_one_active_employee_uidx
  ON face_enrollments (company_id, employee_id)
  WHERE status = 'ACTIVE' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS attendance_events_recognition_dedupe_idx
  ON attendance_events (company_id, employee_id, camera_id, captured_at DESC)
  WHERE source = 'RECOGNITION' AND decision = 'ACCEPTED';

DROP TRIGGER IF EXISTS face_enrollment_jobs_set_updated_at ON face_enrollment_jobs;
CREATE TRIGGER face_enrollment_jobs_set_updated_at
  BEFORE UPDATE ON face_enrollment_jobs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Adopt conservative SFace defaults only when recognition has not been assigned a model.
UPDATE companies
SET recognition_settings = recognition_settings || jsonb_build_object(
  'model', 'opencv-sface',
  'modelVersion', '2021dec',
  'acceptThreshold', 0.50,
  'reviewThreshold', 0.363,
  'duplicateEnrollmentThreshold', 0.72,
  'confirmationFrames', 3,
  'cooldownSeconds', COALESCE((recognition_settings->>'cooldownSeconds')::integer, 90),
  'minimumWorkMinutes', 60,
  'livenessMode', 'TEMPORAL_CONFIRMATION_ONLY'
)
WHERE NOT (recognition_settings ? 'model');

COMMIT;

-- Verification: one table row and six added-column rows (seven rows total).
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public' AND table_name = 'face_enrollment_jobs';

SELECT count(*) AS visiontime_table_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

SELECT table_name, column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'cameras' AND column_name IN (
      'attendance_mode', 'recognition_threshold', 'recognition_cooldown_seconds'
    ))
    OR (table_name = 'face_embeddings' AND column_name IN ('native_dimension', 'sample_quality'))
    OR (table_name = 'attendance_events' AND column_name = 'recognition_metadata')
  )
ORDER BY table_name, column_name;
