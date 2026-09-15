import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { generateAgentToken, hashAgentToken } from "@/lib/edge-auth";
import { pool } from "@/lib/postgres";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });

  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "The edge-agent form is invalid." }, { status: 400 });
  }
  const branchId = typeof body.branchId === "string" ? body.branchId : "";
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
  if (!uuidPattern.test(branchId) || name.length < 2) {
    return NextResponse.json({ ok: false, message: "Select a branch and enter an agent name." }, { status: 400 });
  }
  const authorization = await getAuthorizationMap(tenant);
  if (!canAccessBranch(authorization["cameras.manage"], branchId)) {
    return NextResponse.json({ ok: false, message: "You cannot create an agent for this branch." }, { status: 403 });
  }

  const token = generateAgentToken();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const branch = await client.query(
      `SELECT id FROM branches WHERE company_id = $1 AND id = $2 AND status = 'ACTIVE' AND deleted_at IS NULL`,
      [tenant.companyId, branchId],
    );
    if (!branch.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "The selected branch is unavailable." }, { status: 400 });
    }
    const result = await client.query<{ id: string }>(
      `INSERT INTO edge_agents (company_id, branch_id, name, agent_key_hash, status)
       VALUES ($1, $2, $3, $4, 'OFFLINE') RETURNING id`,
      [tenant.companyId, branchId, name, hashAgentToken(token)],
    );
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, 'edge_agent.created', 'edge_agent', $3,
         jsonb_build_object('branchId', $4::text, 'name', $5::text))`,
      [tenant.companyId, tenant.userId, result.rows[0].id, branchId, name],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, agentId: result.rows[0].id, token }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Edge-agent creation failed:", error instanceof Error ? error.message : "Unknown database error");
    return NextResponse.json({ ok: false, message: "Unable to create the edge agent." }, { status: 500 });
  } finally { client.release(); }
}
