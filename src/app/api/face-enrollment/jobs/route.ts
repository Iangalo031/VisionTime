import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const noticeVersion = "visiontime-biometric-notice-2026-08";

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const scope = authorization["biometrics.manage"];
  if (!scope) return NextResponse.json({ ok: false, message: "You cannot manage biometric enrollment." }, { status: 403 });

  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid enrollment request." }, { status: 400 });
  }
  const employeeId = typeof body.employeeId === "string" ? body.employeeId : "";
  const edgeAgentId = typeof body.edgeAgentId === "string" ? body.edgeAgentId : "";
  if (!uuidPattern.test(employeeId) || !uuidPattern.test(edgeAgentId) || body.consentAcknowledged !== true) {
    return NextResponse.json({ ok: false, message: "Select an employee, online worker, and confirm the biometric notice." }, { status: 400 });
  }

  const token = `vte_${randomBytes(32).toString("base64url")}`;
  const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const employeeResult = await client.query<{ branchId: string }>(
      `SELECT branch_id::text AS "branchId" FROM employees
       WHERE company_id = $1 AND id = $2 AND deleted_at IS NULL
         AND employment_status IN ('PROBATIONARY','REGULAR') FOR UPDATE`,
      [tenant.companyId, employeeId],
    );
    const employee = employeeResult.rows[0];
    if (!employee || !canAccessBranch(scope, employee.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "The employee is unavailable for enrollment." }, { status: 404 });
    }
    const agent = await client.query(
      `SELECT id FROM edge_agents WHERE company_id = $1 AND id = $2 AND branch_id = $3
         AND status = 'ONLINE'`,
      [tenant.companyId, edgeAgentId, employee.branchId],
    );
    if (!agent.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Select the online worker assigned to this branch." }, { status: 400 });
    }

    await client.query(
      `UPDATE face_enrollment_jobs SET status = 'CANCELLED', result_message = 'Replaced by a new enrollment request.'
       WHERE company_id = $1 AND employee_id = $2 AND status IN ('PENDING','PROCESSING')`,
      [tenant.companyId, employeeId],
    );
    await client.query(
      `INSERT INTO biometric_consents (
         company_id, employee_id, notice_version, legal_basis,
         acknowledged_at, recorded_by_user_id
       ) VALUES ($1, $2, $3, 'EMPLOYEE_ACKNOWLEDGEMENT', now(), $4)`,
      [tenant.companyId, employeeId, noticeVersion, tenant.userId],
    );
    const job = await client.query<{ id: string; expiresAt: string }>(
      `INSERT INTO face_enrollment_jobs (
         company_id, branch_id, employee_id, edge_agent_id, token_hash,
         notice_version, expires_at, created_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, now() + interval '10 minutes', $7)
       RETURNING id::text AS id, expires_at::text AS "expiresAt"`,
      [tenant.companyId, employee.branchId, employeeId, edgeAgentId, tokenHash, noticeVersion, tenant.userId],
    );
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'biometric.enrollment_started', 'employee', $3,
         jsonb_build_object('branchId', $4::text, 'jobId', $5::text, 'noticeVersion', $6::text))`,
      [tenant.companyId, tenant.userId, employeeId, employee.branchId, job.rows[0].id, noticeVersion],
    );
    await client.query("COMMIT");
    return NextResponse.json({
      ok: true,
      jobId: job.rows[0].id,
      enrollmentToken: token,
      expiresAt: job.rows[0].expiresAt,
      localEnrollmentUrl: "http://127.0.0.1:8787/enroll",
    }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Enrollment job failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to start biometric enrollment." }, { status: 500 });
  } finally { client.release(); }
}
