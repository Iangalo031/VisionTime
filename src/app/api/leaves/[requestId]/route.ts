import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { calculateLeaveDates, validLeaveDate } from "@/lib/leave";
import { pool } from "@/lib/postgres";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type LockedRequest = {
  id: string; employeeId: string; leaveTypeId: string; branchId: string;
  startDate: string; endDate: string; requestedDays: number; portion: string;
  status: string; requestMetadata: Record<string, unknown>; tracksBalance: boolean;
  defaultAnnualBalance: number;
};

export async function PATCH(
  request: Request,
  routeContext: { params: Promise<{ requestId: string }> },
) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const { requestId } = await routeContext.params;
  if (!uuidPattern.test(requestId)) return NextResponse.json({ ok: false, message: "Invalid leave request." }, { status: 400 });
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid leave decision." }, { status: 400 });
  }
  const action = typeof body.action === "string" ? body.action.toUpperCase() : "";
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : "";
  if (!new Set(["APPROVE", "REJECT", "CANCEL"]).has(action) || ((action === "REJECT" || action === "CANCEL") && note.length < 3)) {
    return NextResponse.json({ ok: false, message: "Choose a valid action and include a short reason when rejecting or cancelling." }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query<LockedRequest>(
      `SELECT lr.id::text AS id, lr.employee_id::text AS "employeeId",
              lr.leave_type_id::text AS "leaveTypeId", lr.branch_id::text AS "branchId",
              lr.start_date::text AS "startDate", lr.end_date::text AS "endDate",
              lr.requested_days::float8 AS "requestedDays", lr.portion, lr.status,
              lr.request_metadata AS "requestMetadata", lt.tracks_balance AS "tracksBalance",
              lt.default_annual_balance::float8 AS "defaultAnnualBalance"
       FROM leave_requests lr
       JOIN leave_types lt ON lt.company_id = lr.company_id AND lt.id = lr.leave_type_id
       WHERE lr.company_id = $1 AND lr.id = $2 FOR UPDATE OF lr`,
      [tenant.companyId, requestId],
    );
    const item = locked.rows[0];
    if (!item) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Leave request not found." }, { status: 404 });
    }
    const approveScope = authorization["leaves.approve"];
    const requestScope = authorization["leaves.request"];
    const canApprove = canAccessBranch(approveScope, item.branchId);
    const canRequest = canAccessBranch(requestScope, item.branchId);
    if ((action === "APPROVE" || action === "REJECT" || (action === "CANCEL" && item.status === "APPROVED")) && !canApprove) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "You cannot decide leave requests in this branch." }, { status: 403 });
    }
    if (action === "CANCEL" && item.status === "PENDING" && !canRequest && !canApprove) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "You cannot cancel this leave request." }, { status: 403 });
    }
    if ((action === "APPROVE" || action === "REJECT") && item.status !== "PENDING") {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Only pending requests can be approved or rejected." }, { status: 409 });
    }
    if (action === "CANCEL" && !new Set(["PENDING", "APPROVED"]).has(item.status)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "This request can no longer be cancelled." }, { status: 409 });
    }

    const savedDates = Array.isArray(item.requestMetadata?.workDates)
      ? item.requestMetadata.workDates.filter((value): value is string => typeof value === "string" && validLeaveDate(value)).slice(0, 366)
      : [];
    const calculated = savedDates.length
      ? { dates: savedDates }
      : await calculateLeaveDates(client, tenant.companyId, item.employeeId, item.startDate, item.endDate, item.portion);
    const year = Number(item.startDate.slice(0, 4));

    if (action === "APPROVE") {
      const attended = await client.query(
        `SELECT 1 FROM attendance_events WHERE company_id = $1 AND employee_id = $2
           AND decision = 'ACCEPTED' AND (captured_at AT TIME ZONE $4)::date = ANY($3::date[]) LIMIT 1`,
        [tenant.companyId, item.employeeId, calculated.dates, tenant.companyTimezone],
      );
      if (attended.rowCount) {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Attendance already exists on one of the requested dates. Resolve attendance before approving leave." }, { status: 409 });
      }
      if (item.tracksBalance) {
        await client.query(
          `INSERT INTO leave_balances (company_id, employee_id, leave_type_id, balance_year, opening_balance)
           VALUES ($1,$2,$3,$4,$5) ON CONFLICT (company_id, employee_id, leave_type_id, balance_year) DO NOTHING`,
          [tenant.companyId, item.employeeId, item.leaveTypeId, year, item.defaultAnnualBalance],
        );
        const balance = await client.query<{ available: number }>(
          `SELECT (opening_balance + adjusted_balance - used_balance)::float8 AS available
           FROM leave_balances WHERE company_id = $1 AND employee_id = $2
             AND leave_type_id = $3 AND balance_year = $4 FOR UPDATE`,
          [tenant.companyId, item.employeeId, item.leaveTypeId, year],
        );
        if (!balance.rows[0] || Number(balance.rows[0].available) < Number(item.requestedDays)) {
          await client.query("ROLLBACK");
          return NextResponse.json({ ok: false, message: "The employee does not have enough available leave balance." }, { status: 409 });
        }
        await client.query(
          `UPDATE leave_balances SET used_balance = used_balance + $5
           WHERE company_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND balance_year = $4`,
          [tenant.companyId, item.employeeId, item.leaveTypeId, year, item.requestedDays],
        );
      }
      await client.query(
        `INSERT INTO attendance_days (
           company_id, branch_id, employee_id, work_date, status,
           regular_minutes, overtime_minutes, late_minutes, undertime_minutes, break_minutes,
           approved_by_user_id, approved_at, calculation_version
         )
         SELECT $1,$2,$3,day,'LEAVE',0,0,0,0,0,$4,now(),'phase7-leave-v1'
         FROM unnest($5::date[]) AS day
         ON CONFLICT (company_id, employee_id, work_date)
         DO UPDATE SET status = 'LEAVE', approved_by_user_id = $4, approved_at = now(),
                       calculation_version = 'phase7-leave-v1'
         WHERE attendance_days.first_time_in IS NULL AND attendance_days.last_time_out IS NULL`,
        [tenant.companyId, item.branchId, item.employeeId, tenant.userId, calculated.dates],
      );
      await client.query(
        `UPDATE leave_requests SET status = 'APPROVED', reviewed_by_user_id = $3,
           reviewed_at = now(), review_note = NULLIF($4,''),
           request_metadata = request_metadata || jsonb_build_object('approvedWorkDates',$5::jsonb)
         WHERE company_id = $1 AND id = $2`,
        [tenant.companyId, item.id, tenant.userId, note, JSON.stringify(calculated.dates)],
      );
    } else if (action === "REJECT") {
      await client.query(
        `UPDATE leave_requests SET status = 'REJECTED', reviewed_by_user_id = $3,
           reviewed_at = now(), review_note = $4 WHERE company_id = $1 AND id = $2`,
        [tenant.companyId, item.id, tenant.userId, note],
      );
    } else {
      if (item.status === "APPROVED") {
        if (item.tracksBalance) {
          await client.query(
            `UPDATE leave_balances SET used_balance = GREATEST(0, used_balance - $5)
             WHERE company_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND balance_year = $4`,
            [tenant.companyId, item.employeeId, item.leaveTypeId, year, item.requestedDays],
          );
        }
        await client.query(
          `DELETE FROM attendance_days ad WHERE ad.company_id = $1 AND ad.employee_id = $2
             AND ad.work_date = ANY($3::date[]) AND ad.status = 'LEAVE'
             AND ad.calculation_version = 'phase7-leave-v1'
             AND NOT EXISTS (
               SELECT 1 FROM attendance_events ae WHERE ae.company_id = ad.company_id
                 AND ae.employee_id = ad.employee_id AND ae.decision = 'ACCEPTED'
                 AND (ae.captured_at AT TIME ZONE $4)::date = ad.work_date
             )`,
          [tenant.companyId, item.employeeId, calculated.dates, tenant.companyTimezone],
        );
      }
      await client.query(
        `UPDATE leave_requests SET status = 'CANCELLED', cancelled_by_user_id = $3,
           cancelled_at = now(), cancellation_reason = $4 WHERE company_id = $1 AND id = $2`,
        [tenant.companyId, item.id, tenant.userId, note],
      );
    }

    const auditAction = action === "APPROVE" ? "leave.request_approved"
      : action === "REJECT" ? "leave.request_rejected" : "leave.request_cancelled";
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,$3,'leave_request',$4,
         jsonb_build_object('employeeId',$5::text,'branchId',$6::text,'previousStatus',$7::text,
           'requestedDays',$8::numeric,'note',$9::text))`,
      [tenant.companyId, tenant.userId, auditAction, item.id, item.employeeId,
       item.branchId, item.status, item.requestedDays, note],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, status: action === "APPROVE" ? "APPROVED" : action === "REJECT" ? "REJECTED" : "CANCELLED" });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Leave decision failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to update the leave request." }, { status: 500 });
  } finally { client.release(); }
}
