import { NextResponse } from "next/server";
import { authenticateEdgeAgent } from "@/lib/edge-auth";
import { pool } from "@/lib/postgres";
import { consumeEdgeAgentRateLimit, rateLimitHeaders } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hostPattern = /^[A-Za-z0-9.-]+$/;
const streamKeyPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const statuses = new Set(["ONLINE", "OFFLINE", "CONNECTING", "ERROR"]);
const quickTunnelHostPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com$/i;

// CCTV credentials remain only in the Agent's encrypted Windows vault. The
// cloud row is monitoring metadata, so use a non-secret legacy-table marker
// instead of requiring CAMERA_CREDENTIALS_KEY just to insert that metadata.
const agentManagedCredentialPlaceholder = Buffer.from("visiontime-agent-local-only", "utf8");
const agentManagedCredentialKeyId = "agent-local-only";

type CCTV = {
  id: string;
  name: string;
  hostname: string;
  port: number;
  streamKey: string;
  deviceModel: string;
  status: string;
  resolution: string | null;
  bitrateKbps: number | null;
  healthDetail: string;
};

type PreviewRelay = {
  mode: "quick";
  publicBaseUrl: string | null;
};

function canonicalQuickTunnelBase(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" || url.username || url.password || url.port ||
      url.pathname !== "/" || url.search || url.hash || !quickTunnelHostPattern.test(url.hostname)
    ) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function parsePreviewRelay(value: unknown): PreviewRelay | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (raw.mode !== "quick") return undefined;
  if (raw.publicBaseUrl === null) return { mode: "quick", publicBaseUrl: null };
  if (typeof raw.publicBaseUrl !== "string") return undefined;
  const publicBaseUrl = canonicalQuickTunnelBase(raw.publicBaseUrl.trim());
  return publicBaseUrl ? { mode: "quick", publicBaseUrl } : undefined;
}

function parseCamera(value: unknown): CCTV | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === "string" ? raw.id : "";
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 120) : "";
  const hostname = typeof raw.hostname === "string" ? raw.hostname.trim().slice(0, 253) : "";
  const port = Number(raw.port);
  const streamKey = typeof raw.streamKey === "string" ? raw.streamKey.trim().toLowerCase() : "";
  const deviceModel = typeof raw.deviceModel === "string" ? raw.deviceModel.trim().slice(0, 120) : "IP Camera";
  const status = typeof raw.status === "string" ? raw.status.toUpperCase() : "CONNECTING";
  const resolution = typeof raw.resolution === "string" && /^\d{2,5}x\d{2,5}$/.test(raw.resolution)
    ? raw.resolution
    : null;
  const bitrate = Number(raw.bitrateKbps);
  const healthDetail = typeof raw.healthDetail === "string" ? raw.healthDetail.trim().slice(0, 500) : "";
  if (!uuidPattern.test(id) || name.length < 2 || !hostPattern.test(hostname) || hostname.includes("..") ||
      !Number.isInteger(port) || port < 1 || port > 65535 || !streamKeyPattern.test(streamKey) || !statuses.has(status)) {
    return null;
  }
  return {
    id, name, hostname, port, streamKey, deviceModel: deviceModel || "IP Camera", status,
    resolution, bitrateKbps: Number.isFinite(bitrate) && bitrate >= 0 && bitrate <= 500_000 ? Math.round(bitrate) : null,
    healthDetail,
  };
}

