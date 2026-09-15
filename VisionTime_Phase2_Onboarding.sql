-- VisionTime Phase 2: link Better Auth identities to tenant users.
-- Safe to run more than once in Neon SQL Editor.

BEGIN;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS auth_provider text,
  ADD COLUMN IF NOT EXISTS auth_subject text;

CREATE UNIQUE INDEX IF NOT EXISTS users_auth_identity_uidx
  ON users (auth_provider, auth_subject)
  WHERE auth_provider IS NOT NULL AND auth_subject IS NOT NULL;

CREATE INDEX IF NOT EXISTS users_company_status_idx
  ON users (company_id, status)
  WHERE deleted_at IS NULL;

COMMIT;

-- Verification: should return auth_provider and auth_subject.
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'users'
  AND column_name IN ('auth_provider', 'auth_subject')
ORDER BY column_name;
