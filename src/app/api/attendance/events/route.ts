import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { localWorkDate, recalculateAttendanceDay } from "@/lib/attendance";
import { pool } from "@/lib/postgres";
import {
  canAccessBranch,
  getAuthorizationMap,
  getTenantContext,
} from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const eventTypes = [
  "TIME_IN",
  "TIME_OUT",
  "BREAK_OUT",
  "BREAK_IN",
  "OVERTIME_START",
  "OVERTIME_END",
] as const;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Authentication is required." },
      { status: 401 },
    );
  }

  const tenant = await getTenantContext(session.user.id);
  if (!tenant) {
    return NextResponse.json(
      { ok: false, message: "Company setup is required." },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, message: "The attendance event data is invalid." },
      { status: 400 },
    );
  }

  const employeeId = typeof body.employeeId === "string" ? body.employeeId : "";
  const eventType = typeof body.eventType === "string" ? body.eventType : "";
  const capturedAt = typeof body.capturedAt === "string" ? body.capturedAt : "";
  const capturedDate = new Date(capturedAt);

  if (!uuidPattern.test(employeeId)) {
    return NextResponse.json(
      { ok: false, message: "Select a valid employee." },
      { status: 400 },
    );
  }

  if (!eventTypes.includes(eventType as (typeof eventTypes)[number])) {
    return NextResponse.json(
      { ok: false, message: "Select a valid attendance event." },
      { status: 400 },
    );
  }

  if (Number.isNaN(capturedDate.getTime())) {
    return NextResponse.json(
      { ok: false, message: "Enter a valid event date and time." },
      { status: 400 },
    );
  }

  if (capturedDate.getTime() > Date.now() + 5 * 60_000) {
    return NextResponse.json(
      { ok: false, message: "Attendance events cannot be recorded in the future." },
      { status: 400 },
    );
  }

  const authorization = await getAuthorizationMap(tenant);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const employeeResult = await client.query<{ branchId: string }>(
      `
        SELECT branch_id::text AS "branchId"
        FROM employees
        WHERE company_id = $1
          AND id = $2
          AND deleted_at IS NULL
          AND employment_status IN ('PROBATIONARY','REGULAR')
        FOR UPDATE
      `,
      [tenant.companyId, employeeId],
    );
    const employee = employeeResult.rows[0];

    if (!employee) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "The selected employee is unavailable." },
        { status: 404 },
      );
    }

    if (!canAccessBranch(authorization["attendance.edit"], employee.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "You cannot edit attendance in this branch." },
        { status: 403 },
      );
    }

    const duplicateResult = await client.query(
      `
        SELECT id
        FROM attendance_events
        WHERE company_id = $1
          AND employee_id = $2
          AND event_type = $3
          AND decision = 'ACCEPTED'
          AND captured_at BETWEEN $4::timestamptz - interval '60 seconds'
                              AND $4::timestamptz + interval '60 seconds'
        LIMIT 1
      `,
      [tenant.companyId, employeeId, eventType, capturedAt],
    );

    if (duplicateResult.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        {
          ok: false,
          message: "A matching event already exists within the duplicate window.",
        },
        { status: 409 },
      );
    }

    const eventResult = await client.query<{ id: string }>(
      `
        INSERT INTO attendance_events (
          company_id, branch_id, employee_id, source_event_id,
          event_type, captured_at, source, decision, created_by_user_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, 'MANUAL', 'ACCEPTED', $7)
        RETURNING id
      `,
      [
        tenant.companyId,
        employee.branchId,
        employeeId,
        randomUUID(),
        eventType,
        capturedAt,
        tenant.userId,
      ],
    );

    const workDate = await localWorkDate(client, capturedAt, tenant.companyTimezone);
    const summary = await recalculateAttendanceDay(client, tenant, employeeId, workDate);

    await client.query(
      `
        INSERT INTO audit_logs (
          company_id, actor_user_id, action, entity_type, entity_id, metadata
        )
        VALUES (
          $1, $2, 'attendance.event_created', 'attendance_event', $3,
          jsonb_build_object(
            'employeeId', $4::text,
            'branchId', $5::text,
            'eventType', $6::text,
            'workDate', $7::text,
            'source', 'MANUAL'
          )
        )
      `,
      [
        tenant.companyId,
        tenant.userId,
        eventResult.rows[0].id,
        employeeId,
        employee.branchId,
        eventType,
        workDate,
      ],
    );

    await client.query("COMMIT");
    return NextResponse.json(
      {
        ok: true,
        eventId: eventResult.rows[0].id,
        workDate,
        attendanceDayId: summary.attendanceDayId,
        status: summary.status,
      },
      { status: 201 },
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error(
      "Attendance event creation failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );
    return NextResponse.json(
      { ok: false, message: "Unable to record the attendance event." },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}
