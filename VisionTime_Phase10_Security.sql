-- VisionTime Phase 10 - Security hardening, immutable audit trail, and durable rate limits
-- Run after Phase 8.1. This migration creates no sample users, logs, or security events.

BEGIN;

CREATE TABLE IF NOT EXISTS security_rate_limits (
  key_hash text NOT NULL,
  bucket_started_at timestamptz NOT NULL,
  window_seconds integer NOT NULL CHECK (window_seconds BETWEEN 1 AND 86400),
  request_count integer NOT NULL DEFAULT 1 CHECK (request_count >= 1),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key_hash, bucket_started_at, window_seconds)
);

CREATE INDEX IF NOT EXISTS security_rate_limits_expiry_idx
  ON security_rate_limits (expires_at);

CREATE INDEX IF NOT EXISTS audit_logs_company_action_time_idx
  ON audit_logs (company_id, action, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_company_entity_time_idx
  ON audit_logs (company_id, entity_type, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_company_actor_time_idx
  ON audit_logs (company_id, actor_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_company_branch_metadata_idx
  ON audit_logs (company_id, ((metadata ->> 'branchId')), created_at DESC);

CREATE OR REPLACE FUNCTION consume_security_rate_limit(
  p_key_hash text,
  p_limit integer,
  p_window_seconds integer
)
RETURNS TABLE (allowed boolean, remaining integer, retry_after_seconds integer)
LANGUAGE plpgsql
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_bucket timestamptz;
  v_count integer;
  v_retry integer;
BEGIN
  IF p_key_hash IS NULL OR length(p_key_hash) <> 64 OR p_limit < 1 OR
     p_window_seconds < 1 OR p_window_seconds > 86400 THEN
    RAISE EXCEPTION 'Invalid security rate-limit parameters';
  END IF;

  v_bucket := to_timestamp(
    floor(extract(epoch FROM v_now) / p_window_seconds) * p_window_seconds
  );

  INSERT INTO security_rate_limits (
    key_hash, bucket_started_at, window_seconds, request_count, expires_at
  ) VALUES (
    p_key_hash, v_bucket, p_window_seconds, 1,
    v_bucket + make_interval(secs => p_window_seconds * 2)
  )
  ON CONFLICT (key_hash, bucket_started_at, window_seconds)
  DO UPDATE SET
    request_count = security_rate_limits.request_count + 1,
    updated_at = v_now
  RETURNING request_count INTO v_count;

  v_retry := greatest(
    1,
    ceil(extract(epoch FROM (v_bucket + make_interval(secs => p_window_seconds) - v_now)))::integer
  );

  RETURN QUERY SELECT
    v_count <= p_limit,
    greatest(0, p_limit - v_count),
    v_retry;
END
$$;

CREATE OR REPLACE FUNCTION cleanup_security_rate_limits()
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  v_deleted integer;
BEGIN
  WITH expired AS (
    SELECT ctid FROM security_rate_limits
    WHERE expires_at < now()
    ORDER BY expires_at
    LIMIT 5000
  )
  DELETE FROM security_rate_limits limits
  USING expired
  WHERE limits.ctid = expired.ctid;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END
$$;

CREATE OR REPLACE FUNCTION protect_audit_logs()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('visiontime.audit_maintenance', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'VisionTime audit logs are append-only';
END
$$;

DROP TRIGGER IF EXISTS audit_logs_append_only ON audit_logs;
CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION protect_audit_logs();

COMMIT;

-- Verification: Phase 10 adds one table, so the expected total after Phase 8.1 is 38.
SELECT count(*) AS visiontime_table_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

SELECT
  to_regclass('public.security_rate_limits') IS NOT NULL AS rate_limit_table_ready,
  to_regprocedure('public.consume_security_rate_limit(text,integer,integer)') IS NOT NULL AS rate_limit_function_ready,
  EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'audit_logs_append_only' AND NOT tgisinternal
  ) AS audit_logs_append_only;
