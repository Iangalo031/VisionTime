import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getCompanyEmailStatus } from "@/lib/payslip-email";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders, requestSecurityContext } from "@/lib/security";
import {
  defaultAttendanceSettings,
  defaultNotificationSettings,
  defaultPayrollSettings,
  defaultRecognitionSettings,
  defaultRetentionSettings,
  mergeObject,
  parseSettingsUpdate,
  SettingsInputError,
  weeklyRulesFor,
} from "@/lib/settings";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requestContext(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return { error: NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 }) };
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return { error: NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 }) };
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["settings.manage"]?.companyWide) {
    return { error: NextResponse.json({ ok: false, message: "Company-wide settings permission is required." }, { status: 403 }) };
  }
  return { tenant };
}

type CompanyRow = {
  name: string;
  address: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  timezone: string;
  currency: string;
  attendance: unknown;
  recognition: unknown;
  payroll: unknown;
  notifications: unknown;
  retention: unknown;
};

export async function GET(request: Request) {
  const context = await requestContext(request);
  if ("error" in context) return context.error;
  const { tenant } = context;
  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, policy: "settings-read", limit: 180, windowSeconds: 60 });
    if (!rate.allowed) return NextResponse.json(
      { ok: false, message: "Too many settings requests. Please try again shortly." },
      { status: 429, headers: rateLimitHeaders(rate) },
    );

    const [companyResult, scheduleResult, branchesResult, rolesResult, permissionsResult, emailSettings] = await Promise.all([
      pool.query<CompanyRow>(
        `SELECT name, address, contact_email AS "contactEmail", contact_phone AS "contactPhone",
                timezone, currency, attendance_settings AS attendance,
                recognition_settings AS recognition, payroll_settings AS payroll,
                notification_settings AS notifications, retention_settings AS retention
         FROM companies WHERE id = $1 AND deleted_at IS NULL`,
        [tenant.companyId],
      ),
      pool.query(
        `SELECT id::text AS id, weekly_rules AS "weeklyRules", grace_minutes AS "graceMinutes",
                late_threshold_minutes AS "lateThresholdMinutes",
                overtime_threshold_minutes AS "overtimeThresholdMinutes"
         FROM work_schedules WHERE company_id = $1 AND branch_id IS NULL
           AND name = 'Company Default' ORDER BY created_at DESC LIMIT 1`,
        [tenant.companyId],
      ),
      pool.query(
        `SELECT id::text AS id, branch_code AS "branchCode", name, address,
                contact_phone AS "contactPhone", timezone, status
         FROM branches WHERE company_id = $1 AND deleted_at IS NULL ORDER BY name`,
        [tenant.companyId],
      ),
      pool.query(
        `SELECT r.id::text AS id, r.name, r.description, r.is_system_role AS "isSystemRole",
                COALESCE(array_remove(array_agg(DISTINCT rp.permission_code), NULL), ARRAY[]::text[]) AS "permissionCodes",
                count(DISTINCT ur.user_id)::int AS "memberCount"
         FROM roles r
         LEFT JOIN role_permissions rp ON rp.role_id = r.id
         LEFT JOIN user_roles ur ON ur.company_id = r.company_id AND ur.role_id = r.id
         WHERE r.company_id = $1 GROUP BY r.id ORDER BY r.is_system_role DESC, r.name`,
        [tenant.companyId],
      ),
      pool.query(`SELECT code, description FROM permissions ORDER BY split_part(code, '.', 1), code`),
      getCompanyEmailStatus(tenant.companyId).catch(() => ({
        configured: false, hasCredential: false, keyConfigured: false, senderEmail: "", senderName: "",
        status: "UNAVAILABLE", verifiedAt: null, lastTestedAt: null, lastError: "Email settings are unavailable.",
      })),
    ]);

    const company = companyResult.rows[0];
    if (!company) return NextResponse.json({ ok: false, message: "Company not found." }, { status: 404 });
    const attendance = mergeObject(defaultAttendanceSettings, company.attendance);
    const schedule = scheduleResult.rows[0] as { weeklyRules?: Record<string, { enabled?: boolean; startTime?: string; endTime?: string; breakMinutes?: number }>; graceMinutes?: number; lateThresholdMinutes?: number; overtimeThresholdMinutes?: number } | undefined;
    if (schedule?.weeklyRules) {
      const rules = schedule.weeklyRules;
      attendance.workingDays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
        .flatMap((key, day) => rules[key]?.enabled === false ? [] : rules[key] ? [day] : []);
      const first = Object.values(rules).find((rule) => rule?.enabled !== false);
      if (first?.startTime) attendance.startTime = first.startTime;
      if (first?.endTime) attendance.endTime = first.endTime;
      if (Number.isFinite(Number(first?.breakMinutes))) attendance.breakMinutes = Number(first?.breakMinutes);
      attendance.graceMinutes = Number(schedule.graceMinutes ?? attendance.graceMinutes);
      attendance.lateThresholdMinutes = Number(schedule.lateThresholdMinutes ?? attendance.lateThresholdMinutes);
      attendance.overtimeThresholdMinutes = Number(schedule.overtimeThresholdMinutes ?? attendance.overtimeThresholdMinutes);
    }

    return NextResponse.json({
      ok: true,
      company: {
        name: company.name, address: company.address ?? "", contactEmail: company.contactEmail ?? "",
        contactPhone: company.contactPhone ?? "", timezone: company.timezone, currency: company.currency,
      },
      attendance,
      recognition: mergeObject(defaultRecognitionSettings, company.recognition),
      payroll: mergeObject(defaultPayrollSettings, company.payroll),
      notifications: mergeObject(defaultNotificationSettings, company.notifications),
      retention: mergeObject(defaultRetentionSettings, company.retention),
      branches: branchesResult.rows,
      // v3 deliberately keeps per-camera recognition controls out of the
      // settings UI. USB attendance stations receive only global policy; CCTV
      // remains monitoring-only.
      cameras: [],
      access: { roles: rolesResult.rows, permissions: permissionsResult.rows },
      emailSettings,
      organization: { name: tenant.companyName, timezone: tenant.companyTimezone },
    }, { headers: { ...rateLimitHeaders(rate), "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Settings load failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load system settings. Run the Phase 10.5 SQL migration first." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const context = await requestContext(request);
  if ("error" in context) return context.error;
  const { tenant } = context;
  let update;
  try { update = parseSettingsUpdate(await request.json()); }
  catch (error) {
    const message = error instanceof SettingsInputError ? error.message : "Invalid settings request.";
    return NextResponse.json({ ok: false, message }, { status: 400 });
  }

  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "settings-write", limit: 40, windowSeconds: 300 });
    if (!rate.allowed) return NextResponse.json(
      { ok: false, message: "Too many settings changes. Please wait before trying again." },
      { status: 429, headers: rateLimitHeaders(rate) },
    );
    const trace = requestSecurityContext(request);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      let entityId = tenant.companyId;
      let action = `settings.${update.section}_updated`;
      let metadata: Record<string, unknown> = { section: update.section };

      if (update.section === "company") {
        const values = update.values;
        await client.query(
          `UPDATE companies SET name = $2, address = NULLIF($3, ''), contact_email = NULLIF($4, ''),
                  contact_phone = NULLIF($5, ''), timezone = $6, currency = $7, updated_at = now()
           WHERE id = $1 AND deleted_at IS NULL`,
          [tenant.companyId, values.name, values.address, values.contactEmail, values.contactPhone, values.timezone, values.currency],
        );
        metadata = { section: update.section, timezone: values.timezone, currency: values.currency };
      } else if (update.section === "attendance") {
        const values = update.values;
        await client.query(
          `UPDATE companies SET attendance_settings = attendance_settings || $2::jsonb,
                  recognition_settings = recognition_settings || jsonb_build_object('minimumWorkMinutes', $3::int), updated_at = now()
           WHERE id = $1`,
          [tenant.companyId, JSON.stringify(values), values.minimumWorkMinutes],
        );
        const scheduleResult = await client.query<{ id: string }>(
          `SELECT id::text AS id FROM work_schedules
           WHERE company_id = $1 AND branch_id IS NULL AND name = 'Company Default'
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [tenant.companyId],
        );
        let scheduleId = scheduleResult.rows[0]?.id;
        if (scheduleId) {
          await client.query(
            `UPDATE work_schedules SET weekly_rules = $3::jsonb, grace_minutes = $4,
                    late_threshold_minutes = $5, overtime_threshold_minutes = $6, status = 'ACTIVE'
             WHERE company_id = $1 AND id = $2`,
            [tenant.companyId, scheduleId, JSON.stringify(weeklyRulesFor(values)), values.graceMinutes, values.lateThresholdMinutes, values.overtimeThresholdMinutes],
          );
        } else {
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO work_schedules (company_id, branch_id, name, schedule_type, weekly_rules,
                    grace_minutes, late_threshold_minutes, overtime_threshold_minutes, status)
             VALUES ($1, NULL, 'Company Default', 'FIXED', $2::jsonb, $3, $4, $5, 'ACTIVE') RETURNING id::text AS id`,
            [tenant.companyId, JSON.stringify(weeklyRulesFor(values)), values.graceMinutes, values.lateThresholdMinutes, values.overtimeThresholdMinutes],
          );
          scheduleId = inserted.rows[0].id;
        }
        const assigned = await client.query(
          `INSERT INTO employee_schedules (company_id, employee_id, schedule_id, effective_from)
           SELECT e.company_id, e.id, $2::uuid, (now() AT TIME ZONE c.timezone)::date
           FROM employees e JOIN companies c ON c.id = e.company_id
           WHERE e.company_id = $1 AND e.deleted_at IS NULL
             AND e.employment_status IN ('PROBATIONARY','REGULAR')
             AND NOT EXISTS (
               SELECT 1 FROM employee_schedules es JOIN work_schedules ws
                 ON ws.company_id = es.company_id AND ws.id = es.schedule_id AND ws.status = 'ACTIVE'
               WHERE es.company_id = e.company_id AND es.employee_id = e.id
                 AND (es.effective_to IS NULL OR es.effective_to >= (now() AT TIME ZONE c.timezone)::date)
             )`,
          [tenant.companyId, scheduleId],
        );
        metadata = { section: update.section, scheduleId, newlyAssignedEmployees: assigned.rowCount ?? 0 };
      } else if (update.section === "recognition") {
        const { applyToAttendanceStations, ...values } = update.values;
        await client.query(
          `UPDATE companies SET recognition_settings = recognition_settings || $2::jsonb, updated_at = now() WHERE id = $1`,
          [tenant.companyId, JSON.stringify(values)],
        );
        let cameraCount = 0;
        if (applyToAttendanceStations) {
          const cameras = await client.query(
            `UPDATE cameras SET recognition_threshold = $2, recognition_cooldown_seconds = $3, updated_at = now()
             WHERE company_id = $1 AND camera_role = 'ATTENDANCE_STATION' AND deleted_at IS NULL`,
            [tenant.companyId, values.acceptThreshold, values.cooldownSeconds],
          );
          cameraCount = cameras.rowCount ?? 0;
        }
        metadata = { section: update.section, applyToAttendanceStations, stationCount: cameraCount };
      } else if (update.section === "payroll") {
        await client.query(
          `UPDATE companies SET payroll_settings = payroll_settings || $2::jsonb, updated_at = now() WHERE id = $1`,
          [tenant.companyId, JSON.stringify(update.values)],
        );
        metadata = { section: update.section, defaultFrequency: update.values.defaultFrequency, payslipDelivery: update.values.payslipDelivery };
      } else if (update.section === "notifications") {
        await client.query(
          `UPDATE companies SET notification_settings = notification_settings || $2::jsonb, updated_at = now() WHERE id = $1`,
          [tenant.companyId, JSON.stringify(update.values)],
        );
      } else if (update.section === "retention") {
        await client.query(
          `UPDATE companies SET retention_settings = retention_settings || $2::jsonb, updated_at = now() WHERE id = $1`,
          [tenant.companyId, JSON.stringify(update.values)],
        );
        metadata = { section: update.section, ...update.values };
      } else if (update.section === "branch-create") {
        const subscription = await client.query<{ branchLimit: number }>(
          `SELECT branch_limit AS "branchLimit" FROM company_subscriptions
           WHERE company_id = $1 AND (
             (status = 'TRIALING' AND trial_ends_at > now()) OR
             (status = 'ACTIVE' AND (current_period_ends_at IS NULL OR current_period_ends_at > now()))
           ) FOR UPDATE`,
          [tenant.companyId],
        );
        const allowedBranches = subscription.rows[0]?.branchLimit;
        if (!allowedBranches) {
          throw new SettingsInputError("An active trial or subscription is required before adding a branch. Open Billing & Plan.");
        }
        const existing = await client.query<{ id: string }>(
          `SELECT id::text AS id FROM branches
           WHERE company_id = $1 AND deleted_at IS NULL FOR UPDATE`,
          [tenant.companyId],
        );
        if (existing.rows.length >= allowedBranches) {
          throw new SettingsInputError(`Your plan currently includes ${allowedBranches} branch${allowedBranches === 1 ? "" : "es"}. Open Billing & Plan to add another branch.`);
        }
        const values = update.values;
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO branches (company_id, branch_code, name, address, contact_phone, timezone, status)
           VALUES ($1, $2, $3, NULLIF($4, ''), NULLIF($5, ''), $6, 'ACTIVE')
           RETURNING id::text AS id`,
          [tenant.companyId, values.branchCode, values.name, values.address, values.contactPhone, values.timezone],
        );
        entityId = inserted.rows[0].id;
        action = "branch.created";
        metadata = { section: update.section, branchId: entityId, branchCode: values.branchCode, name: values.name };
      } else if (update.section === "branch") {
        const values = update.values;
        const changed = await client.query(
          `UPDATE branches SET branch_code = $3, name = $4, address = NULLIF($5, ''),
                  contact_phone = NULLIF($6, ''), timezone = $7, status = $8, updated_at = now()
           WHERE company_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [tenant.companyId, values.id, values.branchCode, values.name, values.address, values.contactPhone, values.timezone, values.status],
        );
        if (!changed.rowCount) throw new SettingsInputError("Branch not found.");
        entityId = values.id; action = "branch.settings_updated";
        metadata = { section: update.section, branchId: values.id, status: values.status, timezone: values.timezone };
      } else if (update.section === "role") {
        const roleResult = await client.query<{ isSystemRole: boolean; name: string }>(
          `SELECT is_system_role AS "isSystemRole", name FROM roles
           WHERE company_id = $1 AND id = $2 FOR UPDATE`,
          [tenant.companyId, update.values.id],
        );
        const role = roleResult.rows[0];
        if (!role) throw new SettingsInputError("Role not found.");
        if (role.isSystemRole) throw new SettingsInputError("System roles are locked to prevent account lockout.");
        const available = await client.query<{ code: string }>(
          `SELECT code FROM permissions WHERE code = ANY($1::text[])`,
          [update.values.permissionCodes],
        );
        if (available.rowCount !== update.values.permissionCodes.length) throw new SettingsInputError("One or more permissions are invalid.");
        await client.query(`DELETE FROM role_permissions WHERE role_id = $1`, [update.values.id]);
        if (update.values.permissionCodes.length) {
          await client.query(
            `INSERT INTO role_permissions (role_id, permission_code)
             SELECT $1, unnest($2::text[])`,
            [update.values.id, update.values.permissionCodes],
          );
        }
        entityId = update.values.id; action = "role.permissions_updated";
        metadata = { section: update.section, roleName: role.name, permissionCount: update.values.permissionCodes.length };
      }

      await client.query(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
         VALUES ($1, $2, $3, $4, $5::uuid, $6, $7, $8::jsonb)`,
        [tenant.companyId, tenant.userId, action,
          update.section === "branch" || update.section === "branch-create" ? "branch" : update.section === "role" ? "role" : "company",
          entityId, trace.requestId, trace.ipHash, JSON.stringify(metadata)],
      );
      await client.query("COMMIT");
      return NextResponse.json({ ok: true, message: "Settings saved." }, { headers: rateLimitHeaders(rate) });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  } catch (error) {
    if (error instanceof SettingsInputError) return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return NextResponse.json({ ok: false, message: "That branch code is already in use." }, { status: 409 });
    }
    console.error("Settings update failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to save system settings." }, { status: 500 });
  }
}
