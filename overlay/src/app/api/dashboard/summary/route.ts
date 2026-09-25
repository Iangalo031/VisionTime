import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type FixedCounts = {
  employees: number;
  cameras: number;
  companies: number;
  tableCount: number;
  permissionCount: number;
};

// An instance-local, bounded cache. Every request still authenticates and checks permissions.
const fixedCounts = new Map<string, { expires: number; value: FixedCounts }>();

async function getFixedCounts(companyId: string): Promise<FixedCounts> {
  const cached = fixedCounts.get(companyId);
  if (cached && cached.expires > Date.now()) return cached.value;
  const result = await pool.query<FixedCounts>(`
    SELECT
      (SELECT count(*)::int FROM employees WHERE company_id = $1 AND deleted_at IS NULL) AS employees,
      (SELECT count(*)::int FROM cameras WHERE company_id = $1 AND deleted_at IS NULL) AS cameras,
      (SELECT count(*)::int FROM companies WHERE id = $1 AND deleted_at IS NULL) AS companies,
      (SELECT count(*)::int FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS "tableCount",
      (SELECT count(*)::int FROM permissions) AS "permissionCount"
  `, [companyId]);
  const value = result.rows[0];
  if (!value) throw new Error("Dashboard counts were not returned.");
  if (fixedCounts.size >= 100) fixedCounts.clear();
  fixedCounts.set(companyId, { expires: Date.now() + 45_000, value });
  return value;
}

export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, code: "ONBOARDING_REQUIRED", message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  if (authorization["inventory.consume"] && !authorization["inventory.view"]) {
    return NextResponse.json({ ok: false, message: "Employee scanner accounts cannot access dashboard data." }, { status: 403 });
  }
  try {
    const [fixed, attendance] = await Promise.all([
      getFixedCounts(tenant.companyId),
      pool.query<{ count: number }>(`
        SELECT count(DISTINCT employee_id)::int AS count FROM attendance_events
        WHERE company_id = $1 AND decision = 'ACCEPTED'
          AND captured_at >= (date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2)
          AND captured_at < ((date_trunc('day', now() AT TIME ZONE $2) + interval '1 day') AT TIME ZONE $2)
      `, [tenant.companyId, tenant.companyTimezone]),
    ]);
    return NextResponse.json({
      ok: true,
      summary: {
        employees: fixed.employees,
        cameras: fixed.cameras,
        attendanceToday: attendance.rows[0]?.count ?? 0,
        onlineAgents: 0,
        companies: fixed.companies,
      },
      database: { status: "connected", tableCount: fixed.tableCount, permissionCount: fixed.permissionCount },
      generatedAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Dashboard summary query failed:", error instanceof Error ? error.message : "Unknown database error");
    return NextResponse.json({ ok: false, message: "Unable to load the dashboard summary." }, { status: 503 });
  }
}
