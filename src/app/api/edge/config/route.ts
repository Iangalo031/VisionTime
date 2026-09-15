import { NextResponse } from "next/server";
import { cameraEncryptionKeyId, decryptCameraSecret } from "@/lib/camera-crypto";
import { authenticateEdgeAgent } from "@/lib/edge-auth";
import { pool } from "@/lib/postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function secureTransport(request: Request) {
  const url = new URL(request.url);
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.protocol === "https:" || forwarded === "https";
}

export async function GET(request: Request) {
  if (!secureTransport(request)) {
    return NextResponse.json({ ok: false, message: "HTTPS is required outside localhost." }, { status: 400 });
  }
  const agent = await authenticateEdgeAgent(request);
  if (!agent) return NextResponse.json({ ok: false, message: "Invalid edge-agent token." }, { status: 401 });

  try {
    const result = await pool.query<{
      id: string;
      name: string;
      hostname: string;
      port: number;
      streamPath: string;
      previewUrl: string | null;
      usernameCiphertext: Buffer;
      passwordCiphertext: Buffer;
      encryptionKeyId: string;
      recognitionEnabled: boolean;
      attendanceEnabled: boolean;
    }>(
      `SELECT
         id::text AS id, name, hostname, port, stream_path AS "streamPath",
         preview_url AS "previewUrl", username_ciphertext AS "usernameCiphertext",
         password_ciphertext AS "passwordCiphertext", encryption_key_id AS "encryptionKeyId",
         recognition_enabled AS "recognitionEnabled", attendance_enabled AS "attendanceEnabled"
       FROM cameras
       WHERE company_id = $1 AND branch_id = $2 AND edge_agent_id = $3
         AND deleted_at IS NULL AND status <> 'DISABLED'
       ORDER BY name ASC`,
      [agent.companyId, agent.branchId, agent.id],
    );
    const keyId = cameraEncryptionKeyId();
    const cameras = result.rows.map((camera) => {
      if (camera.encryptionKeyId !== keyId) throw new Error("Camera credential key rotation is required.");
      const username = decryptCameraSecret(camera.usernameCiphertext);
      const password = decryptCameraSecret(camera.passwordCiphertext);
      const host = camera.hostname.includes(":") ? `[${camera.hostname}]` : camera.hostname;
      const rtspUrl = `rtsp://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${host}:${camera.port}${camera.streamPath}`;
      return {
        id: camera.id,
        name: camera.name,
        hostname: camera.hostname,
        port: camera.port,
        streamPath: camera.streamPath,
        previewUrl: camera.previewUrl,
        rtspUrl,
        recognitionEnabled: camera.recognitionEnabled,
        attendanceEnabled: camera.attendanceEnabled,
      };
    });
    return NextResponse.json(
      { ok: true, agent: { id: agent.id, name: agent.name }, cameras },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (error) {
    console.error("Edge config failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load encrypted camera configuration." }, { status: 500 });
  }
}
