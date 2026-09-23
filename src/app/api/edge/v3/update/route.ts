import { NextResponse } from "next/server";
import { authenticateEdgeAgent } from "@/lib/edge-auth";
import { pool } from "@/lib/postgres";
import { consumeEdgeAgentRateLimit, rateLimitHeaders } from "@/lib/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const agent = await authenticateEdgeAgent(request);
  if (!agent) return NextResponse.json({ ok: false, message: "Invalid workstation identity." }, { status: 401 });
  const rate = await consumeEdgeAgentRateLimit({
    companyId: agent.companyId, agentId: agent.id,
    policy: "agent-v3-update-check", limit: 12, windowSeconds: 60,
  });
  if (!rate.allowed) return NextResponse.json(
    { ok: false, message: "Update check rate limit reached." },
    { status: 429, headers: rateLimitHeaders(rate) },
  );
  const release = await pool.query<{
    version: string; downloadUrl: string; sha256: string; releaseNotes: string; mandatory: boolean;
  }>(
    `SELECT version, download_url AS "downloadUrl", sha256, release_notes AS "releaseNotes", mandatory
       FROM agent_releases
      WHERE platform = 'WINDOWS' AND status = 'PUBLISHED'
        AND download_url LIKE 'https://%'
        AND sha256 ~ '^[0-9A-Fa-f]{64}$'
      ORDER BY published_at DESC NULLS LAST, created_at DESC
      LIMIT 1`,
  );
  const currentVersion = new URL(request.url).searchParams.get("current")?.slice(0, 40) ?? "unknown";
  return NextResponse.json({
    ok: true,
    currentVersion,
    release: release.rows[0] ?? null,
  }, { headers: { "Cache-Control": "no-store, private", ...rateLimitHeaders(rate) } });
}
