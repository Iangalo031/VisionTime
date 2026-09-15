import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  cameraEncryptionKeyId,
  encryptCameraSecret,
} from "@/lib/camera-crypto";
import { parseCameraPayload } from "@/lib/camera-validation";
import { pool } from "@/lib/postgres";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function context(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return null;
  return { tenant, authorization: await getAuthorizationMap(tenant) };
}

export async function PATCH(request: Request, routeContext: { params: Promise<{ cameraId: string }> }) {
  const requestContext = await context(request);
  if (!requestContext) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const { cameraId } = await routeContext.params;
  if (!uuidPattern.test(cameraId)) return NextResponse.json({ ok: false, message: "Invalid camera identifier." }, { status: 400 });

  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ ok: false, message: "The camera form data is invalid." }, { status: 400 });
  }
  const parsed = parseCameraPayload(body, false);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const { tenant, authorization } = requestContext;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingResult = await client.query<{ branchId: string }>(
      `SELECT branch_id::text AS "branchId" FROM cameras
       WHERE company_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [tenant.companyId, cameraId],
    );
    const existing = existingResult.rows[0];
    if (!existing) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Camera not found." }, { status: 404 });
    }
    if (!canAccessBranch(authorization["cameras.manage"], existing.branchId) || !canAccessBranch(authorization["cameras.manage"], parsed.data.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "You cannot manage this camera or branch." }, { status: 403 });
    }
    if (parsed.data.edgeAgentId) {
      const agent = await client.query(
        `SELECT id FROM edge_agents WHERE company_id = $1 AND id = $2 AND branch_id = $3 AND status <> 'DISABLED'`,
        [tenant.companyId, parsed.data.edgeAgentId, parsed.data.branchId],
      );
      if (!agent.rowCount) {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "The selected edge agent is unavailable." }, { status: 400 });
      }
    }

    const credentialUpdate = parsed.data.username && parsed.data.password;
    const values: unknown[] = [
      tenant.companyId, cameraId, parsed.data.branchId, parsed.data.edgeAgentId,
      parsed.data.name, parsed.data.location, parsed.data.deviceModel,
      parsed.data.protocol, parsed.data.hostname, parsed.data.port,
      parsed.data.streamPath, parsed.data.previewUrl,
      parsed.data.recognitionEnabled, parsed.data.attendanceEnabled,
    ];
    let credentialsSql = "";
    if (credentialUpdate) {
      values.push(encryptCameraSecret(parsed.data.username), encryptCameraSecret(parsed.data.password), cameraEncryptionKeyId());
      credentialsSql = `,
        username_ciphertext = $15,
        password_ciphertext = $16,
        encryption_key_id = $17`;
    }
    await client.query(
      `UPDATE cameras SET
        branch_id = $3, edge_agent_id = $4, name = $5, location = NULLIF($6, ''),
        device_model = $7, protocol = $8, hostname = $9, port = $10,
        stream_path = $11, preview_url = NULLIF($12, ''),
        recognition_enabled = $13, attendance_enabled = $14,
        status = CASE WHEN status = 'DISABLED' THEN 'CONNECTING' ELSE status END
        ${credentialsSql}
       WHERE company_id = $1 AND id = $2`,
      values,
    );
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'camera.updated', 'camera', $3,
         jsonb_build_object('branchId', $4::text, 'credentialsChanged', $5::boolean))`,
      [tenant.companyId, tenant.userId, cameraId, parsed.data.branchId, Boolean(credentialUpdate)],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Camera update failed:", error instanceof Error ? error.message : "Unknown database error");
    return NextResponse.json({ ok: false, message: error instanceof Error && error.message.startsWith("CAMERA_CREDENTIALS_KEY") ? error.message : "Unable to update the camera." }, { status: 500 });
  } finally { client.release(); }
}

export async function DELETE(request: Request, routeContext: { params: Promise<{ cameraId: string }> }) {
  const requestContext = await context(request);
  if (!requestContext) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const { cameraId } = await routeContext.params;
  if (!uuidPattern.test(cameraId)) return NextResponse.json({ ok: false, message: "Invalid camera identifier." }, { status: 400 });
  const { tenant, authorization } = requestContext;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const cameraResult = await client.query<{ branchId: string }>(
      `SELECT branch_id::text AS "branchId" FROM cameras
       WHERE company_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [tenant.companyId, cameraId],
    );
    const camera = cameraResult.rows[0];
    if (!camera) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Camera not found." }, { status: 404 });
    }
    if (!canAccessBranch(authorization["cameras.manage"], camera.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "You cannot disable this camera." }, { status: 403 });
    }
    await client.query(
      `UPDATE cameras SET status = 'DISABLED', recognition_enabled = false,
       attendance_enabled = false, deleted_at = now() WHERE company_id = $1 AND id = $2`,
      [tenant.companyId, cameraId],
    );
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'camera.disabled', 'camera', $3, jsonb_build_object('branchId', $4::text))`,
      [tenant.companyId, tenant.userId, cameraId, camera.branchId],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Camera disable failed:", error instanceof Error ? error.message : "Unknown database error");
    return NextResponse.json({ ok: false, message: "Unable to disable the camera." }, { status: 500 });
  } finally { client.release(); }
}
