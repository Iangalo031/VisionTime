import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { authenticateEdgeAgent } from "@/lib/edge-auth";
import { pool } from "@/lib/postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function vectorLiteral(value: unknown) {
  if (!Array.isArray(value) || value.length !== 512) return null;
  const numbers = value.map(Number);
  if (numbers.some((number) => !Number.isFinite(number) || Math.abs(number) > 1.00001)) return null;
  return `[${numbers.map((number) => number.toFixed(9)).join(",")}]`;
}

export async function POST(request: Request) {
  const agent = await authenticateEdgeAgent(request);
  if (!agent) return NextResponse.json({ ok: false, message: "Invalid edge-agent token." }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid enrollment result." }, { status: 400 });
  }
  const enrollmentToken = typeof body.enrollmentToken === "string" ? body.enrollmentToken : "";
  const embedding = vectorLiteral(body.embedding);
  const sampleCount = Number(body.sampleCount);
  const qualityScore = Number(body.qualityScore);
  const modelName = typeof body.modelName === "string" ? body.modelName.slice(0, 80) : "";
  const modelVersion = typeof body.modelVersion === "string" ? body.modelVersion.slice(0, 80) : "";
  const sampleQuality = typeof body.sampleQuality === "object" && body.sampleQuality !== null ? body.sampleQuality : {};
  if (!/^vte_[A-Za-z0-9_-]{40,60}$/.test(enrollmentToken) || !embedding ||
      !Number.isInteger(sampleCount) || sampleCount < 3 || sampleCount > 10 ||
      !Number.isFinite(qualityScore) || qualityScore < 0 || qualityScore > 1 ||
      modelName !== "opencv-sface" || !modelVersion) {
    return NextResponse.json({ ok: false, message: "Enrollment samples did not pass server validation." }, { status: 400 });
  }
  const tokenHash = createHash("sha256").update(enrollmentToken, "utf8").digest("hex");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const jobResult = await client.query<{
      id: string; employeeId: string; branchId: string; createdByUserId: string;
      duplicateThreshold: number;
    }>(
      `SELECT fej.id::text AS id, fej.employee_id::text AS "employeeId",
              fej.branch_id::text AS "branchId", fej.created_by_user_id::text AS "createdByUserId",
              COALESCE((c.recognition_settings->>'duplicateEnrollmentThreshold')::numeric, 0.72)::float8 AS "duplicateThreshold"
       FROM face_enrollment_jobs fej
       JOIN companies c ON c.id = fej.company_id
       WHERE fej.company_id = $1 AND fej.branch_id = $2 AND fej.edge_agent_id = $3
         AND fej.token_hash = $4 AND fej.status IN ('PENDING','PROCESSING')
         AND fej.expires_at > now()
       FOR UPDATE OF fej`,
      [agent.companyId, agent.branchId, agent.id, tokenHash],
    );
    const job = jobResult.rows[0];
    if (!job) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Enrollment request expired or was already used." }, { status: 409 });
    }
    await client.query(`UPDATE face_enrollment_jobs SET status = 'PROCESSING' WHERE id = $1`, [job.id]);

    const duplicate = await client.query<{ employeeId: string; similarity: number }>(
      `SELECT employee_id::text AS "employeeId",
              (1 - (embedding <=> $3::vector))::float8 AS similarity
       FROM face_embeddings
       WHERE company_id = $1 AND employee_id <> $2 AND status = 'ACTIVE' AND deleted_at IS NULL
         AND model_name = 'opencv-sface'
       ORDER BY embedding <=> $3::vector
       LIMIT 1`,
      [agent.companyId, job.employeeId, embedding],
    );
    const closest = duplicate.rows[0];
    if (closest && Number(closest.similarity) >= Number(job.duplicateThreshold)) {
      await client.query(
        `UPDATE face_enrollment_jobs SET status = 'FAILED', completed_at = now(),
           result_message = 'Possible duplicate biometric profile detected.' WHERE id = $1`,
        [job.id],
      );
      await client.query("COMMIT");
      return NextResponse.json({ ok: false, message: "Possible duplicate face enrollment. Review the selected employee." }, { status: 409 });
    }

    await client.query(
      `DELETE FROM face_embeddings WHERE company_id = $1 AND employee_id = $2`,
      [agent.companyId, job.employeeId],
    );
    await client.query(
      `DELETE FROM face_enrollments WHERE company_id = $1 AND employee_id = $2`,
      [agent.companyId, job.employeeId],
    );
    const enrollment = await client.query<{ id: string }>(
      `INSERT INTO face_enrollments (
         company_id, employee_id, status, model_name, model_version, sample_count
       ) VALUES ($1, $2, 'ACTIVE', $3, $4, $5) RETURNING id`,
      [agent.companyId, job.employeeId, modelName, modelVersion, sampleCount],
    );
    await client.query(
      `INSERT INTO face_embeddings (
         company_id, employee_id, enrollment_id, model_name, model_version,
         embedding, quality_score, native_dimension, sample_quality, status
       ) VALUES ($1, $2, $3, $4, $5, $6::vector, $7, 128, $8::jsonb, 'ACTIVE')`,
      [agent.companyId, job.employeeId, enrollment.rows[0].id, modelName, modelVersion,
       embedding, qualityScore, JSON.stringify(sampleQuality)],
    );
    await client.query(
      `UPDATE employees SET recognition_enabled = true WHERE company_id = $1 AND id = $2`,
      [agent.companyId, job.employeeId],
    );
    await client.query(
      `UPDATE face_enrollment_jobs SET status = 'COMPLETED', completed_at = now(),
         result_message = 'Enrollment completed successfully.' WHERE id = $1`,
      [job.id],
    );
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'biometric.enrollment_completed', 'face_enrollment', $3,
         jsonb_build_object('employeeId', $4::text, 'branchId', $5::text,
           'model', $6::text, 'modelVersion', $7::text, 'sampleCount', $8::int,
           'qualityScore', $9::numeric))`,
      [agent.companyId, job.createdByUserId, enrollment.rows[0].id, job.employeeId,
       job.branchId, modelName, modelVersion, sampleCount, qualityScore],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, employeeId: job.employeeId, sampleCount, qualityScore });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Enrollment completion failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to store the biometric enrollment." }, { status: 500 });
  } finally { client.release(); }
}
