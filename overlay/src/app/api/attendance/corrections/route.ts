import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import {
  canAccessBranch,
  getAuthorizationMap,
  getTenantContext,
} from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = [
  "PRESENT",
  "ABSENT",
  "LATE",
  "LEAVE",
  "HOLIDAY",
  "REST_DAY",
  "INCOMPLETE",
] as const;

function minutes(value: unknown) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 && number <= 10_080
    ? number
    : null;
}

function optionalTimestamp(value: unknown) {
  if (value === null || value === "" || value === undefined) return null;
  if (typeof value !== "string" || Number.isNaN(new Date(value).getTime())) return undefined;
  return value;
}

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
      { ok: false, message: "The correction data is invalid." },
      { status: 400 },
    );
  }

  const attendanceDayId =
    typeof body.attendanceDayId === "string" ? body.attendanceDayId : "";
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
  const proposedStatus = typeof body.proposedStatus === "string" ? body.proposedStatus : "";
  const firstTimeIn = optionalTimestamp(body.proposedFirstTimeIn);
  const lastTimeOut = optionalTimestamp(body.proposedLastTimeOut);
  const regularMinutes = minutes(body.proposedRegularMinutes);
  const overtimeMinutes = minutes(body.proposedOvertimeMinutes);
  const lateMinutes = minutes(body.proposedLateMinutes);
  const undertimeMinutes = minutes(body.proposedUndertimeMinutes);
  const breakMinutes = minutes(body.proposedBreakMinutes);

  if (!uuidPattern.test(attendanceDayId) || reason.length < 5) {
    return NextResponse.json(
      { ok: false, message: "Select an attendance record and enter a clear reason." },
      { status: 400 },
    );
  }

  if (!statuses.includes(proposedStatus as (typeof statuses)[number])) {
    return NextResponse.json(
      { ok: false, message: "Select a valid proposed status." },
      { status: 400 },
    );
  }

  if (
    firstTimeIn === undefined ||
    lastTimeOut === undefined ||
    regularMinutes === null ||
    overtimeMinutes === null ||
    lateMinutes === null ||
    undertimeMinutes === null ||
    breakMinutes === null
  ) {
    return NextResponse.json(
      { ok: false, message: "Enter valid proposed times and minute values." },
      { status: 400 },
    );
  }

  if (
    firstTimeIn &&
    lastTimeOut &&
    new Date(lastTimeOut).getTime() <= new Date(firstTimeIn).getTime()
  ) {
    return NextResponse.json(
      { ok: false, message: "Time out must be after time in." },
      { status: 400 },
    );
  }

  const authorization = await getAuthorizationMap(tenant);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const dayResult = await client.query<{
      branchId: string;
      employeeId: string;
    }>(
      `
        SELECT
          branch_id::text AS "branchId",
          employee_id::text AS "employeeId"
        FROM attendance_days
        WHERE company_id = $1
          AND id = $2
          AND voided_at IS NULL
        FOR UPDATE
      `,
      [tenant.companyId, attendanceDayId],
    );
    const day = dayResult.rows[0];

    if (!day) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "Attendance record not found." },
        { status: 404 },
      );
    }

    if (!canAccessBranch(authorization["attendance.edit"], day.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "You cannot request corrections in this branch." },
        { status: 403 },
      );
    }

    const pendingResult = await client.query(
      `
        SELECT id
        FROM attendance_corrections
        WHERE company_id = $1
          AND attendance_day_id = $2
          AND status = 'PENDING'
        LIMIT 1
      `,
      [tenant.companyId, attendanceDayId],
    );

    if (pendingResult.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "This attendance record already has a pending correction." },
        { status: 409 },
      );
    }

    const correctionResult = await client.query<{ id: string }>(
      `
        INSERT INTO attendance_corrections (
          company_id, branch_id, attendance_day_id, employee_id,
          requested_by_user_id, reason, proposed_status,
          proposed_first_time_in, proposed_last_time_out,
          proposed_regular_minutes, proposed_overtime_minutes,
          proposed_late_minutes, proposed_undertime_minutes,
          proposed_break_minutes
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12, $13, $14
        )
        RETURNING id
      `,
      [
        tenant.companyId,
        day.branchId,
        attendanceDayId,
        day.employeeId,
        tenant.userId,
        reason,
        proposedStatus,
        firstTimeIn,
        lastTimeOut,
        regularMinutes,
        overtimeMinutes,
        lateMinutes,
        undertimeMinutes,
        breakMinutes,
      ],
    );

    await client.query(
      `
        INSERT INTO audit_logs (
          company_id, actor_user_id, action, entity_type, entity_id, metadata
        )
        VALUES (
          $1, $2, 'attendance.correction_requested',
          'attendance_correction', $3,
          jsonb_build_object(
            'attendanceDayId', $4::text,
            'employeeId', $5::text,
            'branchId', $6::text
          )
        )
      `,
      [
        tenant.companyId,
        tenant.userId,
        correctionResult.rows[0].id,
        attendanceDayId,
        day.employeeId,
        day.branchId,
      ],
    );

    await client.query("COMMIT");
    return NextResponse.json(
      { ok: true, correctionId: correctionResult.rows[0].id },
      { status: 201 },
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error(
      "Attendance correction request failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );
    return NextResponse.json(
      { ok: false, message: "Unable to submit the correction request." },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}
