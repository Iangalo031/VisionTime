import { NextResponse } from "next/server";
import { authenticateEdgeAgent } from "@/lib/edge-auth";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const agent = await authenticateEdgeAgent(request);
  if (!agent) return NextResponse.json({ ok: false, message: "Invalid edge-agent token." }, { status: 401 });
  const rate = await consumeRateLimit({
    request, companyId: agent.companyId, subject: agent.id,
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
  await pool.query(
    `UPDATE edge_agents SET status = $2, software_version = $3,
       last_heartbeat_at = now(), last_error = NULLIF($4, '')
     WHERE id = $1`,
    [agent.id, error ? "ERROR" : "ONLINE", version, error],
  );
  return NextResponse.json(
    { ok: true, serverTime: new Date().toISOString(), nextHeartbeatSeconds: 30 },
    { headers: rateLimitHeaders(rate) },
  );
}
