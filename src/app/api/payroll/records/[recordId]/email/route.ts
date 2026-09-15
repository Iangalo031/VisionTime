import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { sendPayslipEmail } from "@/lib/payslip-email";
import { pool } from "@/lib/postgres";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request, routeContext: { params: Promise<{ recordId: string }> }) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const approveScope = authorization["payroll.approve"];
  const { recordId } = await routeContext.params;
  if (!uuidPattern.test(recordId)) return NextResponse.json({ ok: false, message: "Invalid payroll record." }, { status: 400 });
  if (!approveScope) return NextResponse.json({ ok: false, message: "Payroll approval permission is required to email payslips." }, { status: 403 });
  let force = false;
  try {
    const body = await request.json() as { force?: unknown };
    force = body.force === true;
  } catch { /* Empty body is allowed. */ }
  const access = await pool.query<{ branchId: string }>(
    `SELECT branch_id::text AS "branchId" FROM payroll_records WHERE company_id = $1 AND id = $2`,
    [tenant.companyId, recordId],
  );
  if (!access.rows[0]) return NextResponse.json({ ok: false, message: "Payroll record not found." }, { status: 404 });
  if (!canAccessBranch(approveScope, access.rows[0].branchId)) {
    return NextResponse.json({ ok: false, message: "This payslip is outside your payroll approval scope." }, { status: 403 });
  }
  try {
    const result = await sendPayslipEmail({ companyId: tenant.companyId, recordId, actorUserId: tenant.userId, force });
    return NextResponse.json({ ok: true, to: result.to });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to email the payslip.";
    return NextResponse.json({ ok: false, message }, { status: 409 });
  }
}
