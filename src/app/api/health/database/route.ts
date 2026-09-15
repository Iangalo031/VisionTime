import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Authentication is required." },
      { status: 401 },
    );
  }

  const tenant = await getTenantContext(session.user.id);
  if (!tenant) {
    return NextResponse.json(
      { ok: false, message: "Company setup is required." },
      { status: 403 },
    );
  }

  try {
    const [companyResult, tableResult, permissionResult] = await Promise.all([
      pool.query(
        `SELECT id FROM companies
         WHERE id = $1 AND deleted_at IS NULL`,
        [tenant.companyId],
      ),
      pool.query<{ count: number }>(
        `SELECT count(*)::int AS count
         FROM information_schema.tables
         WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
      ),
      pool.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM permissions`,
      ),
    ]);

    if (!companyResult.rowCount) {
      return NextResponse.json(
        { ok: false, message: "Company not found." },
        { status: 404 },
      );
    }

    return NextResponse.json(
      {
        ok: true,
        database: "connected",
        tableCount: tableResult.rows[0]?.count ?? 0,
        permissionCount: permissionResult.rows[0]?.count ?? 0,
      },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (error) {
    console.error(
      "Database health check failed:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return NextResponse.json(
      { ok: false, database: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
