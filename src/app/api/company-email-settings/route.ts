import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  getCompanyEmailStatus,
  removeCompanyEmailSettings,
  saveCompanyEmailSettings,
  testCompanyGmail,
} from "@/lib/payslip-email";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requestContext(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return null;
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["payroll.approve"]?.companyWide) return { forbidden: true as const, tenant };
  return { forbidden: false as const, tenant };
}

export async function GET(request: Request) {
  const context = await requestContext(request);
  if (!context) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  if (context.forbidden) return NextResponse.json({ ok: false, message: "Company-wide payroll approval permission is required." }, { status: 403 });
  try {
    return NextResponse.json({ ok: true, emailSettings: await getCompanyEmailStatus(context.tenant.companyId) },
      { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load company email settings.";
    return NextResponse.json({ ok: false, message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const context = await requestContext(request);
  if (!context) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  if (context.forbidden) return NextResponse.json({ ok: false, message: "Company-wide payroll approval permission is required." }, { status: 403 });
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid company email settings." }, { status: 400 });
  }
  const action = body.action === "TEST" ? "TEST" : "SAVE";
  try {
    if (action === "TEST") {
      const emailSettings = await testCompanyGmail(context.tenant.companyId);
      await pool.query(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
         VALUES ($1,$2,'company.email_settings_verified','company',$1,'{}'::jsonb)`,
        [context.tenant.companyId, context.tenant.userId],
      );
      return NextResponse.json({ ok: true, emailSettings });
    }
    const emailSettings = await saveCompanyEmailSettings({
      companyId: context.tenant.companyId,
      actorUserId: context.tenant.userId,
      senderEmail: typeof body.senderEmail === "string" ? body.senderEmail : "",
      senderName: typeof body.senderName === "string" ? body.senderName : "",
      appPassword: typeof body.appPassword === "string" ? body.appPassword : undefined,
    });
    return NextResponse.json({ ok: true, emailSettings });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update company email settings.";
    return NextResponse.json({ ok: false, message }, { status: action === "TEST" ? 409 : 400 });
  }
}

export async function DELETE(request: Request) {
  const context = await requestContext(request);
  if (!context) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  if (context.forbidden) return NextResponse.json({ ok: false, message: "Company-wide payroll approval permission is required." }, { status: 403 });
  try {
    await removeCompanyEmailSettings(context.tenant.companyId, context.tenant.userId);
    return NextResponse.json({ ok: true, emailSettings: await getCompanyEmailStatus(context.tenant.companyId) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to remove company email settings.";
    return NextResponse.json({ ok: false, message }, { status: 500 });
  }
}
