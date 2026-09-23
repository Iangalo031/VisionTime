import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The desktop installer uses its short-lived Better Auth session only here. */
export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Sign in is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });

  const authorization = await getAuthorizationMap(tenant);
  const scope = authorization["cameras.manage"];
  if (!scope) {
    return NextResponse.json({ ok: false, message: "Your account cannot install a branch workstation." }, { status: 403 });
  }

  const parameters: unknown[] = [tenant.companyId];
  let branchScope = "";
  if (!scope.companyWide) {
    parameters.push(scope.branchIds);
    branchScope = "AND id = ANY($2::uuid[])";
  }
  const result = await pool.query(
    `SELECT id::text AS id, name, branch_code AS code
       FROM branches
      WHERE company_id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL ${branchScope}
      ORDER BY name ASC`,
    parameters,
  );
  return NextResponse.json({
    ok: true,
    company: { name: tenant.companyName },
    branches: result.rows,
  }, { headers: { "Cache-Control": "no-store, private" } });
}