export async function POST(request: Request) {
  const agent = await authenticateEdgeAgent(request);
  if (!agent) return NextResponse.json({ ok: false, message: "Invalid workstation identity." }, { status: 401 });
  const rate = await consumeEdgeAgentRateLimit({
    companyId: agent.companyId, agentId: agent.id,
    policy: "agent-v3-cctv-sync", limit: 20, windowSeconds: 60,
  });
  if (!rate.allowed) return NextResponse.json(
    { ok: false, message: "CCTV synchronization rate limit reached." },
    { status: 429, headers: rateLimitHeaders(rate) },
  );
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid CCTV synchronization request." }, { status: 400 });
  }
  const cameras = (Array.isArray(body.cameras) ? body.cameras : []).slice(0, 100)
    .map(parseCamera).filter((camera): camera is CCTV => Boolean(camera));
  const replace = body.replace === true;
  const previewRelay = parsePreviewRelay(body.previewRelay);
  if (body.previewRelay !== undefined && !previewRelay) {
    return NextResponse.json({ ok: false, message: "Invalid website preview relay." }, { status: 400 });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const agentRow = await client.query<{ tunnelPublicUrl: string | null }>(
      `SELECT tunnel_public_url AS "tunnelPublicUrl" FROM edge_agents
        WHERE id = $1 AND company_id = $2 AND branch_id = $3
        FOR UPDATE`,
      [agent.id, agent.companyId, agent.branchId],
    );
    if (!agentRow.rowCount) throw new Error("Workstation record is unavailable.");
    let tunnelBase = agentRow.rows[0].tunnelPublicUrl?.replace(/\/$/, "") ?? null;

    // v3.0.9 Agents have no customer-owned domain requirement. They report a
    // tightly validated temporary Quick Tunnel URL; use it only for this
    // authenticated branch workstation. Clearing a Quick URL never removes a
    // legacy managed hostname from an existing deployment.
    if (previewRelay?.publicBaseUrl) {
      tunnelBase = previewRelay.publicBaseUrl;
      await client.query(
        `UPDATE edge_agents SET tunnel_public_url = $4
          WHERE id = $1 AND company_id = $2 AND branch_id = $3`,
        [agent.id, agent.companyId, agent.branchId, tunnelBase],
      );
    } else if (previewRelay && tunnelBase && canonicalQuickTunnelBase(tunnelBase)) {
      await client.query(
        `UPDATE edge_agents SET tunnel_public_url = NULL
          WHERE id = $1 AND company_id = $2 AND branch_id = $3`,
        [agent.id, agent.companyId, agent.branchId],
      );
      tunnelBase = null;
    }
    for (const camera of cameras) {
      const previewUrl = tunnelBase ? `${tunnelBase}/${camera.streamKey}/index.m3u8` : null;
      // A reinstall can preserve a local camera ID while its old Agent row has
      // already been retired. Upsert by camera ID so the current authenticated
      // branch workstation reclaims that monitoring record instead of failing
      // with a duplicate-key error and leaving the website stale.
      const saved = await client.query(
        `INSERT INTO cameras (
           id, company_id, branch_id, edge_agent_id, name, location, device_model,
           protocol, hostname, port, stream_path, preview_url,
           username_ciphertext, password_ciphertext, encryption_key_id,
           recognition_enabled, attendance_enabled, attendance_mode, status,
           last_connected_at, last_health_at, last_health_detail, last_resolution,
           last_bitrate_kbps, camera_role
         ) VALUES (
           $1::uuid, $2, $3, $4, $5, 'Managed by VisionTime Agent', $6,
           'RTSP', $7, $8, $9, $10,
           $11, $12, $13, false, false, 'MONITOR', $14,
           CASE WHEN $14 = 'ONLINE' THEN now() ELSE NULL END, now(), NULLIF($15, ''), $16,
           $17, 'CCTV'
         )
         ON CONFLICT (id) DO UPDATE
           SET branch_id = EXCLUDED.branch_id,
               edge_agent_id = EXCLUDED.edge_agent_id,
               name = EXCLUDED.name,
               location = EXCLUDED.location,
               device_model = EXCLUDED.device_model,
               protocol = EXCLUDED.protocol,
               hostname = EXCLUDED.hostname,
               port = EXCLUDED.port,
               stream_path = EXCLUDED.stream_path,
               preview_url = EXCLUDED.preview_url,
               username_ciphertext = EXCLUDED.username_ciphertext,
               password_ciphertext = EXCLUDED.password_ciphertext,
               encryption_key_id = EXCLUDED.encryption_key_id,
               recognition_enabled = false,
               attendance_enabled = false,
               attendance_mode = 'MONITOR',
               status = EXCLUDED.status,
               last_connected_at = CASE WHEN EXCLUDED.status = 'ONLINE' THEN now() ELSE cameras.last_connected_at END,
               last_health_at = now(),
               last_health_detail = EXCLUDED.last_health_detail,
               last_resolution = EXCLUDED.last_resolution,
               last_bitrate_kbps = EXCLUDED.last_bitrate_kbps,
               camera_role = 'CCTV',
               deleted_at = NULL
         WHERE cameras.company_id = EXCLUDED.company_id
           AND cameras.branch_id = EXCLUDED.branch_id`,
        [
          camera.id, agent.companyId, agent.branchId, agent.id, camera.name, camera.deviceModel,
          camera.hostname, camera.port, `/${camera.streamKey}`, previewUrl,
          agentManagedCredentialPlaceholder, agentManagedCredentialPlaceholder,
          agentManagedCredentialKeyId, camera.status, camera.healthDetail, camera.resolution, camera.bitrateKbps,
        ],
      );
      if (!saved.rowCount) {
        throw new Error("Camera identifier belongs to another branch.");
      }
    }
    if (replace) {
      const ids = cameras.map((camera) => camera.id);
      await client.query(
        `UPDATE cameras SET status = 'DISABLED', deleted_at = now(), recognition_enabled = false, attendance_enabled = false
          WHERE company_id = $1 AND branch_id = $2 AND edge_agent_id = $3
            AND camera_role = 'CCTV' AND deleted_at IS NULL
            AND NOT (id = ANY($4::uuid[]))`,
        [agent.companyId, agent.branchId, agent.id, ids],
      );
    }
    await client.query("COMMIT");
    return NextResponse.json(
      { ok: true, cameras: cameras.length, publicPreview: Boolean(tunnelBase) },
      { headers: rateLimitHeaders(rate) },
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("CCTV v3 sync failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to synchronize CCTV monitoring." }, { status: 500 });
  } finally {
    client.release();
  }
}
