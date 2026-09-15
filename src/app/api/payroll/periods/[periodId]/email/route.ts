import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { sendPayslipEmail } from "@/lib/payslip-email";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext, type PermissionScope } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function canAccessAll(scope: PermissionScope | undefined, branchIds: string[]) {
  return Boolean(scope && (scope.companyWide || branchIds.every((id) => scope.branchIds.includes(id))));
}

export async function POST(request: Request, routeContext: { params: Promise<{ periodId: string }> }) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const approveScope = authorization["payroll.approve"];
  const { periodId } = await routeContext.params;
  if (!uuidPattern.test(periodId)) return NextResponse.json({ ok: false, message: "Invalid payroll period." }, { status: 400 });
  if (!approveScope) return NextResponse.json({ ok: false, message: "Payroll approval permission is required to email payslips." }, { status: 403 });
  let force = false;
  try {
    const body = await request.json() as { force?: unknown };
    force = body.force === true;
  } catch { /* Empty body is allowed. */ }
  const periodResult = await pool.query<{ status: string }>(
    `SELECT status FROM payroll_periods WHERE company_id = $1 AND id = $2`,
    [tenant.companyId, periodId],
  );
  const period = periodResult.rows[0];
  if (!period) return NextResponse.json({ ok: false, message: "Payroll period not found." }, { status: 404 });
  if (!new Set(["APPROVED", "PAID", "LOCKED"]).has(period.status)) {
    return NextResponse.json({ ok: false, message: "Approve the payroll before emailing payslips." }, { status: 409 });
  }
  const records = await pool.query<{ id: string; employeeName: string; branchId: string; emailStatus: string }>(
    `SELECT pr.id::text AS id, concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName",
            pr.branch_id::text AS "branchId", pr.payslip_email_status AS "emailStatus"
     FROM payroll_records pr JOIN employees e ON e.company_id = pr.company_id AND e.id = pr.employee_id
     WHERE pr.company_id = $1 AND pr.payroll_period_id = $2 ORDER BY e.last_name, e.first_name LIMIT 100`,
    [tenant.companyId, periodId],
  );
  if (!canAccessAll(approveScope, [...new Set(records.rows.map((row) => row.branchId))])) {
    return NextResponse.json({ ok: false, message: "This period includes a branch outside your approval scope." }, { status: 403 });
  }
  let sent = 0;
  let skipped = 0;
  const failures: Array<{ employeeName: string; message: string }> = [];
  for (const record of records.rows) {
    if (!force && record.emailStatus === "SENT") { skipped += 1; continue; }
    try {
      await sendPayslipEmail({ companyId: tenant.companyId, recordId: record.id, actorUserId: tenant.userId, force });
      sent += 1;
    } catch (error) {
      failures.push({ employeeName: record.employeeName, message: error instanceof Error ? error.message : "Delivery failed." });
    }
  }
  return NextResponse.json({ ok: failures.length === 0, sent, skipped, failed: failures.length, failures });
}
