import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { parsePayrollRules } from "@/lib/payroll";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["payroll.approve"]?.companyWide) {
    return NextResponse.json({ ok: false, message: "Company-wide payroll approval permission is required." }, { status: 403 });
  }
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ ok: false, message: "Invalid payroll settings." }, { status: 400 });
  }
  const rules = parsePayrollRules(body);
  rules.settingsReviewed = true;
  try {
    await pool.query(
      `WITH updated AS (
         UPDATE companies SET payroll_settings = payroll_settings || $2::jsonb WHERE id = $1 RETURNING id
       )
       INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       SELECT $1,$3,'payroll.settings_updated','company',$1,$2::jsonb FROM updated`,
      [tenant.companyId, JSON.stringify(rules), tenant.userId],
    );
    return NextResponse.json({ ok: true, settings: rules });
  } catch (error) {
    console.error("Payroll settings update failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to save payroll settings." }, { status: 500 });
  }
}
