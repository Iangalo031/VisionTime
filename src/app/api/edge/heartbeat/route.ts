import { NextResponse } from "next/server";
import { authenticateEdgeAgent } from "@/lib/edge-auth";
import { pool } from "@/lib/postgres";
import { consumeEdgeAgentRateLimit, rateLimitHeaders } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const agent = await authenticateEdgeAgent(request);
  if (!agent) return NextResponse.json({ ok: false, message: "Invalid edge-agent token." }, { status: 401 });
  const rate = await consumeEdgeAgentRateLimit({
    companyId: agent.companyId, agentId: agent.id,
    policy: "edge-heartbeat", limit: 20, windowSeconds: 60,
  });
  if (!rate.allowed) return NextResponse.json(
    { ok: false, message: "Heartbeat rate limit reached." },
    { status: 429, headers: rateLimitHeaders(rate) },
  );
  let body: Record<string, unknown> = {};
  try { body = (await request.json()) as Record<string, unknown>; } catch { /* optional body */ }
  const version = typeof body.version === "string" ? body.version.trim().slice(0, 40) : "unknown";
  const error = typeof body.error === "string" ? body.error.trim().slice(0, 500) : "";
  const rawServices = body.services && typeof body.services === "object" && !Array.isArray(body.services)
    ? body.services as Record<string, unknown>
    : {};
  const serviceHealth = {
    recognition: typeof rawServices.recognition === "string" ? rawServices.recognition.slice(0, 24) : "UNKNOWN",
    mediaMtx: typeof rawServices.mediaMtx === "string" ? rawServices.mediaMtx.slice(0, 24) : "UNKNOWN",
    usbCamera: typeof rawServices.usbCamera === "string" ? rawServices.usbCamera.slice(0, 24) : "UNKNOWN",
    cctvCloudSync: typeof rawServices.cctvCloudSync === "string" ? rawServices.cctvCloudSync.slice(0, 24) : "CONNECTING",
    websitePreview: typeof rawServices.websitePreview === "string" ? rawServices.websitePreview.slice(0, 24) : "UNKNOWN",
    employeesSynced: Number.isFinite(Number(rawServices.employeesSynced)) ? Math.max(0, Math.min(100_000, Math.floor(Number(rawServices.employeesSynced)))) : 0,
    lastAttendance: typeof rawServices.lastAttendance === "string" ? rawServices.lastAttendance.slice(0, 240) : null,
    updatedAt: new Date().toISOString(),
  };
  const recognitionOnline = serviceHealth.recognition === "ONLINE" && serviceHealth.usbCamera === "ONLINE";
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const stationResult = await client.query<{ stationId: string | null }>(
      `SELECT attendance_station_camera_id::text AS "stationId" FROM edge_agents WHERE id = $1`,
      [agent.id],
    );
    const stationId = stationResult.rows[0]?.stationId ?? "";
    await client.query(
      `UPDATE edge_agents SET status = $2, software_version = $3,
         last_heartbeat_at = now(), last_error = NULLIF($4, ''), service_health = $5::jsonb
       WHERE id = $1`,
      [agent.id, error ? "ERROR" : "ONLINE", version, error, JSON.stringify(serviceHealth)],
    );
    await client.query(
      `UPDATE cameras SET status = $4,
         last_connected_at = CASE WHEN $4 = 'ONLINE' THEN now() ELSE last_connected_at END,
         last_health_at = now(),
         last_health_detail = $5
       WHERE company_id = $1 AND edge_agent_id = $2 AND id = $3
         AND camera_role = 'ATTENDANCE_STATION' AND deleted_at IS NULL`,
      [agent.companyId, agent.id, stationId, recognitionOnline ? "ONLINE" : "OFFLINE",
       recognitionOnline ? "USB webcam and recognition service online" : "USB attendance station waiting for local service"],
    );
    await client.query("COMMIT");
  } catch (heartbeatError) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Agent heartbeat update failed:", heartbeatError instanceof Error ? heartbeatError.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to record workstation health." }, { status: 500 });
  } finally {
    client.release();
  }
  return NextResponse.json(
    { ok: true, serverTime: new Date().toISOString(), nextHeartbeatSeconds: 30, nextUpdateCheckSeconds: 21600 },
    { headers: rateLimitHeaders(rate) },
  );
}
