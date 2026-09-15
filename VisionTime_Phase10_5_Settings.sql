-- VisionTime Phase 10.5 - Tenant-scoped system settings
-- Run after Phase 10. Safe to run again. No sample data is created.

BEGIN;

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS notification_settings jsonb NOT NULL DEFAULT '{}'::jsonb;

UPDATE companies
SET attendance_settings = jsonb_build_object(
      'workingDays', jsonb_build_array(1,2,3,4,5),
      'startTime', '08:00',
      'endTime', '17:00',
      'breakMinutes', 60,
      'graceMinutes', 10,
      'lateThresholdMinutes', 0,
      'overtimeThresholdMinutes', 30,
      'minimumWorkMinutes', 60,
      'autoTimeOutHours', 16,
      'allowManualEvents', true
    ) || attendance_settings,
    recognition_settings = jsonb_build_object(
      'model', 'opencv-sface',
      'modelVersion', '2021dec',
      'acceptThreshold', 0.50,
      'reviewThreshold', 0.363,
      'duplicateEnrollmentThreshold', 0.72,
      'confirmationFrames', 3,
      'cooldownSeconds', 90,
      'minimumWorkMinutes', 60,
      'livenessMode', 'TEMPORAL_CONFIRMATION_ONLY'
    ) || recognition_settings,
    payroll_settings = jsonb_build_object(
      'standardDayHours', 8,
      'workingDaysPerYear', 261,
      'defaultFrequency', 'SEMIMONTHLY',
      'overtimeMultiplier', 1.25,
      'deductLateUndertime', true,
      'statutoryDeductionsMode', 'MANUAL',
      'payslipDelivery', 'PRINT',
      'settingsReviewed', false
    ) || payroll_settings,
    notification_settings = jsonb_build_object(
      'attendanceAlerts', true,
      'cameraOfflineAlerts', true,
      'leaveAlerts', true,
      'payrollAlerts', true,
      'emailEnabled', false,
      'dailySummaryEnabled', false
    ) || notification_settings,
    retention_settings = jsonb_build_object(
      'attendanceDays', 2555,
      'auditLogDays', 2555,
      'biometricDaysAfterSeparation', 90,
      'autoDeleteExpiredBiometrics', false
    ) || retention_settings,
    updated_at = now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'companies_notification_settings_object_check'
  ) THEN
    ALTER TABLE companies ADD CONSTRAINT companies_notification_settings_object_check
      CHECK (jsonb_typeof(notification_settings) = 'object');
  END IF;
END
$$;

INSERT INTO permissions (code, description)
VALUES ('settings.manage', 'Manage system settings')
ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description;

-- Existing system Owner roles receive the permission if an older database missed it.
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'settings.manage'
FROM roles r
WHERE r.is_system_role AND r.name = 'Owner'
ON CONFLICT DO NOTHING;

COMMIT;

-- Verification: Phase 10.5 adds one column but no table; total remains 38.
SELECT count(*) AS visiontime_table_count
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE';

SELECT
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'companies'
      AND column_name = 'notification_settings'
  ) AS notification_settings_ready,
  EXISTS (SELECT 1 FROM permissions WHERE code = 'settings.manage') AS settings_permission_ready,
  count(*) FILTER (WHERE r.is_system_role AND r.name = 'Owner') AS owner_roles_with_settings
FROM role_permissions rp
JOIN roles r ON r.id = rp.role_id
WHERE rp.permission_code = 'settings.manage';
