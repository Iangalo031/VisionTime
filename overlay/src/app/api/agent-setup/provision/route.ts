import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { provisionAgentTunnel } from "@/lib/agent-cloudflare";
import { generateAgentToken, hashAgentToken } from "@/lib/edge-auth";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders } from "@/lib/security";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Agent v3 never sends its USB/CCTV credentials to the website. These fields
// only exist because the legacy cameras table still requires a byte value.
// Do not make zero-config workstation provisioning depend on a cloud
// credential-encryption key when there is no secret to encrypt.
const agentManagedCredentialPlaceholder = Buffer.from("visiontime-agent-local-only", "utf8");
const agentManagedCredentialKeyId = "agent-local-only";

function text(value: unknown, maximum: number) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Sign in is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });

  const rate = await consumeRateLimit({
    request, companyId: tenant.companyId, subject: tenant.userId,
    policy: "agent-v3-provision", limit: 10, windowSeconds: 3_600,
  });
  if (!rate.allowed) return NextResponse.json(
    { ok: false, message: "Too many workstation setup requests. Please try again later." },
    { status: 429, headers: rateLimitHeaders(rate) },
  );

  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "The workstation setup request is invalid." }, { status: 400 });
  }
  const branchId = text(body.branchId, 36);
  const installationId = text(body.installationId, 36);
  const deviceName = text(body.deviceName, 120) || "VisionTime Branch Workstation";
  const softwareVersion = text(body.softwareVersion, 40) || "3.0.0";
  if (!uuidPattern.test(branchId) || !uuidPattern.test(installationId)) {
    return NextResponse.json({ ok: false, message: "The workstation identity is invalid." }, { status: 400 });
  }

  const authorization = await getAuthorizationMap(tenant);
  if (!canAccessBranch(authorization["cameras.manage"], branchId)) {
    return NextResponse.json({ ok: false, message: "Your account cannot install this branch." }, { status: 403 });
  }

  const token = generateAgentToken();
  const client = await pool.connect();
  let agentId = "";
  let stationCameraId = "";
  let branchName = "";
  let existingTunnelId: string | null = null;
  let existingTunnelUrl: string | null = null;
  let retiredAgentIds: string[] = [];
  try {
    await client.query("BEGIN");
    const branch = await client.query<{ name: string }>(
      `SELECT name FROM branches
        WHERE company_id = $1 AND id = $2 AND status = 'ACTIVE' AND deleted_at IS NULL`,
      [tenant.companyId, branchId],
    );
    if (!branch.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "The selected branch is unavailable." }, { status: 400 });
    }
    branchName = branch.rows[0].name;

    const existing = await client.query<{
      id: string;
      stationCameraId: string | null;
      tunnelId: string | null;
      tunnelPublicUrl: string | null;
    }>(
      `SELECT id::text AS id,
              attendance_station_camera_id::text AS "stationCameraId",
              tunnel_id AS "tunnelId", tunnel_public_url AS "tunnelPublicUrl"
         FROM edge_agents
        WHERE company_id = $1 AND installation_id = $2::uuid
        LIMIT 1
        FOR UPDATE`,
      [tenant.companyId, installationId],
    );
    const found = existing.rows[0];
    if (found) {
      agentId = found.id;
      stationCameraId = found.stationCameraId ?? "";
      existingTunnelId = found.tunnelId;
      existingTunnelUrl = found.tunnelPublicUrl;
      await client.query(
        `UPDATE edge_agents
            SET branch_id = $3, name = $4, agent_key_hash = $5, status = 'OFFLINE',
                software_version = $6, provisioned_at = now(), last_provisioned_by_user_id = $7,
                last_error = NULL
          WHERE company_id = $1 AND id = $2`,
        [tenant.companyId, agentId, branchId, deviceName, hashAgentToken(token), softwareVersion, tenant.userId],
      );
    } else {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO edge_agents (
           company_id, branch_id, name, installation_id, agent_key_hash, status,
           software_version, provisioned_at, last_provisioned_by_user_id
         ) VALUES ($1, $2, $3, $4::uuid, $5, 'OFFLINE', $6, now(), $7)
         RETURNING id::text AS id`,
        [tenant.companyId, branchId, deviceName, installationId, hashAgentToken(token), softwareVersion, tenant.userId],
      );
      agentId = inserted.rows[0].id;
    }

    if (!stationCameraId) {
      const existingStation = await client.query<{ id: string }>(
        `SELECT id::text AS id FROM cameras
          WHERE company_id = $1 AND edge_agent_id = $2
            AND camera_role = 'ATTENDANCE_STATION' AND deleted_at IS NULL
          LIMIT 1 FOR UPDATE`,
        [tenant.companyId, agentId],
      );
      stationCameraId = existingStation.rows[0]?.id ?? "";
    }
    if (stationCameraId) {
      await client.query(
        `UPDATE cameras
            SET branch_id = $3, edge_agent_id = $2, name = 'USB Attendance Station',
                location = 'VisionTime Agent', device_model = 'VisionTime Agent v3',
                protocol = 'RTSP', hostname = '127.0.0.1', port = 8554,
                stream_path = '/usb-attendance', preview_url = NULL,
                recognition_enabled = true, attendance_enabled = true,
                attendance_mode = 'BOTH', recognition_threshold = 0.5,
                recognition_cooldown_seconds = 90, status = 'OFFLINE',
                camera_role = 'ATTENDANCE_STATION', deleted_at = NULL
          WHERE company_id = $1 AND id = $4`,
        [tenant.companyId, agentId, branchId, stationCameraId],
      );
    } else {
      const insertedStation = await client.query<{ id: string }>(
        `INSERT INTO cameras (
           company_id, branch_id, edge_agent_id, name, location, device_model,
           protocol, hostname, port, stream_path, preview_url,
           username_ciphertext, password_ciphertext, encryption_key_id,
           recognition_enabled, attendance_enabled, attendance_mode,
           recognition_threshold, recognition_cooldown_seconds, status, camera_role
         ) VALUES (
           $1, $2, $3, 'USB Attendance Station', 'VisionTime Agent', 'VisionTime Agent v3',
           'RTSP', '127.0.0.1', 8554, '/usb-attendance', NULL,
           $4, $5, $6, true, true, 'BOTH', 0.5, 90, 'OFFLINE', 'ATTENDANCE_STATION'
         ) RETURNING id::text AS id`,
        [
          tenant.companyId, branchId, agentId,
          agentManagedCredentialPlaceholder,
          agentManagedCredentialPlaceholder,
          agentManagedCredentialKeyId,
        ],
      );
      stationCameraId = insertedStation.rows[0].id;
    }
    // Also repair an early v3/beta installation that had the hidden station
    // row but not yet the direct agent link.
    await client.query(
      `UPDATE edge_agents SET attendance_station_camera_id = $3 WHERE company_id = $1 AND id = $2`,
      [tenant.companyId, agentId, stationCameraId],
    );

    // A branch is operated by one VisionTime workstation in v3. Reinstalling
    // or testing an Agent must not leave additional live tokens, stale health
    // cards, or old CCTV rows behind. Keep history intact, but retire prior
    // records and deactivate their cameras before the new token is returned.
    const retired = await client.query<{ id: string }>(
      `UPDATE edge_agents
          SET status = 'DISABLED', service_health = '{}'::jsonb,
              last_error = 'Replaced by the current branch workstation.'
        WHERE company_id = $1 AND branch_id = $2 AND id <> $3 AND status <> 'DISABLED'
        RETURNING id::text AS id`,
      [tenant.companyId, branchId, agentId],
    );
    retiredAgentIds = retired.rows.map((row) => row.id);
    if (retiredAgentIds.length) {
      await client.query(
        `UPDATE cameras
            SET status = 'DISABLED', deleted_at = now(),
                recognition_enabled = false, attendance_enabled = false,
                last_health_detail = 'Replaced with the current branch workstation.'
          WHERE company_id = $1 AND edge_agent_id = ANY($2::uuid[]) AND deleted_at IS NULL`,
        [tenant.companyId, retiredAgentIds],
      );
    }

    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'edge_agent.provisioned', 'edge_agent', $3,
         jsonb_build_object('branchId', $4::text, 'installationId', $5::text, 'version', $6::text,
                            'retiredAgentCount', $7::int))`,
      [tenant.companyId, tenant.userId, agentId, branchId, installationId, softwareVersion, retiredAgentIds.length],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Agent v3 provisioning failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to provision the branch workstation." }, { status: 500 });
  } finally {
    client.release();
  }

  let tunnel: Awaited<ReturnType<typeof provisionAgentTunnel>> = null;
  try {
    tunnel = await provisionAgentTunnel(agentId, existingTunnelId);
    if (tunnel) {
      await pool.query(
        `UPDATE edge_agents SET tunnel_id = $3, tunnel_public_url = $4 WHERE company_id = $1 AND id = $2`,
        [tenant.companyId, agentId, tunnel.id, tunnel.publicBaseUrl],
      );
    }
  } catch (error) {
    console.error("Agent tunnel provisioning failed:", error instanceof Error ? error.message : "Unknown error");
  }

  return NextResponse.json({
    ok: true,
    agent: { id: agentId, branchId, branchName, name: deviceName },
    attendanceStation: { cameraId: stationCameraId, input: "USB webcam" },
    token,
    // No public-LAN URL is ever returned as a preview fallback.
    tunnel: tunnel ? {
      provider: tunnel.provider,
      publicBaseUrl: tunnel.publicBaseUrl,
      token: tunnel.token,
    } : (existingTunnelUrl ? { provider: "cloudflare", publicBaseUrl: existingTunnelUrl, token: "" } : null),
  }, { headers: { "Cache-Control": "no-store, private", ...rateLimitHeaders(rate) } });
}
