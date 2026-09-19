import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders } from "@/lib/security";
import {
  canAccessBranch,
  getAuthorizationMap,
  getTenantContext,
} from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type AttendanceDay = {
  id: string;
  branchId: string;
  employeeId: string;
  workDate: string;
  snapshot: unknown;
  voidedAt: string | null;
};

export async function DELETE(
  request: Request,
  routeContext: { params: Promise<{ attendanceDayId: string }> },
) {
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

  const { attendanceDayId } = await routeContext.params;
  if (!uuidPattern.test(attendanceDayId)) {
    return NextResponse.json(
      { ok: false, message: "The attendance record identifier is invalid." },
      { status: 400 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, message: "The delete confirmation is invalid." },
      { status: 400 },
    );
  }

  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
  const confirmation = typeof body.confirmation === "string" ? body.confirmation : "";
  if (confirmation !== "DELETE" || reason.length < 5) {
    return NextResponse.json(
      {
        ok: false,
        message: "Type DELETE and enter a reason of at least five characters to continue.",
      },
      { status: 400 },
    );
  }

  const authorization = await getAuthorizationMap(tenant);
  const voidScope = authorization["attendance.void"];
  if (!voidScope) {
    return NextResponse.json(
      { ok: false, message: "You do not have permission to delete attendance." },
      { status: 403 },
    );
  }

  const rate = await consumeRateLimit({
    request,
    companyId: tenant.companyId,
    subject: tenant.userId,
    policy: "attendance-void",
    limit: 12,
    windowSeconds: 3_600,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, message: "Too many attendance delete requests. Try again later." },
      { status: 429, headers: rateLimitHeaders(rate) },
    );
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const dayResult = await client.query<AttendanceDay>(
      `
        SELECT
          ad.id::text AS id,
          ad.branch_id::text AS "branchId",
          ad.employee_id::text AS "employeeId",
          ad.work_date::text AS "workDate",
          ad.voided_at::text AS "voidedAt",
          to_jsonb(ad) AS snapshot
        FROM attendance_days ad
        WHERE ad.company_id = $1
          AND ad.id = $2
        FOR UPDATE
      `,
      [tenant.companyId, attendanceDayId],
    );
    const day = dayResult.rows[0];

    if (!day) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "Attendance record not found." },
        { status: 404, headers: rateLimitHeaders(rate) },
      );
    }

    if (day.voidedAt) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "This attendance record has already been deleted." },
        { status: 409, headers: rateLimitHeaders(rate) },
      );
    }

    if (!canAccessBranch(voidScope, day.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "You cannot delete attendance in this branch." },
        { status: 403, headers: rateLimitHeaders(rate) },
      );
    }

    const lockedPayroll = await client.query<{ status: string }>(
      `
        SELECT status
        FROM payroll_periods
        WHERE company_id = $1
          AND period_start <= $2::date
          AND period_end >= $2::date
          AND (branch_id IS NULL OR branch_id = $3::uuid)
          AND status IN ('FOR_REVIEW', 'APPROVED', 'PAID', 'LOCKED')
        LIMIT 1
      `,
      [tenant.companyId, day.workDate, day.branchId],
    );
    if (lockedPayroll.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        {
          ok: false,
          message: "This attendance belongs to a submitted, approved, paid, or locked payroll period and cannot be deleted.",
        },
        { status: 409, headers: rateLimitHeaders(rate) },
      );
    }

    const eventsResult = await client.query<{ snapshot: unknown }>(
      `
        SELECT to_jsonb(ae) AS snapshot
        FROM attendance_events ae
        WHERE ae.company_id = $1
          AND ae.employee_id = $2
          AND ae.decision = 'ACCEPTED'
          AND (ae.captured_at AT TIME ZONE $4)::date = $3::date
        ORDER BY ae.captured_at ASC
        FOR UPDATE
      `,
      [tenant.companyId, day.employeeId, day.workDate, tenant.companyTimezone],
    );

    const correctionsResult = await client.query<{ snapshot: unknown }>(
      `
        SELECT to_jsonb(ac) AS snapshot
        FROM attendance_corrections ac
        WHERE ac.company_id = $1
          AND ac.attendance_day_id = $2
        ORDER BY ac.created_at ASC
        FOR UPDATE
      `,
      [tenant.companyId, day.id],
    );

    const voidResult = await client.query<{ id: string }>(
      `
        INSERT INTO attendance_voids (
          company_id, branch_id, employee_id, attendance_day_id, work_date,
          voided_by_user_id, reason,
          attendance_day_snapshot, events_snapshot, corrections_snapshot
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb)
        RETURNING id::text AS id
      `,
      [
        tenant.companyId,
        day.branchId,
        day.employeeId,
        day.id,
        day.workDate,
        tenant.userId,
        reason,
        JSON.stringify(day.snapshot ?? {}),
        JSON.stringify(eventsResult.rows.map((row) => row.snapshot)),
        JSON.stringify(correctionsResult.rows.map((row) => row.snapshot)),
      ],
    );

    const cancelledCorrections = await client.query(
      `
        UPDATE attendance_corrections
        SET
          status = 'CANCELLED',
          reviewed_by_user_id = $3,
          reviewed_at = now(),
          review_note = COALESCE(NULLIF(review_note, ''), 'Cancelled because the attendance record was deleted.')
        WHERE company_id = $1
          AND attendance_day_id = $2
          AND status = 'PENDING'
      `,
      [tenant.companyId, day.id, tenant.userId],
    );

    const deletedEvents = await client.query(
      `
        DELETE FROM attendance_events
        WHERE company_id = $1
          AND employee_id = $2
          AND decision = 'ACCEPTED'
          AND (captured_at AT TIME ZONE $4)::date = $3::date
      `,
      [tenant.companyId, day.employeeId, day.workDate, tenant.companyTimezone],
    );

    await client.query(
      `
        UPDATE attendance_days
        SET
          status = 'INCOMPLETE',
          regular_minutes = 0,
          overtime_minutes = 0,
          late_minutes = 0,
          undertime_minutes = 0,
          break_minutes = 0,
          first_time_in = NULL,
          last_time_out = NULL,
          approved_by_user_id = NULL,
          approved_at = NULL,
          calculation_version = 'attendance-void-v1',
          voided_at = now(),
          voided_by_user_id = $3,
          void_reason = $4
        WHERE company_id = $1
          AND id = $2
      `,
      [tenant.companyId, day.id, tenant.userId, reason],
    );

    await client.query(
      `
        INSERT INTO audit_logs (
          company_id, actor_user_id, action, entity_type, entity_id, metadata
        )
        VALUES (
          $1, $2, 'attendance.deleted', 'attendance_void', $3,
          jsonb_build_object(
            'attendanceDayId', $4::text,
            'employeeId', $5::text,
            'branchId', $6::text,
            'workDate', $7::text,
            'deletedEventCount', $8::int,
            'cancelledCorrectionCount', $9::int,
            'reason', $10::text
          )
        )
      `,
      [
        tenant.companyId,
        tenant.userId,
        voidResult.rows[0].id,
        day.id,
        day.employeeId,
        day.branchId,
        day.workDate,
        deletedEvents.rowCount ?? 0,
        cancelledCorrections.rowCount ?? 0,
        reason,
      ],
    );

    await client.query("COMMIT");
    return NextResponse.json(
      {
        ok: true,
        voidId: voidResult.rows[0].id,
        deletedEventCount: deletedEvents.rowCount ?? 0,
        message: "Attendance deleted. The next accepted face recognition can create a fresh Time In.",
      },
      { headers: rateLimitHeaders(rate) },
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error(
      "Attendance delete failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );
    return NextResponse.json(
      { ok: false, message: "Unable to delete the attendance record." },
      { status: 500, headers: rateLimitHeaders(rate) },
    );
  } finally {
    client.release();
  }
}
