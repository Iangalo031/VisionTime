-- Apply to the existing VisionTime Neon database once, preferably outside peak hours.
-- CONCURRENTLY requires autocommit: do not wrap this file in BEGIN/COMMIT.
CREATE INDEX CONCURRENTLY IF NOT EXISTS vt_attendance_accepted_company_time_employee_idx
  ON attendance_events (company_id, captured_at DESC, employee_id)
  WHERE decision = 'ACCEPTED';

CREATE INDEX CONCURRENTLY IF NOT EXISTS vt_employees_roster_company_name_idx
  ON employees (company_id, last_name, first_name, id)
  WHERE deleted_at IS NULL AND employment_status IN ('PROBATIONARY', 'REGULAR');

CREATE INDEX CONCURRENTLY IF NOT EXISTS vt_attendance_days_company_date_employee_idx
  ON attendance_days (company_id, work_date, employee_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS vt_edge_agents_company_status_idx
  ON edge_agents (company_id, status);
