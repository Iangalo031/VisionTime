import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import {
  parseAssignmentValues,
  parseScheduleValues,
  ScheduleInputError,
  scheduleUuid,
} from "@/lib/schedules";
import { consumeRateLimit, rateLimitHeaders, requestSecurityContext } from "@/lib/security";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requestContext(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return { error: NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 }) };
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return { error: NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 }) };
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["schedules.manage"]?.companyWide) {
    return { error: NextResponse.json({ ok: false, message: "Company-wide schedule permission is required." }, { status: 403 }) };
  }
  return { tenant };
}

function inputMessage(error: unknown, fallback: string) {
  return error instanceof ScheduleInputError ? error.message : fallback;
}

export async function GET(request: Request) {
  const context = await requestContext(request);
  if ("error" in context) return context.error;
  const { tenant } = context;
  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, policy: "schedules-read", limit: 180, windowSeconds: 60 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many schedule requests." }, { status: 429, headers: rateLimitHeaders(rate) });

    const [schedules, branches, employees, assignments, localDate] = await Promise.all([
      pool.query(
        `SELECT ws.id::text AS id, ws.branch_id::text AS "branchId", b.name AS "branchName",
                ws.name, ws.schedule_type AS "scheduleType", ws.weekly_rules AS "weeklyRules",
                ws.grace_minutes AS "graceMinutes", ws.late_threshold_minutes AS "lateThresholdMinutes",
                ws.overtime_threshold_minutes AS "overtimeThresholdMinutes", ws.status,
                count(es.id)::int AS "assignmentCount",
                (count(es.id) FILTER (WHERE es.effective_from <= (now() AT TIME ZONE $2)::date
                  AND (es.effective_to IS NULL OR es.effective_to >= (now() AT TIME ZONE $2)::date)))::int AS "activeAssignmentCount"
         FROM work_schedules ws
         LEFT JOIN branches b ON b.company_id = ws.company_id AND b.id = ws.branch_id
         LEFT JOIN employee_schedules es ON es.company_id = ws.company_id AND es.schedule_id = ws.id
         WHERE ws.company_id = $1
         GROUP BY ws.id, b.name
         ORDER BY ws.status, ws.name`,
        [tenant.companyId, tenant.companyTimezone],
      ),
      pool.query(
        `SELECT id::text AS id, branch_code AS code, name
         FROM branches WHERE company_id = $1 AND deleted_at IS NULL AND status = 'ACTIVE' ORDER BY name`,
        [tenant.companyId],
      ),
      pool.query(
        `SELECT e.id::text AS id, e.employee_number AS "employeeNumber",
                concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS name,
                e.branch_id::text AS "branchId", b.name AS "branchName", e.position,
                current_schedule.schedule_id::text AS "currentScheduleId",
                current_schedule.schedule_name AS "currentScheduleName"
         FROM employees e
         JOIN branches b ON b.company_id = e.company_id AND b.id = e.branch_id
         LEFT JOIN LATERAL (
           SELECT es.schedule_id, ws.name AS schedule_name
           FROM employee_schedules es
           JOIN work_schedules ws ON ws.company_id = es.company_id AND ws.id = es.schedule_id
           WHERE es.company_id = e.company_id AND es.employee_id = e.id
             AND es.effective_from <= (now() AT TIME ZONE $2)::date
             AND (es.effective_to IS NULL OR es.effective_to >= (now() AT TIME ZONE $2)::date)
           ORDER BY es.effective_from DESC LIMIT 1
         ) current_schedule ON true
         WHERE e.company_id = $1 AND e.deleted_at IS NULL
           AND e.employment_status IN ('PROBATIONARY','REGULAR')
         ORDER BY e.last_name, e.first_name`,
        [tenant.companyId, tenant.companyTimezone],
      ),
      pool.query(
        `SELECT es.id::text AS id, es.employee_id::text AS "employeeId",
                e.employee_number AS "employeeNumber",
                concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName",
                b.name AS "branchName", es.schedule_id::text AS "scheduleId", ws.name AS "scheduleName",
                es.effective_from::text AS "effectiveFrom", es.effective_to::text AS "effectiveTo"
         FROM employee_schedules es
         JOIN employees e ON e.company_id = es.company_id AND e.id = es.employee_id
         JOIN branches b ON b.company_id = e.company_id AND b.id = e.branch_id
         JOIN work_schedules ws ON ws.company_id = es.company_id AND ws.id = es.schedule_id
         WHERE es.company_id = $1
         ORDER BY es.effective_from DESC, e.last_name, e.first_name
         LIMIT 1000`,
        [tenant.companyId],
      ),
      pool.query<{ localDate: string }>(`SELECT (now() AT TIME ZONE $1)::date::text AS "localDate"`, [tenant.companyTimezone]),
    ]);

    return NextResponse.json({
      ok: true,
      schedules: schedules.rows,
      branches: branches.rows,
      employees: employees.rows,
      assignments: assignments.rows,
      localDate: localDate.rows[0]?.localDate,
      organization: { name: tenant.companyName, timezone: tenant.companyTimezone },
    }, { headers: { ...rateLimitHeaders(rate), "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Schedule load failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load schedules." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const context = await requestContext(request);
  if ("error" in context) return context.error;
  const { tenant } = context;
  let body: Record<string, unknown>;
  try {
    const value = await request.json();
    body = typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return NextResponse.json({ ok: false, message: "Invalid schedule request." }, { status: 400 });
  }

  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "schedules-write", limit: 50, windowSeconds: 300 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many schedule changes." }, { status: 429, headers: rateLimitHeaders(rate) });
    const trace = requestSecurityContext(request);
    const action = String(body.action ?? "");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (action === "CREATE_SCHEDULE") {
        const values = parseScheduleValues(body.values);
        if (values.branchId) {
          const branch = await client.query(`SELECT id FROM branches WHERE company_id = $1 AND id = $2 AND deleted_at IS NULL`, [tenant.companyId, values.branchId]);
          if (!branch.rowCount) throw new ScheduleInputError("Branch not found.");
        }
        const duplicate = await client.query(
          `SELECT id FROM work_schedules WHERE company_id = $1
             AND branch_id IS NOT DISTINCT FROM $2::uuid AND lower(name) = lower($3)`,
          [tenant.companyId, values.branchId, values.name],
        );
        if (duplicate.rowCount) throw new ScheduleInputError("A schedule with that name already exists in the selected scope.");
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO work_schedules (company_id, branch_id, name, schedule_type, weekly_rules,
             grace_minutes, late_threshold_minutes, overtime_threshold_minutes, status)
           VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9) RETURNING id::text AS id`,
          [tenant.companyId, values.branchId, values.name, values.scheduleType, JSON.stringify(values.weeklyRules),
            values.graceMinutes, values.lateThresholdMinutes, values.overtimeThresholdMinutes, values.status],
        );
        const scheduleId = inserted.rows[0].id;
        await client.query(
          `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
           VALUES ($1,$2,'schedule.created','work_schedule',$3::uuid,$4,$5,$6::jsonb)`,
          [tenant.companyId, tenant.userId, scheduleId, trace.requestId, trace.ipHash,
            JSON.stringify({ name: values.name, branchId: values.branchId, scheduleType: values.scheduleType })],
        );
        await client.query("COMMIT");
        return NextResponse.json({ ok: true, message: "Schedule created.", scheduleId }, { status: 201, headers: rateLimitHeaders(rate) });
      }

      if (action === "ASSIGN") {
        const values = parseAssignmentValues(body.values);
        const scheduleResult = await client.query<{ branchId: string | null; name: string }>(
          `SELECT branch_id::text AS "branchId", name FROM work_schedules
           WHERE company_id = $1 AND id = $2 AND status = 'ACTIVE' FOR UPDATE`,
          [tenant.companyId, values.scheduleId],
        );
        const schedule = scheduleResult.rows[0];
        if (!schedule) throw new ScheduleInputError("Choose an active schedule.");
        const employees = await client.query<{ id: string; name: string; branchId: string }>(
          `SELECT id::text AS id, concat_ws(' ', first_name, middle_name, last_name) AS name,
                  branch_id::text AS "branchId"
           FROM employees WHERE company_id = $1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL
             AND employment_status IN ('PROBATIONARY','REGULAR') FOR UPDATE`,
          [tenant.companyId, values.employeeIds],
        );
        if (employees.rowCount !== values.employeeIds.length) throw new ScheduleInputError("One or more employees are unavailable.");
        const wrongBranch = employees.rows.find((employee) => schedule.branchId && employee.branchId !== schedule.branchId);
        if (wrongBranch) throw new ScheduleInputError(`${wrongBranch.name} is not assigned to this schedule's branch.`);

        for (const employee of employees.rows) {
          await client.query(
            `UPDATE employee_schedules SET effective_to = $3::date - 1
             WHERE company_id = $1 AND employee_id = $2 AND effective_from < $3::date
               AND (effective_to IS NULL OR effective_to >= $3::date)`,
            [tenant.companyId, employee.id, values.effectiveFrom],
          );
          const overlap = await client.query(
            `SELECT id FROM employee_schedules WHERE company_id = $1 AND employee_id = $2
               AND effective_from <= COALESCE($4::date, 'infinity'::date)
               AND COALESCE(effective_to, 'infinity'::date) >= $3::date LIMIT 1`,
            [tenant.companyId, employee.id, values.effectiveFrom, values.effectiveTo],
          );
          if (overlap.rowCount) throw new ScheduleInputError(`${employee.name} already has an overlapping current or future schedule.`);
          await client.query(
            `INSERT INTO employee_schedules (company_id, employee_id, schedule_id, effective_from, effective_to)
             VALUES ($1,$2,$3,$4::date,$5::date)`,
            [tenant.companyId, employee.id, values.scheduleId, values.effectiveFrom, values.effectiveTo],
          );
        }
        await client.query(
          `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
           VALUES ($1,$2,'schedule.assigned','work_schedule',$3::uuid,$4,$5,$6::jsonb)`,
          [tenant.companyId, tenant.userId, values.scheduleId, trace.requestId, trace.ipHash,
            JSON.stringify({ scheduleName: schedule.name, employeeCount: employees.rowCount, effectiveFrom: values.effectiveFrom, effectiveTo: values.effectiveTo })],
        );
        await client.query("COMMIT");
        return NextResponse.json({ ok: true, message: `Schedule assigned to ${employees.rowCount} employee(s).` }, { headers: rateLimitHeaders(rate) });
      }

      throw new ScheduleInputError("Choose a valid schedule action.");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (error instanceof ScheduleInputError) return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    console.error("Schedule creation failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: inputMessage(error, "Unable to save schedule.") }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const context = await requestContext(request);
  if ("error" in context) return context.error;
  const { tenant } = context;
  let values;
  try { values = parseScheduleValues((await request.json() as { values?: unknown }).values, true); }
  catch (error) { return NextResponse.json({ ok: false, message: inputMessage(error, "Invalid schedule.") }, { status: 400 }); }

  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "schedules-write", limit: 50, windowSeconds: 300 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many schedule changes." }, { status: 429, headers: rateLimitHeaders(rate) });
    const trace = requestSecurityContext(request);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const existingResult = await client.query<{ branchId: string | null; name: string }>(
        `SELECT branch_id::text AS "branchId", name FROM work_schedules
         WHERE company_id = $1 AND id = $2 FOR UPDATE`,
        [tenant.companyId, values.id],
      );
      const existing = existingResult.rows[0];
      if (!existing) throw new ScheduleInputError("Schedule not found.");
      if (values.branchId) {
        const branch = await client.query(`SELECT id FROM branches WHERE company_id = $1 AND id = $2 AND deleted_at IS NULL`, [tenant.companyId, values.branchId]);
        if (!branch.rowCount) throw new ScheduleInputError("Branch not found.");
      }
      if (existing.branchId !== values.branchId) {
        const assignments = await client.query(`SELECT id FROM employee_schedules WHERE company_id = $1 AND schedule_id = $2 LIMIT 1`, [tenant.companyId, values.id]);
        if (assignments.rowCount) throw new ScheduleInputError("Remove this schedule's assignments before changing its branch scope.");
      }
      const duplicate = await client.query(
        `SELECT id FROM work_schedules WHERE company_id = $1 AND id <> $2
           AND branch_id IS NOT DISTINCT FROM $3::uuid AND lower(name) = lower($4)`,
        [tenant.companyId, values.id, values.branchId, values.name],
      );
      if (duplicate.rowCount) throw new ScheduleInputError("A schedule with that name already exists in the selected scope.");
      await client.query(
        `UPDATE work_schedules SET branch_id = $3, name = $4, schedule_type = $5, weekly_rules = $6::jsonb,
           grace_minutes = $7, late_threshold_minutes = $8, overtime_threshold_minutes = $9,
           status = $10, updated_at = now() WHERE company_id = $1 AND id = $2`,
        [tenant.companyId, values.id, values.branchId, values.name, values.scheduleType, JSON.stringify(values.weeklyRules),
          values.graceMinutes, values.lateThresholdMinutes, values.overtimeThresholdMinutes, values.status],
      );
      await client.query(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
         VALUES ($1,$2,'schedule.updated','work_schedule',$3::uuid,$4,$5,$6::jsonb)`,
        [tenant.companyId, tenant.userId, values.id, trace.requestId, trace.ipHash,
          JSON.stringify({ previousName: existing.name, name: values.name, branchId: values.branchId, status: values.status })],
      );
      await client.query("COMMIT");
      return NextResponse.json({ ok: true, message: "Schedule updated." }, { headers: rateLimitHeaders(rate) });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  } catch (error) {
    if (error instanceof ScheduleInputError) return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    console.error("Schedule update failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to update schedule." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const context = await requestContext(request);
  if ("error" in context) return context.error;
  const { tenant } = context;
  let id: string;
  let target: "schedule" | "assignment";
  try {
    const url = new URL(request.url);
    id = scheduleUuid(url.searchParams.get("id"), "Record");
    const requestedTarget = url.searchParams.get("target");
    if (requestedTarget !== "schedule" && requestedTarget !== "assignment") {
      throw new ScheduleInputError("Record type is invalid.");
    }
    target = requestedTarget;
  } catch (error) { return NextResponse.json({ ok: false, message: inputMessage(error, "Invalid record.") }, { status: 400 }); }

  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "schedules-delete", limit: 30, windowSeconds: 300 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many schedule changes." }, { status: 429, headers: rateLimitHeaders(rate) });
    const trace = requestSecurityContext(request);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (target === "assignment") {
        const removed = await client.query<{ scheduleId: string; employeeId: string }>(
          `DELETE FROM employee_schedules WHERE company_id = $1 AND id = $2
           RETURNING schedule_id::text AS "scheduleId", employee_id::text AS "employeeId"`,
          [tenant.companyId, id],
        );
        const assignment = removed.rows[0];
        if (!assignment) throw new ScheduleInputError("Assignment not found.");
        await client.query(
          `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
           VALUES ($1,$2,'schedule.assignment_removed','employee_schedule',$3::uuid,$4,$5,$6::jsonb)`,
          [tenant.companyId, tenant.userId, id, trace.requestId, trace.ipHash, JSON.stringify(assignment)],
        );
        await client.query("COMMIT");
        return NextResponse.json({ ok: true, message: "Schedule assignment removed." }, { headers: rateLimitHeaders(rate) });
      }

      const scheduleResult = await client.query<{ name: string }>(
        `SELECT name FROM work_schedules
         WHERE company_id = $1 AND id = $2 FOR UPDATE`,
        [tenant.companyId, id],
      );
      const schedule = scheduleResult.rows[0];
      if (!schedule) throw new ScheduleInputError("Schedule not found.");
      if (schedule.name === "Company Default") throw new ScheduleInputError("Company Default is managed from Settings and cannot be deleted.");
      const assignmentCount = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM employee_schedules
         WHERE company_id = $1 AND schedule_id = $2`,
        [tenant.companyId, id],
      );
      if ((assignmentCount.rows[0]?.count ?? 0) > 0) throw new ScheduleInputError("Remove this schedule's employee assignments before deleting it.");
      await client.query(`DELETE FROM work_schedules WHERE company_id = $1 AND id = $2`, [tenant.companyId, id]);
      await client.query(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
         VALUES ($1,$2,'schedule.deleted','work_schedule',$3::uuid,$4,$5,$6::jsonb)`,
        [tenant.companyId, tenant.userId, id, trace.requestId, trace.ipHash, JSON.stringify({ name: schedule.name })],
      );
      await client.query("COMMIT");
      return NextResponse.json({ ok: true, message: "Schedule deleted." }, { headers: rateLimitHeaders(rate) });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  } catch (error) {
    if (error instanceof ScheduleInputError) return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    console.error("Schedule delete failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to remove schedule record." }, { status: 500 });
  }
}
