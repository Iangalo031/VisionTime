import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { privateResponseCache } from "@/lib/private-response-cache";
import { pool } from "@/lib/postgres";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requestContext(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return null;
  return { tenant, authorization: await getAuthorizationMap(tenant) };
}

/**
 * Customer-facing CCTV data is monitoring-only. Camera credentials, RTSP
 * source details, and attendance controls are intentionally absent.
 */
export async function GET(request: Request) {
  const context = await requestContext(request);
  if (!context) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const { tenant, authorization } = context;
  const viewScope = authorization["cameras.view"];
  if (!viewScope) return NextResponse.json({ ok: false, message: "You do not have permission to view cameras." }, { status: 403 });

  const cameraParameters: unknown[] = [tenant.companyId];
  const agentParameters: unknown[] = [tenant.companyId];
  const branchParameters: unknown[] = [tenant.companyId];
  let cameraScope = "";
  let agentScope = "";
  let branchScope = "";
  if (!viewScope.companyWide) {
    cameraParameters.push(viewScope.branchIds);
    agentParameters.push(viewScope.branchIds);
    branchParameters.push(viewScope.branchIds);
    cameraScope = "AND c.branch_id = ANY($2::uuid[])";
    agentScope = "AND ea.branch_id = ANY($2::uuid[])";
    branchScope = "AND id = ANY($2::uuid[])";
  }

  try {
    const [camerasResult, agentsResult, branchesResult] = await Promise.all([
      pool.query(
        [
          "SELECT c.id::text AS id, c.branch_id::text AS \"branchId\",",
          "b.name AS \"branchName\", b.branch_code AS \"branchCode\",",
          "c.edge_agent_id::text AS \"edgeAgentId\", ea.name AS \"edgeAgentName\", c.name, c.location,",
          "c.device_model AS \"deviceModel\", c.preview_url AS \"previewUrl\",",
          "c.status, c.last_connected_at::text AS \"lastConnectedAt\",",
          "c.last_health_at::text AS \"lastHealthAt\",",
          "c.last_health_detail AS \"lastHealthDetail\",",
          "c.last_resolution AS \"lastResolution\",",
          "c.last_bitrate_kbps AS \"lastBitrateKbps\"",
          "FROM cameras c",
          "JOIN branches b ON b.company_id = c.company_id AND b.id = c.branch_id",
          "LEFT JOIN edge_agents ea ON ea.company_id = c.company_id AND ea.id = c.edge_agent_id",
          "WHERE c.company_id = $1 AND c.deleted_at IS NULL AND c.camera_role = 'CCTV'",
          cameraScope,
          "ORDER BY b.name ASC, c.name ASC",
        ].join(" "),
        cameraParameters,
      ),
      pool.query(
        [
          "WITH ranked_agents AS (",
          "SELECT ea.id, ea.branch_id, ea.name, ea.software_version, ea.status,",
          "ea.last_heartbeat_at, ea.last_error, ea.service_health, ea.created_at, b.name AS branch_name,",
          "row_number() OVER (PARTITION BY ea.branch_id ORDER BY",
          "CASE ea.status WHEN 'ONLINE' THEN 0 WHEN 'ERROR' THEN 1 WHEN 'OFFLINE' THEN 2 ELSE 3 END,",
          "ea.last_heartbeat_at DESC NULLS LAST, ea.provisioned_at DESC NULLS LAST, ea.created_at DESC) AS branch_rank",
          "FROM edge_agents ea JOIN branches b ON b.company_id = ea.company_id AND b.id = ea.branch_id",
          "WHERE ea.company_id = $1 AND ea.status <> 'DISABLED'",
          agentScope,
          ")",
          "SELECT id::text AS id, branch_id::text AS \"branchId\", branch_name AS \"branchName\", name,",
          "ea.software_version AS \"softwareVersion\", ea.status,",
          "last_heartbeat_at::text AS \"lastHeartbeatAt\",",
          "last_error AS \"lastError\", service_health AS \"serviceHealth\",",
          "(branch_rank = 1) AS \"isCurrent\"",
          "FROM ranked_agents ea",
          "ORDER BY \"branchName\" ASC, \"isCurrent\" DESC, created_at DESC",
        ].join(" "),
        agentParameters,
      ),
      pool.query(
        [
          "SELECT id::text AS id, name, branch_code AS code FROM branches",
          "WHERE company_id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL",
          branchScope,
          "ORDER BY name ASC",
        ].join(" "),
        branchParameters,
      ),
    ]);

    return NextResponse.json(
      {
        ok: true,
        cameras: camerasResult.rows,
        agents: agentsResult.rows.map((agent) => ({
          ...agent,
          canRemove: !agent.isCurrent && canAccessBranch(authorization["cameras.manage"], String(agent.branchId || "")),
        })),
        branches: branchesResult.rows,
        generatedAt: new Date().toISOString(),
      },
      { headers: privateResponseCache(120) },
    );
  } catch (error) {
    console.error("Camera list failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load cameras." }, { status: 500 });
  }
}

/**
 * The local VisionTime Agent is the sole CCTV provisioning path in v3.
 */
export async function POST(request: Request) {
  const context = await requestContext(request);
  if (!context) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  return NextResponse.json(
    { ok: false, message: "Add CCTV from the VisionTime Agent at the branch." },
    { status: 410 },
  );
}
