import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { privateResponseCache } from "@/lib/private-response-cache";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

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
          "ea.name AS \"edgeAgentName\", c.name, c.location,",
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
          "SELECT ea.id::text AS id, ea.branch_id::text AS \"branchId\",",
          "b.name AS \"branchName\", ea.name,",
          "ea.software_version AS \"softwareVersion\", ea.status,",
          "ea.last_heartbeat_at::text AS \"lastHeartbeatAt\",",
          "ea.last_error AS \"lastError\", ea.service_health AS \"serviceHealth\"",
          "FROM edge_agents ea",
          "JOIN branches b ON b.company_id = ea.company_id AND b.id = ea.branch_id",
          "WHERE ea.company_id = $1",
          agentScope,
          "ORDER BY b.name ASC, ea.created_at ASC",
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
        agents: agentsResult.rows,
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
