import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  if (authorization["inventory.consume"] && !authorization["inventory.view"]) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  try {
    // Read persisted heartbeat only; never call camera, tunnel or Pi from this request.
    const result = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM edge_agents WHERE company_id = $1 AND status = 'ONLINE'",
      [tenant.companyId],
    );
    return NextResponse.json({ ok: true, onlineAgents: result.rows[0]?.count ?? 0 },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Dashboard agents query failed:", error instanceof Error ? error.message : "Unknown database error");
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
