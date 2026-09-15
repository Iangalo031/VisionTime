import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function DELETE(request: Request, routeContext: { params: Promise<{ employeeId: string }> }) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const scope = authorization["biometrics.manage"];
  const { employeeId } = await routeContext.params;
  if (!scope || !uuidPattern.test(employeeId)) return NextResponse.json({ ok: false, message: "Biometric deletion is unavailable." }, { status: 403 });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const employeeResult = await client.query<{ branchId: string }>(
      `SELECT branch_id::text AS "branchId" FROM employees
       WHERE company_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [tenant.companyId, employeeId],
    );
    const employee = employeeResult.rows[0];
    if (!employee || !canAccessBranch(scope, employee.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Employee not found." }, { status: 404 });
    }
    await client.query(
      `DELETE FROM face_embeddings WHERE company_id = $1 AND employee_id = $2`,
      [tenant.companyId, employeeId],
    );
    await client.query(
      `DELETE FROM face_enrollments WHERE company_id = $1 AND employee_id = $2`,
      [tenant.companyId, employeeId],
    );
    await client.query(
      `UPDATE biometric_consents SET withdrawn_at = COALESCE(withdrawn_at, now())
       WHERE company_id = $1 AND employee_id = $2 AND withdrawn_at IS NULL`,
      [tenant.companyId, employeeId],
    );
    await client.query(
      `UPDATE face_enrollment_jobs SET status = 'CANCELLED', result_message = 'Biometric data deleted.'
       WHERE company_id = $1 AND employee_id = $2 AND status IN ('PENDING','PROCESSING')`,
      [tenant.companyId, employeeId],
    );
    await client.query(
      `UPDATE employees SET recognition_enabled = false WHERE company_id = $1 AND id = $2`,
      [tenant.companyId, employeeId],
    );
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'biometric.deleted', 'employee', $3, jsonb_build_object('branchId', $4::text))`,
      [tenant.companyId, tenant.userId, employeeId, employee.branchId],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Biometric deletion failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to delete biometric data." }, { status: 500 });
  } finally { client.release(); }
}
