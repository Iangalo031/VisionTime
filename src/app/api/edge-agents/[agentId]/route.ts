import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders, requestSecurityContext } from "@/lib/security";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type AgentRow = {
  id: string;
  branchId: string;
  name: string;
};

/**
 * Retire only an old workstation record. The active branch workstation stays
 * protected: branch setup is intentionally one current Agent per branch in
 * v3, while previous test/reinstall records can be removed safely.
 */
export async function DELETE(
  request: Request,
  routeContext: { params: Promise<{ agentId: string }> },
) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });

  const { agentId } = await routeContext.params;
  if (!uuidPattern.test(agentId)) {
    return NextResponse.json({ ok: false, message: "The workstation identifier is invalid." }, { status: 400 });
  }
  const authorization = await getAuthorizationMap(tenant);
  const manageScope = authorization["cameras.manage"];
  if (!manageScope) {
    return NextResponse.json({ ok: false, message: "You do not have permission to manage branch workstations." }, { status: 403 });
  }

  const rate = await consumeRateLimit({
    request, companyId: tenant.companyId, subject: tenant.userId,
    policy: "branch-workstation-remove", limit: 20, windowSeconds: 3_600,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, message: "Too many workstation removal requests. Please try again later." },
      { status: 429, headers: rateLimitHeaders(rate) },
    );
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const agentResult = await client.query<AgentRow>(
      `SELECT id::text AS id, branch_id::text AS "branchId", name
         FROM edge_agents
        WHERE company_id = $1 AND id = $2 AND status <> 'DISABLED'
        FOR UPDATE`,
      [tenant.companyId, agentId],
    );
    const agent = agentResult.rows[0];
    if (!agent) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "This workstation was already removed." }, { status: 404, headers: rateLimitHeaders(rate) });
    }
    if (!canAccessBranch(manageScope, agent.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "You cannot manage this branch workstation." }, { status: 403, headers: rateLimitHeaders(rate) });
    }

    const currentResult = await client.query<{ id: string }>(
      `SELECT id::text AS id
         FROM edge_agents
        WHERE company_id = $1 AND branch_id = $2 AND status <> 'DISABLED'
        ORDER BY CASE status WHEN 'ONLINE' THEN 0 WHEN 'ERROR' THEN 1 WHEN 'OFFLINE' THEN 2 ELSE 3 END,
                 last_heartbeat_at DESC NULLS LAST, provisioned_at DESC NULLS LAST, created_at DESC
        LIMIT 1`,
      [tenant.companyId, agent.branchId],
    );
    if (currentResult.rows[0]?.id === agent.id) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "This is the current branch workstation. Keep it connected and remove only a previous setup record." },
        { status: 409, headers: rateLimitHeaders(rate) },
      );
    }

    await client.query(
      `UPDATE edge_agents
          SET status = 'DISABLED', service_health = '{}'::jsonb,
              last_error = 'Removed from branch workstation management.'
        WHERE company_id = $1 AND id = $2`,
      [tenant.companyId, agent.id],
    );
    const cameras = await client.query(
      `UPDATE cameras
          SET status = 'DISABLED', deleted_at = now(),
              recognition_enabled = false, attendance_enabled = false,
              last_health_detail = 'Removed with its previous branch workstation.'
        WHERE company_id = $1 AND edge_agent_id = $2 AND deleted_at IS NULL`,
      [tenant.companyId, agent.id],
    );
    const trace = requestSecurityContext(request);
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
       VALUES ($1, $2, 'edge_agent.removed', 'edge_agent', $3, $4, $5,
               jsonb_build_object('branchId', $6::text, 'name', $7::text, 'removedCameraCount', $8::int))`,
      [tenant.companyId, tenant.userId, agent.id, trace.requestId, trace.ipHash, agent.branchId, agent.name, cameras.rowCount ?? 0],
    );
    await client.query("COMMIT");
    return NextResponse.json(
      { ok: true, agentId: agent.id, removedCameraCount: cameras.rowCount ?? 0 },
      { headers: rateLimitHeaders(rate) },
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Branch workstation removal failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to remove the previous branch workstation." }, { status: 500, headers: rateLimitHeaders(rate) });
  } finally {
    client.release();
  }
}
