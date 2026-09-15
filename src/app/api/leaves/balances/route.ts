import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function PATCH(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const approveScope = authorization["leaves.approve"];
  if (!approveScope) return NextResponse.json({ ok: false, message: "You cannot adjust leave balances." }, { status: 403 });
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid balance adjustment." }, { status: 400 });
  }
  const employeeId = typeof body.employeeId === "string" ? body.employeeId : "";
  const leaveTypeId = typeof body.leaveTypeId === "string" ? body.leaveTypeId : "";
  const balanceYear = Number(body.balanceYear);
  const adjustmentDelta = Number(body.adjustmentDelta);
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (!uuidPattern.test(employeeId) || !uuidPattern.test(leaveTypeId) ||
      !Number.isInteger(balanceYear) || balanceYear < 2000 || balanceYear > 2200 ||
      !Number.isFinite(adjustmentDelta) || adjustmentDelta === 0 || Math.abs(adjustmentDelta) > 365 || reason.length < 3) {
    return NextResponse.json({ ok: false, message: "Enter a valid employee, leave type, year, non-zero adjustment, and reason." }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const subject = await client.query<{ branchId: string; defaultBalance: number; tracksBalance: boolean }>(
      `SELECT e.branch_id::text AS "branchId", lt.default_annual_balance::float8 AS "defaultBalance",
              lt.tracks_balance AS "tracksBalance"
       FROM employees e CROSS JOIN leave_types lt
       WHERE e.company_id = $1 AND e.id = $2 AND e.deleted_at IS NULL
         AND e.employment_status IN ('PROBATIONARY','REGULAR')
         AND lt.company_id = $1 AND lt.id = $3 AND lt.status = 'ACTIVE'`,
      [tenant.companyId, employeeId, leaveTypeId],
    );
    const item = subject.rows[0];
    if (!item || !canAccessBranch(approveScope, item.branchId) || !item.tracksBalance) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "The employee or tracked leave balance is unavailable." }, { status: 404 });
    }
    await client.query(
      `INSERT INTO leave_balances (company_id, employee_id, leave_type_id, balance_year, opening_balance)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (company_id, employee_id, leave_type_id, balance_year) DO NOTHING`,
      [tenant.companyId, employeeId, leaveTypeId, balanceYear, item.defaultBalance],
    );
    const balance = await client.query<{ previousAdjusted: number; opening: number; used: number }>(
      `SELECT adjusted_balance::float8 AS "previousAdjusted", opening_balance::float8 AS opening,
              used_balance::float8 AS used FROM leave_balances
       WHERE company_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND balance_year = $4 FOR UPDATE`,
      [tenant.companyId, employeeId, leaveTypeId, balanceYear],
    );
    const current = balance.rows[0];
    const nextAdjusted = Number(current.previousAdjusted) + adjustmentDelta;
    if (Number(current.opening) + nextAdjusted < Number(current.used)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "This adjustment would make the available balance negative." }, { status: 409 });
    }
    await client.query(
      `UPDATE leave_balances SET adjusted_balance = $5
       WHERE company_id = $1 AND employee_id = $2 AND leave_type_id = $3 AND balance_year = $4`,
      [tenant.companyId, employeeId, leaveTypeId, balanceYear, nextAdjusted],
    );
    await client.query(
      `INSERT INTO leave_balance_adjustments (
         company_id, employee_id, leave_type_id, balance_year, adjustment_delta,
         previous_adjusted_balance, new_adjusted_balance, reason, created_by_user_id
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [tenant.companyId, employeeId, leaveTypeId, balanceYear, adjustmentDelta,
       current.previousAdjusted, nextAdjusted, reason, tenant.userId],
    );
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,'leave.balance_adjusted','employee',$3,
         jsonb_build_object('leaveTypeId',$4::text,'balanceYear',$5::int,
           'adjustmentDelta',$6::numeric,'newAdjustedBalance',$7::numeric,'reason',$8::text))`,
      [tenant.companyId, tenant.userId, employeeId, leaveTypeId, balanceYear,
       adjustmentDelta, nextAdjusted, reason],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, adjustedBalance: nextAdjusted,
      available: Number(current.opening) + nextAdjusted - Number(current.used) });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Leave balance adjustment failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to adjust the leave balance." }, { status: 500 });
  } finally { client.release(); }
}
