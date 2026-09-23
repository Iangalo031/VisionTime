import { NextResponse } from "next/server";
import { authenticateEdgeAgent } from "@/lib/edge-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * v3 deliberately retires the legacy endpoint that returned decrypted CCTV
 * stream credentials. USB attendance is configured through
 * /api/edge/recognition/config and CCTV is supervised locally by the agent.
 */
export async function GET(request: Request) {
  const agent = await authenticateEdgeAgent(request);
  if (!agent) return NextResponse.json({ ok: false, message: "Invalid workstation identity." }, { status: 401 });
  return NextResponse.json(
    { ok: false, message: "Legacy camera configuration is unavailable in VisionTime Agent v3." },
    { status: 410, headers: { "Cache-Control": "no-store, private" } },
  );
}
