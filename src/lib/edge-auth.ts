import { createHash, randomBytes } from "node:crypto";
import { pool } from "@/lib/postgres";

export type EdgeAgentIdentity = {
  id: string;
  companyId: string;
  branchId: string;
  name: string;
};

export function generateAgentToken() {
  return `vta_${randomBytes(32).toString("base64url")}`;
}

export function hashAgentToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function authenticateEdgeAgent(
  request: Request,
): Promise<EdgeAgentIdentity | null> {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : "";

  if (!/^vta_[A-Za-z0-9_-]{40,60}$/.test(token)) return null;

  const result = await pool.query<EdgeAgentIdentity>(
    `
      SELECT
        id::text AS id,
        company_id::text AS "companyId",
        branch_id::text AS "branchId",
        name
      FROM edge_agents
      WHERE agent_key_hash = $1
        AND status <> 'DISABLED'
      LIMIT 1
    `,
    [hashAgentToken(token)],
  );

  return result.rows[0] ?? null;
}
