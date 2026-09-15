import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { inventoryUuidPattern } from "@/lib/inventory";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders, requestSecurityContext } from "@/lib/security";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company access is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  let body: { branchId?: unknown; event?: unknown; durationSeconds?: unknown };
  try { body = await request.json() as typeof body; }
  catch { return NextResponse.json({ ok: false, message: "Invalid broadcast event." }, { status: 400 }); }
  if (typeof body.branchId !== "string" || !inventoryUuidPattern.test(body.branchId) || !canAccessBranch(authorization["inventory.manage"], body.branchId)) {
    return NextResponse.json({ ok: false, message: "You cannot broadcast to this branch." }, { status: 403 });
  }
  if (body.event !== "START" && body.event !== "STOP") return NextResponse.json({ ok: false, message: "Broadcast event is invalid." }, { status: 400 });
  const duration = typeof body.durationSeconds === "number" && Number.isFinite(body.durationSeconds)
    ? Math.max(0, Math.min(600, Math.round(body.durationSeconds))) : null;
  const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "branch-broadcast-audit", limit: 120, windowSeconds: 300 });
  if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many broadcast actions." }, { status: 429, headers: rateLimitHeaders(rate) });
  const branch = await pool.query<{ id: string }>(
    `SELECT id::text AS id FROM branches WHERE company_id = $1 AND id = $2 AND status = 'ACTIVE' AND deleted_at IS NULL`,
    [tenant.companyId, body.branchId],
  );
  if (!branch.rows[0]) return NextResponse.json({ ok: false, message: "The selected branch is unavailable." }, { status: 404 });
  const trace = requestSecurityContext(request);
  await pool.query(
    `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
     VALUES ($1,$2,$3,'branch',$4,$5,$6,jsonb_build_object('branchId',$4::text,'durationSeconds',$7::int,'audioStored',false))`,
    [tenant.companyId, tenant.userId, body.event === "START" ? "broadcast.branch_started" : "broadcast.branch_stopped",
      body.branchId, trace.requestId, trace.ipHash, duration],
  );
  return NextResponse.json({ ok: true }, { headers: rateLimitHeaders(rate) });
}
