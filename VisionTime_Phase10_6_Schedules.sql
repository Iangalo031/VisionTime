-- VisionTime Phase 10.6 - Employee schedule management
-- Run after Phase 10.5. Safe to run again. No sample data is created.

BEGIN;

INSERT INTO permissions (code, description)
VALUES ('schedules.manage', 'Manage schedules and holidays')
ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description;

INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'schedules.manage'
FROM roles r
WHERE r.is_system_role AND r.name = 'Owner'
ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS work_schedules_company_status_name_idx
  ON work_schedules (company_id, status, name);

CREATE INDEX IF NOT EXISTS employee_schedules_company_employee_dates_idx
  ON employee_schedules (company_id, employee_id, effective_from DESC, effective_to);

CREATE INDEX IF NOT EXISTS employee_schedules_company_schedule_idx
  ON employee_schedules (company_id, schedule_id);

COMMIT;

-- Verification: Phase 10.6 adds indexes only; the table count remains 38.
SELECT count(*) AS visiontime_table_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

SELECT
  EXISTS (SELECT 1 FROM permissions WHERE code = 'schedules.manage') AS schedules_permission_ready,
  EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public'
    AND indexname = 'work_schedules_company_status_name_idx') AS schedule_index_ready,
  EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public'
    AND indexname = 'employee_schedules_company_employee_dates_idx') AS assignment_index_ready,
  count(*) FILTER (WHERE r.is_system_role AND r.name = 'Owner') AS owner_roles_with_schedules
FROM role_permissions rp
JOIN roles r ON r.id = rp.role_id
WHERE rp.permission_code = 'schedules.manage';
