import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function readCount(rows: { count: number | string }[]) {
  return Number(rows[0]?.count ?? 0);
}

export async function GET() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Authentication is required." },
      { status: 401 },
    );
  }

  const tenant = await getTenantContext(session.user.id);

  if (!tenant) {
    return NextResponse.json(
      { ok: false, code: "ONBOARDING_REQUIRED", message: "Company setup is required." },
      { status: 403 },
    );
  }

  const authorization = await getAuthorizationMap(tenant);
  if (authorization["inventory.consume"] && !authorization["inventory.view"]) {
    return NextResponse.json(
      { ok: false, message: "Employee scanner accounts cannot access dashboard data." },
      { status: 403 },
    );
  }

  try {
    const [
      employeeRows,
      cameraRows,
      attendanceRows,
      onlineAgentRows,
      companyRows,
      tableRows,
      permissionRows,
    ] = await Promise.all([
      pool.query<{ count: number }>(`
        SELECT count(*)::int AS count
        FROM employees
        WHERE company_id = $1
          AND deleted_at IS NULL
      `, [tenant.companyId]),
      pool.query<{ count: number }>(`
        SELECT count(*)::int AS count
        FROM cameras
        WHERE company_id = $1
          AND deleted_at IS NULL
      `, [tenant.companyId]),
      pool.query<{ count: number }>(`
        SELECT count(DISTINCT employee_id)::int AS count
        FROM attendance_events
        WHERE company_id = $1
          AND decision = 'ACCEPTED'
          AND captured_at >= (
            date_trunc('day', now() AT TIME ZONE $2)
            AT TIME ZONE $2
          )
          AND captured_at < (
            (date_trunc('day', now() AT TIME ZONE $2) + interval '1 day')
            AT TIME ZONE $2
          )
      `, [tenant.companyId, tenant.companyTimezone]),
      pool.query<{ count: number }>(`
        SELECT count(*)::int AS count
        FROM edge_agents
        WHERE company_id = $1
          AND status = 'ONLINE'
      `, [tenant.companyId]),
      pool.query<{ count: number }>(`
        SELECT count(*)::int AS count
        FROM companies
        WHERE id = $1
          AND deleted_at IS NULL
      `, [tenant.companyId]),
      pool.query<{ count: number }>(`
        SELECT count(*)::int AS count
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE'
      `),
      pool.query<{ count: number }>(`
        SELECT count(*)::int AS count
        FROM permissions
      `),
    ]);

    return NextResponse.json({
      ok: true,
      summary: {
        employees: readCount(employeeRows.rows),
        cameras: readCount(cameraRows.rows),
        attendanceToday: readCount(attendanceRows.rows),
        onlineAgents: readCount(onlineAgentRows.rows),
        companies: readCount(companyRows.rows),
      },
      database: {
        status: "connected",
        tableCount: readCount(tableRows.rows),
        permissionCount: readCount(permissionRows.rows),
      },
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error(
      "Dashboard summary query failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );

    return NextResponse.json(
      { ok: false, message: "Unable to load the dashboard summary." },
      { status: 503 },
    );
  }
}
