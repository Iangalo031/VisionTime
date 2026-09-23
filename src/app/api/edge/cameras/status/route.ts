import { NextResponse } from "next/server";
import { authenticateEdgeAgent } from "@/lib/edge-auth";
import { pool } from "@/lib/postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = ["ONLINE", "OFFLINE", "CONNECTING", "ERROR"];

export async function POST(request: Request) {
  const agent = await authenticateEdgeAgent(request);
  if (!agent) return NextResponse.json({ ok: false, message: "Invalid edge-agent token." }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid camera status payload." }, { status: 400 });
  }
  const reports = Array.isArray(body.cameras) ? body.cameras.slice(0, 100) : [];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let updated = 0;
    for (const value of reports) {
      if (typeof value !== "object" || value === null) continue;
      const report = value as Record<string, unknown>;
      const cameraId = typeof report.id === "string" ? report.id : "";
      const status = typeof report.status === "string" ? report.status.toUpperCase() : "";
      const detail = typeof report.detail === "string" ? report.detail.trim().slice(0, 500) : "";
      const resolution = typeof report.resolution === "string" && /^\d{2,5}x\d{2,5}$/.test(report.resolution)
        ? report.resolution : null;
      const bitrate = Number(report.bitrateKbps);
      const bitrateKbps = Number.isFinite(bitrate) && bitrate >= 0 && bitrate <= 500_000 ? Math.round(bitrate) : null;
      if (!uuidPattern.test(cameraId) || !statuses.includes(status)) continue;
      const result = await client.query(
        `UPDATE cameras SET status = $5, last_health_detail = NULLIF($6, ''),
           last_connected_at = CASE WHEN $5 = 'ONLINE' THEN now() ELSE last_connected_at END,
           last_health_at = now(), last_resolution = $7, last_bitrate_kbps = $8
         WHERE company_id = $1 AND branch_id = $2 AND edge_agent_id = $3
           AND id = $4 AND camera_role = 'CCTV' AND deleted_at IS NULL`,
        [agent.companyId, agent.branchId, agent.id, cameraId, status, detail, resolution, bitrateKbps],
      );
      updated += result.rowCount ?? 0;
    }
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, updated });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Camera status update failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to update camera status." }, { status: 500 });
  } finally { client.release(); }
}
