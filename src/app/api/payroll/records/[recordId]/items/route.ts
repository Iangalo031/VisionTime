import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { refreshPayrollTotals } from "@/lib/payroll";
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
  const createScope = authorization["payroll.create"];
  const { recordId } = await routeContext.params;
  if (!uuidPattern.test(recordId)) return NextResponse.json({ ok: false, message: "Invalid payroll record." }, { status: 400 });
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid payroll item." }, { status: 400 });
  }
  const type = body.type === "DEDUCTION" ? "DEDUCTION" : body.type === "EARNING" ? "EARNING" : "";
  const code = typeof body.code === "string" ? body.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_").slice(0, 40) : "";
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 160) : "";
  const amount = Math.round(Number(body.amount) * 100) / 100;
  if (!type || code.length < 2 || description.length < 2 || !Number.isFinite(amount) || amount <= 0 || amount > 999_999_999_999) {
    return NextResponse.json({ ok: false, message: "Enter a type, code, description, and positive amount." }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const recordResult = await client.query<{ branchId: string; periodStatus: string }>(
      `SELECT pr.branch_id::text AS "branchId", pp.status AS "periodStatus"
       FROM payroll_records pr JOIN payroll_periods pp ON pp.company_id = pr.company_id AND pp.id = pr.payroll_period_id
       WHERE pr.company_id = $1 AND pr.id = $2 FOR UPDATE OF pr, pp`,
      [tenant.companyId, recordId],
    );
    const record = recordResult.rows[0];
    if (!record) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Payroll record not found." }, { status: 404 });
    }
    if (!canAccessBranch(createScope, record.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "This employee is outside your payroll scope." }, { status: 403 });
    }
    if (record.periodStatus !== "DRAFT") {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Manual items can only be changed while payroll is in draft." }, { status: 409 });
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO payroll_items (company_id, payroll_record_id, item_type, code, description,
         amount, metadata, source, editable, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,jsonb_build_object('enteredBy',$7::text),'MANUAL',true,500)
       RETURNING id::text AS id`,
      [tenant.companyId, recordId, type, code, description, amount, tenant.userId],
    );
    await refreshPayrollTotals(client, tenant.companyId, recordId);
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,'payroll.manual_item_added','payroll_item',$3,
         jsonb_build_object('recordId',$4::text,'type',$5::text,'code',$6::text,'amount',$7::numeric))`,
      [tenant.companyId, tenant.userId, inserted.rows[0].id, recordId, type, code, amount],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, itemId: inserted.rows[0].id });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Payroll item creation failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to add the payroll item." }, { status: 500 });
  } finally { client.release(); }
}
