-- VisionTime Phase 5: secure camera preview and edge-agent health fields.
-- Safe to run more than once in Neon SQL Editor.

BEGIN;

ALTER TABLE cameras
  ADD COLUMN IF NOT EXISTS device_model text,
  ADD COLUMN IF NOT EXISTS preview_url text,
  ADD COLUMN IF NOT EXISTS last_health_detail text;

ALTER TABLE edge_agents
  ADD COLUMN IF NOT EXISTS last_error text;

CREATE UNIQUE INDEX IF NOT EXISTS edge_agents_key_hash_uidx
  ON edge_agents (agent_key_hash);

CREATE INDEX IF NOT EXISTS edge_agents_company_branch_idx
  ON edge_agents (company_id, branch_id, status);

COMMIT;

-- Verification: should return device_model, last_health_detail, and preview_url.
SELECT column_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'cameras'
  AND column_name IN ('device_model', 'last_health_detail', 'preview_url')
ORDER BY column_name;
