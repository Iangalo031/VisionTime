import { NextResponse } from "next/server";
import { cameraEncryptionKeyId, decryptCameraSecret } from "@/lib/camera-crypto";
import { authenticateEdgeAgent } from "@/lib/edge-auth";
import { pool } from "@/lib/postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const agent = await authenticateEdgeAgent(request);
  if (!agent) return NextResponse.json({ ok: false, message: "Invalid edge-agent token." }, { status: 401 });
  try {
    const [companyResult, camerasResult, embeddingsResult] = await Promise.all([
      pool.query(
        `SELECT timezone, recognition_settings AS settings FROM companies
         WHERE id = $1 AND deleted_at IS NULL`,
        [agent.companyId],
      ),
      pool.query<{
        id: string; name: string; hostname: string; port: number; streamPath: string;
        previewUrl: string | null;
        usernameCiphertext: Buffer; passwordCiphertext: Buffer; encryptionKeyId: string;
        attendanceMode: string; recognitionThreshold: number; cooldownSeconds: number;
      }>(
        `SELECT id::text AS id, name, hostname, port, stream_path AS "streamPath",
                preview_url AS "previewUrl",
                username_ciphertext AS "usernameCiphertext", password_ciphertext AS "passwordCiphertext",
                encryption_key_id AS "encryptionKeyId", attendance_mode AS "attendanceMode",
                recognition_threshold::float8 AS "recognitionThreshold",
                recognition_cooldown_seconds AS "cooldownSeconds"
         FROM cameras
         WHERE company_id = $1 AND branch_id = $2 AND edge_agent_id = $3
           AND recognition_enabled AND status <> 'DISABLED' AND deleted_at IS NULL
         ORDER BY name`,
        [agent.companyId, agent.branchId, agent.id],
      ),
      pool.query(
        `SELECT e.id::text AS "employeeId", e.employee_number AS "employeeNumber",
                concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS name,
                fe.embedding::text AS embedding,
                fe.quality_score::float8 AS "qualityScore",
                fe.model_name AS "modelName", fe.model_version AS "modelVersion"
         FROM employees e
         JOIN face_embeddings fe ON fe.company_id = e.company_id AND fe.employee_id = e.id
           AND fe.status = 'ACTIVE' AND fe.deleted_at IS NULL
         JOIN face_enrollments fen ON fen.company_id = fe.company_id AND fen.id = fe.enrollment_id
           AND fen.status = 'ACTIVE' AND fen.deleted_at IS NULL
         WHERE e.company_id = $1 AND e.branch_id = $2 AND e.recognition_enabled
           AND e.deleted_at IS NULL AND e.employment_status IN ('PROBATIONARY','REGULAR')
         ORDER BY e.employee_number`,
        [agent.companyId, agent.branchId],
      ),
    ]);
    const keyId = cameraEncryptionKeyId();
    const cameras = camerasResult.rows.map((camera) => {
      if (camera.encryptionKeyId !== keyId || !camera.usernameCiphertext || !camera.passwordCiphertext) {
        throw new Error("Camera credentials require reconfiguration.");
      }
      const username = decryptCameraSecret(camera.usernameCiphertext);
      const password = decryptCameraSecret(camera.passwordCiphertext);
      const host = camera.hostname.includes(":") ? `[${camera.hostname}]` : camera.hostname;
      return {
        id: camera.id,
        name: camera.name,
        rtspUrl: `rtsp://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${host}:${camera.port}${camera.streamPath}`,
        previewUrl: camera.previewUrl,
        attendanceMode: camera.attendanceMode,
        recognitionThreshold: Number(camera.recognitionThreshold),
        cooldownSeconds: camera.cooldownSeconds,
      };
    });
    return NextResponse.json({
      ok: true,
      agent: { id: agent.id, branchId: agent.branchId },
      timezone: companyResult.rows[0]?.timezone ?? "Asia/Manila",
      settings: companyResult.rows[0]?.settings ?? {},
      cameras,
      employees: embeddingsResult.rows,
    }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Recognition config failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load recognition configuration." }, { status: 500 });
  }
}
