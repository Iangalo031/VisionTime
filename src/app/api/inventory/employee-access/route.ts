import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { inventoryUuidPattern } from "@/lib/inventory";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders, requestSecurityContext, securityHash } from "@/lib/security";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function context(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return { error: NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 }) };
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return { error: NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 }) };
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["inventory.manage"]?.companyWide) {
    return { error: NextResponse.json({ ok: false, message: "Company-wide inventory management permission is required." }, { status: 403 }) };
  }
  return { tenant };
}

export async function GET(request: Request) {
  const state = await context(request);
  if ("error" in state) return state.error;
  const { tenant } = state;
  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, policy: "inventory-employee-access-read", limit: 120, windowSeconds: 60 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many employee access requests." }, { status: 429, headers: rateLimitHeaders(rate) });
    const result = await pool.query(
      `SELECT e.id::text AS id, e.employee_number AS "employeeNumber",
              concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS name,
              e.email, e.branch_id::text AS "branchId", b.name AS "branchName",
              u.id::text AS "userId", u.status AS "accessStatus",
              invite.expires_at::text AS "inviteExpiresAt"
       FROM employees e
       JOIN branches b ON b.company_id = e.company_id AND b.id = e.branch_id
       LEFT JOIN users u ON u.company_id = e.company_id AND u.employee_id = e.id AND u.deleted_at IS NULL
       LEFT JOIN LATERAL (
         SELECT expires_at FROM inventory_employee_invites ie
         WHERE ie.company_id = e.company_id AND ie.employee_id = e.id
           AND ie.accepted_at IS NULL AND ie.expires_at > now()
         ORDER BY ie.created_at DESC LIMIT 1
       ) invite ON true
       WHERE e.company_id = $1 AND e.deleted_at IS NULL
         AND e.employment_status IN ('PROBATIONARY','REGULAR')
       ORDER BY b.name, e.last_name, e.first_name`,
      [tenant.companyId],
    );
    return NextResponse.json({ ok: true, employees: result.rows }, { headers: { ...rateLimitHeaders(rate), "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Employee scanner access list failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load employee scanner access." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const state = await context(request);
  if ("error" in state) return state.error;
  const { tenant } = state;
  let body: { action?: unknown; employeeId?: unknown };
  try { body = await request.json() as typeof body; }
  catch { return NextResponse.json({ ok: false, message: "Invalid employee access request." }, { status: 400 }); }
  const action = typeof body.action === "string" ? body.action.toUpperCase() : "";
  if (typeof body.employeeId !== "string" || !inventoryUuidPattern.test(body.employeeId)) {
    return NextResponse.json({ ok: false, message: "Employee is invalid." }, { status: 400 });
  }

  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "inventory-employee-access-write", limit: 30, windowSeconds: 300 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many employee access changes." }, { status: 429, headers: rateLimitHeaders(rate) });
    const trace = requestSecurityContext(request);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const employee = await client.query<{ id: string; email: string | null; name: string; branchId: string; userId: string | null; accessStatus: string | null }>(
        `SELECT e.id::text AS id, e.email,
                concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS name,
                e.branch_id::text AS "branchId", u.id::text AS "userId", u.status AS "accessStatus"
         FROM employees e
         LEFT JOIN users u ON u.company_id = e.company_id AND u.employee_id = e.id AND u.deleted_at IS NULL
         WHERE e.company_id = $1 AND e.id = $2 AND e.deleted_at IS NULL
           AND e.employment_status IN ('PROBATIONARY','REGULAR') FOR UPDATE OF e`,
        [tenant.companyId, body.employeeId],
      );
      const row = employee.rows[0];
      if (!row) throw new Error("EMPLOYEE_NOT_FOUND");
      let response: Record<string, unknown> = { ok: true };
      let auditAction = "inventory.employee_access_changed";

      if (action === "CREATE_INVITE") {
        if (row.userId) throw new Error("ACCESS_EXISTS");
        if (!row.email) throw new Error("EMAIL_REQUIRED");
        const token = randomBytes(32).toString("base64url");
        const tokenHash = securityHash("inventory-employee-invite", token);
        await client.query(
          `UPDATE inventory_employee_invites SET expires_at = now()
           WHERE company_id = $1 AND employee_id = $2 AND accepted_at IS NULL AND expires_at > now()`,
          [tenant.companyId, row.id],
        );
        await client.query(
          `INSERT INTO inventory_employee_invites
             (company_id, employee_id, email, token_hash, expires_at, created_by_user_id)
           VALUES ($1,$2,$3,$4,now() + interval '24 hours',$5)`,
          [tenant.companyId, row.id, row.email.toLowerCase(), tokenHash, tenant.userId],
        );
        const base = process.env.BETTER_AUTH_URL ?? new URL(request.url).origin;
        const activationUrl = new URL("/employee-activate", base);
        activationUrl.searchParams.set("token", token);
        response = { ok: true, activationUrl: activationUrl.toString(), expiresInHours: 24 };
        auditAction = "inventory.employee_invited";
      } else if (action === "ENABLE_ACCESS" || action === "DISABLE_ACCESS") {
        if (!row.userId) throw new Error("ACCESS_MISSING");
        const status = action === "ENABLE_ACCESS" ? "ACTIVE" : "DISABLED";
        await client.query(`UPDATE users SET status = $3, updated_at = now() WHERE company_id = $1 AND id = $2`, [tenant.companyId, row.userId, status]);
        response = { ok: true, status };
        auditAction = action === "ENABLE_ACCESS" ? "inventory.employee_access_enabled" : "inventory.employee_access_disabled";
      } else {
        throw new Error("ACTION_INVALID");
      }

      await client.query(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
         VALUES ($1,$2,$3,'employee',$4,$5,$6,jsonb_build_object('branchId',$7::text,'employeeName',$8::text))`,
        [tenant.companyId, tenant.userId, auditAction, row.id, trace.requestId, trace.ipHash, row.branchId, row.name],
      );
      await client.query("COMMIT");
      return NextResponse.json(response, { headers: rateLimitHeaders(rate) });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const known: Record<string, [string, number]> = {
      EMPLOYEE_NOT_FOUND: ["Employee was not found or is not active.", 404],
      ACCESS_EXISTS: ["This employee already has scanner access.", 409],
      EMAIL_REQUIRED: ["Add an email address to the employee record before creating access.", 400],
      ACCESS_MISSING: ["This employee has no scanner account yet.", 404],
      ACTION_INVALID: ["Employee access action is invalid.", 400],
    };
    if (known[message]) return NextResponse.json({ ok: false, message: known[message][0] }, { status: known[message][1] });
    console.error("Employee scanner access change failed:", message || "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to change employee scanner access." }, { status: 500 });
  }
}
