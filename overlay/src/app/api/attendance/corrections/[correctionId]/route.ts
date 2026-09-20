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

export async function PATCH(
  request: Request,
  routeContext: { params: Promise<{ correctionId: string }> },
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

  const { correctionId } = await routeContext.params;
  if (!uuidPattern.test(correctionId)) {
    return NextResponse.json(
      { ok: false, message: "The correction identifier is invalid." },
      { status: 400 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, message: "The review data is invalid." },
      { status: 400 },
    );
  }

  const action = typeof body.action === "string" ? body.action.toUpperCase() : "";
  const reviewNote =
    typeof body.reviewNote === "string" ? body.reviewNote.trim().slice(0, 1000) : "";

  if (action !== "APPROVE" && action !== "REJECT") {
    return NextResponse.json(
      { ok: false, message: "Select approve or reject." },
      { status: 400 },
    );
  }

  if (action === "REJECT" && reviewNote.length < 3) {
    return NextResponse.json(
      { ok: false, message: "Enter a short reason for rejection." },
      { status: 400 },
    );
  }

  const authorization = await getAuthorizationMap(tenant);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const correctionResult = await client.query<{
      branchId: string;
      attendanceDayId: string;
      employeeId: string;
      proposedStatus: string;
      proposedFirstTimeIn: Date | null;
      proposedLastTimeOut: Date | null;
      proposedRegularMinutes: number;
      proposedOvertimeMinutes: number;
      proposedLateMinutes: number;
      proposedUndertimeMinutes: number;
      proposedBreakMinutes: number;
    }>(
      `
        SELECT
          branch_id::text AS "branchId",
          attendance_day_id::text AS "attendanceDayId",
          employee_id::text AS "employeeId",
          proposed_status AS "proposedStatus",
          proposed_first_time_in AS "proposedFirstTimeIn",
          proposed_last_time_out AS "proposedLastTimeOut",
          proposed_regular_minutes AS "proposedRegularMinutes",
          proposed_overtime_minutes AS "proposedOvertimeMinutes",
          proposed_late_minutes AS "proposedLateMinutes",
          proposed_undertime_minutes AS "proposedUndertimeMinutes",
          proposed_break_minutes AS "proposedBreakMinutes"
        FROM attendance_corrections
        WHERE company_id = $1
          AND id = $2
          AND status = 'PENDING'
        FOR UPDATE
      `,
      [tenant.companyId, correctionId],
    );
    const correction = correctionResult.rows[0];

    if (!correction) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "Pending correction not found." },
        { status: 404 },
      );
    }

    if (!canAccessBranch(authorization["attendance.approve"], correction.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "You cannot review corrections in this branch." },
        { status: 403 },
      );
    }

    if (action === "APPROVE") {
      const updatedDay = await client.query(
        `
          UPDATE attendance_days
          SET
            status = $3,
            first_time_in = $4,
            last_time_out = $5,
            regular_minutes = $6,
            overtime_minutes = $7,
            late_minutes = $8,
            undertime_minutes = $9,
            break_minutes = $10,
            approved_by_user_id = $11,
            approved_at = now(),
          calculation_version = 'manual-correction-v1'
        WHERE company_id = $1
          AND id = $2
          AND voided_at IS NULL
        `,
        [
          tenant.companyId,
          correction.attendanceDayId,
          correction.proposedStatus,
          correction.proposedFirstTimeIn,
          correction.proposedLastTimeOut,
          correction.proposedRegularMinutes,
          correction.proposedOvertimeMinutes,
          correction.proposedLateMinutes,
          correction.proposedUndertimeMinutes,
          correction.proposedBreakMinutes,
          tenant.userId,
        ],
      );

      if (!updatedDay.rowCount) {
        throw new Error("Attendance day disappeared during correction approval.");
      }
    }

    await client.query(
      `
        UPDATE attendance_corrections
        SET
          status = $3,
          reviewed_by_user_id = $4,
          reviewed_at = now(),
          review_note = NULLIF($5, '')
        WHERE company_id = $1
          AND id = $2
      `,
      [
        tenant.companyId,
        correctionId,
        action === "APPROVE" ? "APPROVED" : "REJECTED",
        tenant.userId,
        reviewNote,
      ],
    );

    await client.query(
      `
        INSERT INTO audit_logs (
          company_id, actor_user_id, action, entity_type, entity_id, metadata
        )
        VALUES (
          $1, $2, $3, 'attendance_correction', $4,
          jsonb_build_object(
            'attendanceDayId', $5::text,
            'employeeId', $6::text,
            'branchId', $7::text
          )
        )
      `,
      [
        tenant.companyId,
        tenant.userId,
        action === "APPROVE"
          ? "attendance.correction_approved"
          : "attendance.correction_rejected",
        correctionId,
        correction.attendanceDayId,
        correction.employeeId,
        correction.branchId,
      ],
    );

    await client.query("COMMIT");
    return NextResponse.json({ ok: true, status: action === "APPROVE" ? "APPROVED" : "REJECTED" });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error(
      "Attendance correction review failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );
    return NextResponse.json(
      { ok: false, message: "Unable to review the correction." },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}
