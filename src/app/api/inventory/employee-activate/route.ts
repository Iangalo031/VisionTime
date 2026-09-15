import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders, requestSecurityContext, securityHash } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Sign in or create a password before activating employee access." }, { status: 401 });
  let body: { token?: unknown };
  try { body = await request.json() as typeof body; }
  catch { return NextResponse.json({ ok: false, message: "Invalid activation request." }, { status: 400 }); }
  if (typeof body.token !== "string" || body.token.length < 32 || body.token.length > 200) {
    return NextResponse.json({ ok: false, message: "The activation link is invalid." }, { status: 400 });
  }

  try {
    const tokenHash = securityHash("inventory-employee-invite", body.token);
    // This is the only pre-tenant lookup: the one-time 256-bit token resolves the company boundary.
    const inviteLookup = await pool.query<{ id: string; companyId: string }>(
      `SELECT id::text AS id, company_id::text AS "companyId"
       FROM inventory_employee_invites
       WHERE token_hash = $1 AND accepted_at IS NULL AND expires_at > now() LIMIT 1`,
      [tokenHash],
    );
    const inviteKey = inviteLookup.rows[0];
    if (!inviteKey) return NextResponse.json({ ok: false, message: "This activation link is invalid, expired, or already used." }, { status: 410 });
    const rate = await consumeRateLimit({ request, companyId: inviteKey.companyId, subject: session.user.id, policy: "inventory-employee-activate", limit: 8, windowSeconds: 300 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many activation attempts. Please wait before trying again." }, { status: 429, headers: rateLimitHeaders(rate) });

    const trace = requestSecurityContext(request);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const invite = await client.query<{
        id: string; companyId: string; employeeId: string; email: string; branchId: string;
        employeeName: string; employeeNumber: string;
      }>(
        `SELECT ie.id::text AS id, ie.company_id::text AS "companyId", ie.employee_id::text AS "employeeId",
                ie.email, e.branch_id::text AS "branchId", e.employee_number AS "employeeNumber",
                concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName"
         FROM inventory_employee_invites ie
         JOIN employees e ON e.company_id = ie.company_id AND e.id = ie.employee_id
         WHERE ie.company_id = $1 AND ie.id = $2 AND ie.token_hash = $3
           AND ie.accepted_at IS NULL AND ie.expires_at > now()
           AND e.deleted_at IS NULL AND e.employment_status IN ('PROBATIONARY','REGULAR')
         FOR UPDATE OF ie`,
        [inviteKey.companyId, inviteKey.id, tokenHash],
      );
      const row = invite.rows[0];
      if (!row) throw new Error("INVITE_INVALID");
      if (session.user.email.toLowerCase() !== row.email.toLowerCase()) throw new Error("EMAIL_MISMATCH");
      const existing = await client.query(
        `SELECT id FROM users
         WHERE (company_id = $1 AND employee_id = $2)
            OR (lower(email) = lower($3) AND deleted_at IS NULL)
         LIMIT 1`,
        [row.companyId, row.employeeId, row.email],
      );
      if (existing.rowCount) throw new Error("ACCOUNT_LINKED");
      const user = await client.query<{ id: string }>(
        `INSERT INTO users (
           company_id, employee_id, email, full_name, email_verified_at, status, auth_provider, auth_subject
         ) VALUES ($1,$2,$3,$4,$5,'ACTIVE','better-auth',$6)
         RETURNING id::text AS id`,
        [row.companyId, row.employeeId, row.email.toLowerCase(), row.employeeName,
          session.user.emailVerified ? new Date() : null, session.user.id],
      );
      const role = await client.query<{ id: string }>(
        `SELECT id::text AS id FROM roles
         WHERE company_id = $1 AND name = 'Inventory Scanner' LIMIT 1`,
        [row.companyId],
      );
      if (!role.rows[0]) throw new Error("ROLE_MISSING");
      await client.query(
        `INSERT INTO user_roles (company_id, user_id, role_id, branch_id)
         VALUES ($1,$2,$3,$4)`,
        [row.companyId, user.rows[0].id, role.rows[0].id, row.branchId],
      );
      await client.query(
        `UPDATE inventory_employee_invites SET accepted_at = now()
         WHERE company_id = $1 AND id = $2`,
        [row.companyId, row.id],
      );
      await client.query(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
         VALUES ($1,$2,'inventory.employee_access_activated','employee',$3,$4,$5,
                 jsonb_build_object('branchId',$6::text,'employeeNumber',$7::text))`,
        [row.companyId, user.rows[0].id, row.employeeId, trace.requestId, trace.ipHash, row.branchId, row.employeeNumber],
      );
      await client.query("COMMIT");
      return NextResponse.json({ ok: true, employeeName: row.employeeName, branchId: row.branchId }, { headers: rateLimitHeaders(rate) });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "INVITE_INVALID") return NextResponse.json({ ok: false, message: "This activation link is invalid, expired, or already used." }, { status: 410 });
    if (message === "EMAIL_MISMATCH") return NextResponse.json({ ok: false, message: "Sign in using the same email address saved in the employee record." }, { status: 403 });
    if (message === "ACCOUNT_LINKED") return NextResponse.json({ ok: false, message: "This email or employee is already linked to a VisionTime account." }, { status: 409 });
    if (message === "ROLE_MISSING") return NextResponse.json({ ok: false, message: "Employee scanner role is unavailable. Run the scanner SQL migration." }, { status: 500 });
    console.error("Employee scanner activation failed:", message || "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to activate employee scanner access." }, { status: 500 });
  }
}
