-- VisionTime Agent v3: zero-config branch workstation
-- Run after the existing VisionTime Phase 1-10 migrations.
-- This migration deliberately separates USB attendance stations from CCTV monitoring.

BEGIN;

ALTER TABLE edge_agents
  ADD COLUMN IF NOT EXISTS installation_id uuid,
  ADD COLUMN IF NOT EXISTS attendance_station_camera_id uuid,
  ADD COLUMN IF NOT EXISTS service_health jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS tunnel_id text,
  ADD COLUMN IF NOT EXISTS tunnel_public_url text,
  ADD COLUMN IF NOT EXISTS provisioned_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_provisioned_by_user_id uuid;

ALTER TABLE cameras
  ADD COLUMN IF NOT EXISTS camera_role text NOT NULL DEFAULT 'CCTV',
  ADD COLUMN IF NOT EXISTS last_health_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_bitrate_kbps integer,
  ADD COLUMN IF NOT EXISTS last_resolution text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cameras_camera_role_check'
  ) THEN
    ALTER TABLE cameras ADD CONSTRAINT cameras_camera_role_check
      CHECK (camera_role IN ('CCTV', 'ATTENDANCE_STATION'));
  END IF;
END
$$;

-- Existing IP cameras become monitoring-only. A v3 installation creates one
-- hidden logical ATTENDANCE_STATION record for its USB webcam automatically.
UPDATE cameras
SET camera_role = 'CCTV',
    recognition_enabled = false,
    attendance_enabled = false,
    attendance_mode = 'MONITOR'
WHERE camera_role <> 'ATTENDANCE_STATION';

CREATE UNIQUE INDEX IF NOT EXISTS edge_agents_installation_uidx
  ON edge_agents (company_id, installation_id)
  WHERE installation_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS cameras_one_usb_station_per_agent_uidx
  ON cameras (company_id, edge_agent_id)
  WHERE camera_role = 'ATTENDANCE_STATION'
    AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS cameras_monitoring_health_idx
  ON cameras (company_id, branch_id, status, last_health_at DESC)
  WHERE camera_role = 'CCTV' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS edge_agents_branch_health_idx
  ON edge_agents (company_id, branch_id, status, last_heartbeat_at DESC);

CREATE TABLE IF NOT EXISTS agent_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform IN ('WINDOWS')),
  version text NOT NULL,
  download_url text NOT NULL CHECK (download_url ~ '^https://'),
  sha256 char(64) NOT NULL CHECK (sha256 ~ '^[0-9A-Fa-f]{64}$'),
  release_notes text NOT NULL DEFAULT '',
  mandatory boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('DRAFT', 'PUBLISHED', 'RETIRED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  UNIQUE (platform, version)
);

CREATE INDEX IF NOT EXISTS agent_releases_latest_idx
  ON agent_releases (platform, status, published_at DESC NULLS LAST, created_at DESC);

COMMIT;

-- Verification
SELECT
  (SELECT count(*) FROM edge_agents WHERE attendance_station_camera_id IS NOT NULL) AS usb_stations_linked,
  (SELECT count(*) FROM cameras WHERE camera_role = 'CCTV' AND deleted_at IS NULL) AS monitoring_cameras,
  (SELECT count(*) FROM agent_releases) AS agent_release_rows;
