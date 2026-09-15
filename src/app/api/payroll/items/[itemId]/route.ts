import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { refreshPayrollTotals } from "@/lib/payroll";
import { pool } from "@/lib/postgres";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function DELETE(request: Request, routeContext: { params: Promise<{ itemId: string }> }) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const { itemId } = await routeContext.params;
  if (!uuidPattern.test(itemId)) return NextResponse.json({ ok: false, message: "Invalid payroll item." }, { status: 400 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const itemResult = await client.query<{ recordId: string; branchId: string; periodStatus: string }>(
      `SELECT pi.payroll_record_id::text AS "recordId", pr.branch_id::text AS "branchId", pp.status AS "periodStatus"
       FROM payroll_items pi JOIN payroll_records pr ON pr.company_id = pi.company_id AND pr.id = pi.payroll_record_id
       JOIN payroll_periods pp ON pp.company_id = pr.company_id AND pp.id = pr.payroll_period_id
       WHERE pi.company_id = $1 AND pi.id = $2 AND pi.source = 'MANUAL' AND pi.editable FOR UPDATE OF pi, pr, pp`,
      [tenant.companyId, itemId],
    );
    const item = itemResult.rows[0];
    if (!item) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Editable payroll item not found." }, { status: 404 });
    }
    if (!canAccessBranch(authorization["payroll.create"], item.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "This payroll item is outside your scope." }, { status: 403 });
    }
    if (item.periodStatus !== "DRAFT") {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Only draft payroll items can be removed." }, { status: 409 });
    }
    await client.query(`DELETE FROM payroll_items WHERE company_id = $1 AND id = $2`, [tenant.companyId, itemId]);
    await refreshPayrollTotals(client, tenant.companyId, item.recordId);
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,'payroll.manual_item_removed','payroll_item',$3,jsonb_build_object('recordId',$4::text))`,
      [tenant.companyId, tenant.userId, itemId, item.recordId],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Payroll item deletion failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to remove the payroll item." }, { status: 500 });
  } finally { client.release(); }
}
