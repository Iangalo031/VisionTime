import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { privateResponseCache } from "@/lib/private-response-cache";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const viewScope = authorization["employees.view"];
  if (!viewScope) return NextResponse.json({ ok: false, message: "You cannot view employee enrollment." }, { status: 403 });

  const parameters: unknown[] = [tenant.companyId];
  let scopeCondition = "";
  if (!viewScope.companyWide) {
    parameters.push(viewScope.branchIds);
    scopeCondition = "AND e.branch_id = ANY($2::uuid[])";
  }

  try {
    const [employees, agents] = await Promise.all([
      pool.query(
        `SELECT
           e.id::text AS id,
           e.branch_id::text AS "branchId",
           b.name AS "branchName",
           e.employee_number AS "employeeNumber",
           concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS name,
           e.position,
           e.employment_status AS "employmentStatus",
           e.recognition_enabled AS "recognitionEnabled",
           enrollment.id::text AS "enrollmentId",
           enrollment.status AS "enrollmentStatus",
           enrollment.sample_count AS "sampleCount",
           enrollment.model_name AS "modelName",
           enrollment.model_version AS "modelVersion",
           enrollment.enrolled_at::text AS "enrolledAt",
           embedding.quality_score::float8 AS "qualityScore",
           job.status AS "jobStatus",
           job.result_message AS "jobMessage"
         FROM employees e
         JOIN branches b ON b.company_id = e.company_id AND b.id = e.branch_id
         LEFT JOIN LATERAL (
           SELECT fe.* FROM face_enrollments fe
           WHERE fe.company_id = e.company_id AND fe.employee_id = e.id
             AND fe.status <> 'DELETED' AND fe.deleted_at IS NULL
           ORDER BY fe.enrolled_at DESC LIMIT 1
         ) enrollment ON true
         LEFT JOIN LATERAL (
           SELECT quality_score FROM face_embeddings femb
           WHERE femb.company_id = e.company_id AND femb.employee_id = e.id
             AND femb.status = 'ACTIVE' AND femb.deleted_at IS NULL
           ORDER BY femb.created_at DESC LIMIT 1
         ) embedding ON true
         LEFT JOIN LATERAL (
           SELECT fej.status, fej.result_message FROM face_enrollment_jobs fej
           WHERE fej.company_id = e.company_id AND fej.employee_id = e.id
           ORDER BY fej.created_at DESC LIMIT 1
         ) job ON true
         WHERE e.company_id = $1 AND e.deleted_at IS NULL
           AND e.employment_status IN ('PROBATIONARY','REGULAR')
           ${scopeCondition}
         ORDER BY b.name, e.last_name, e.first_name`,
        parameters,
      ),
      pool.query(
        `SELECT ea.id::text AS id, ea.branch_id::text AS "branchId",
                ea.name, ea.status, ea.software_version AS "softwareVersion"
         FROM edge_agents ea
         WHERE ea.company_id = $1 AND ea.status <> 'DISABLED'
         ORDER BY (ea.status = 'ONLINE') DESC, ea.created_at DESC`,
        [tenant.companyId],
      ),
    ]);
    return NextResponse.json(
      {
        ok: true,
        employees: employees.rows,
        agents: agents.rows,
        capabilities: { manage: Boolean(authorization["biometrics.manage"]) },
        manageScope: authorization["biometrics.manage"] ?? null,
        localServiceUrl: "http://127.0.0.1:8787",
        generatedAt: new Date().toISOString(),
      },
      { headers: privateResponseCache(60) },
    );
  } catch (error) {
    console.error("Face enrollment list failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load face enrollment." }, { status: 500 });
  }
}
