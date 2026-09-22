import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  cameraEncryptionKeyId,
  encryptCameraSecret,
} from "@/lib/camera-crypto";
import { parseCameraPayload } from "@/lib/camera-validation";
import { pool } from "@/lib/postgres";
import {
  canAccessBranch,
  getAuthorizationMap,
  getTenantContext,
  type PermissionScope,
} from "@/lib/tenant";
import { privateResponseCache } from "@/lib/private-response-cache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function unionScopes(scopes: Array<PermissionScope | undefined>) {
  return {
    companyWide: scopes.some((scope) => scope?.companyWide),
    branchIds: [...new Set(scopes.flatMap((scope) => scope?.branchIds ?? []))],
  };
}

async function requestContext(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return null;
  return { tenant, authorization: await getAuthorizationMap(tenant) };
}

export async function GET(request: Request) {
  const context = await requestContext(request);
  if (!context) {
    return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  }
  const { tenant, authorization } = context;
  const viewScope = authorization["cameras.view"];
  if (!viewScope) {
    return NextResponse.json({ ok: false, message: "You do not have permission to view cameras." }, { status: 403 });
  }

  const cameraParameters: unknown[] = [tenant.companyId];
  let cameraScope = "";
  if (!viewScope.companyWide) {
    cameraParameters.push(viewScope.branchIds);
    cameraScope = "AND c.branch_id = ANY($2::uuid[])";
  }

  try {
    const [camerasResult, agentsResult] = await Promise.all([
      pool.query(
        `
          SELECT
            c.id::text AS id,
            c.branch_id::text AS "branchId",
            b.name AS "branchName",
            b.branch_code AS "branchCode",
            c.edge_agent_id::text AS "edgeAgentId",
            ea.name AS "edgeAgentName",
            c.name,
            c.location,
            c.device_model AS "deviceModel",
            c.protocol,
            c.hostname,
            c.port,
            c.stream_path AS "streamPath",
            c.preview_url AS "previewUrl",
            c.recognition_enabled AS "recognitionEnabled",
            c.attendance_enabled AS "attendanceEnabled",
            c.status,
            c.last_connected_at::text AS "lastConnectedAt",
            c.last_recognition_at::text AS "lastRecognitionAt",
            c.last_health_detail AS "lastHealthDetail",
            (c.username_ciphertext IS NOT NULL AND c.password_ciphertext IS NOT NULL) AS "credentialsConfigured"
          FROM cameras c
          JOIN branches b ON b.company_id = c.company_id AND b.id = c.branch_id
          LEFT JOIN edge_agents ea ON ea.company_id = c.company_id AND ea.id = c.edge_agent_id
          WHERE c.company_id = $1
            AND c.deleted_at IS NULL
            ${cameraScope}
          ORDER BY c.created_at DESC
        `,
        cameraParameters,
      ),
      pool.query(
        `
          SELECT
            ea.id::text AS id,
            ea.branch_id::text AS "branchId",
            b.name AS "branchName",
            ea.name,
            ea.software_version AS "softwareVersion",
            ea.status,
            ea.last_heartbeat_at::text AS "lastHeartbeatAt",
            ea.last_error AS "lastError"
          FROM edge_agents ea
          JOIN branches b ON b.company_id = ea.company_id AND b.id = ea.branch_id
          WHERE ea.company_id = $1
          ORDER BY ea.created_at DESC
        `,
        [tenant.companyId],
      ),
    ]);

    const formScope = unionScopes([viewScope, authorization["cameras.manage"]]);
    const branchParameters: unknown[] = [tenant.companyId];
    let branchScope = "";
    if (!formScope.companyWide) {
      branchParameters.push(formScope.branchIds);
      branchScope = "AND id = ANY($2::uuid[])";
    }
    const branchesResult = await pool.query(
      `SELECT id::text AS id, name, branch_code AS code FROM branches
       WHERE company_id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL ${branchScope}
       ORDER BY name ASC`,
      branchParameters,
    );

    return NextResponse.json(
      {
        ok: true,
        cameras: camerasResult.rows,
        agents: agentsResult.rows,
        branches: branchesResult.rows,
        capabilities: { manage: Boolean(authorization["cameras.manage"]) },
        scopes: { view: viewScope, manage: authorization["cameras.manage"] ?? null },
        generatedAt: new Date().toISOString(),
      },
      { headers: privateResponseCache(120) },
    );
  } catch (error) {
    console.error("Camera list failed:", error instanceof Error ? error.message : "Unknown database error");
    return NextResponse.json({ ok: false, message: "Unable to load cameras." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const context = await requestContext(request);
  if (!context) {
    return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  }
  let body: unknown;
  try { body = await request.json(); } catch {
    return NextResponse.json({ ok: false, message: "The camera form data is invalid." }, { status: 400 });
  }
  const parsed = parseCameraPayload(body, true);
  if (!parsed.ok) return NextResponse.json({ ok: false, message: parsed.message }, { status: 400 });

  const { tenant, authorization } = context;
  if (!canAccessBranch(authorization["cameras.manage"], parsed.data.branchId)) {
    return NextResponse.json({ ok: false, message: "You cannot manage cameras in this branch." }, { status: 403 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const branch = await client.query(
      `SELECT id FROM branches WHERE company_id = $1 AND id = $2 AND status = 'ACTIVE' AND deleted_at IS NULL`,
      [tenant.companyId, parsed.data.branchId],
    );
    if (!branch.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "The selected branch is unavailable." }, { status: 400 });
    }

    if (parsed.data.edgeAgentId) {
      const agent = await client.query(
        `SELECT id FROM edge_agents WHERE company_id = $1 AND id = $2 AND branch_id = $3 AND status <> 'DISABLED'`,
        [tenant.companyId, parsed.data.edgeAgentId, parsed.data.branchId],
      );
      if (!agent.rowCount) {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "The selected edge agent is unavailable for this branch." }, { status: 400 });
      }
    }

    const result = await client.query<{ id: string }>(
      `
        INSERT INTO cameras (
          company_id, branch_id, edge_agent_id, name, location, device_model,
          protocol, hostname, port, stream_path, preview_url,
          username_ciphertext, password_ciphertext, encryption_key_id,
          recognition_enabled, attendance_enabled, status
        )
        VALUES ($1, $2, $3, $4, NULLIF($5, ''), $6, $7, $8, $9, $10,
                NULLIF($11, ''), $12, $13, $14, $15, $16, 'CONNECTING')
        RETURNING id
      `,
      [
        tenant.companyId, parsed.data.branchId, parsed.data.edgeAgentId,
        parsed.data.name, parsed.data.location, parsed.data.deviceModel,
        parsed.data.protocol, parsed.data.hostname, parsed.data.port,
        parsed.data.streamPath, parsed.data.previewUrl,
        encryptCameraSecret(parsed.data.username), encryptCameraSecret(parsed.data.password),
        cameraEncryptionKeyId(), parsed.data.recognitionEnabled, parsed.data.attendanceEnabled,
      ],
    );
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'camera.created', 'camera', $3,
         jsonb_build_object('branchId', $4::text, 'hostname', $5::text, 'model', $6::text))`,
      [tenant.companyId, tenant.userId, result.rows[0].id, parsed.data.branchId, parsed.data.hostname, parsed.data.deviceModel],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, cameraId: result.rows[0].id }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Camera creation failed:", error instanceof Error ? error.message : "Unknown database error");
    return NextResponse.json({ ok: false, message: error instanceof Error && error.message.startsWith("CAMERA_CREDENTIALS_KEY") ? error.message : "Unable to create the camera." }, { status: 500 });
  } finally { client.release(); }
}
