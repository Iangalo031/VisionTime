import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { privateResponseCache } from "@/lib/private-response-cache";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SummaryCounts = {
  employees: number;
  cameras: number;
  attendanceToday: number;
  onlineAgents: number;
  agentHealth: AgentHealth[];
  tableCount: number;
  permissionCount: number;
};

type AgentHealth = {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  status: "ONLINE" | "OFFLINE" | "ERROR" | "DISABLED";
  recognition: string;
  mediaMtx: string;
  usbCamera: string;
  employeesSynced: number;
  cctvTotal: number;
  cctvOnline: number;
  lastHeartbeatAt: string | null;
};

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
    // The dashboard preserves the same fields, but now obtains them in one
    // database round-trip rather than seven independent queries per load.
    const countsResult = await pool.query<SummaryCounts>(`
      SELECT
        (
          SELECT count(*)::int
          FROM employees
          WHERE company_id = $1 AND deleted_at IS NULL
        ) AS "employees",
        (
          SELECT count(*)::int
          FROM cameras
          WHERE company_id = $1 AND deleted_at IS NULL AND camera_role = 'CCTV'
        ) AS "cameras",
        (
          SELECT count(DISTINCT employee_id)::int
          FROM attendance_events
          WHERE company_id = $1
            AND decision = 'ACCEPTED'
            AND captured_at >= (date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2)
            AND captured_at < ((date_trunc('day', now() AT TIME ZONE $2) + interval '1 day') AT TIME ZONE $2)
        ) AS "attendanceToday",
        (
          SELECT count(*)::int
          FROM (
            SELECT DISTINCT ON (branch_id) status
            FROM edge_agents
            WHERE company_id = $1 AND status <> 'DISABLED'
            ORDER BY branch_id,
                     CASE status WHEN 'ONLINE' THEN 0 WHEN 'ERROR' THEN 1 WHEN 'OFFLINE' THEN 2 ELSE 3 END,
                     last_heartbeat_at DESC NULLS LAST, provisioned_at DESC NULLS LAST, created_at DESC
          ) current_agents
          WHERE status = 'ONLINE'
        ) AS "onlineAgents",
        (
          SELECT COALESCE(
            jsonb_agg(
              jsonb_build_object(
                'id', ea.id::text,
                'branchId', ea.branch_id::text,
                'branchName', b.name,
                'name', ea.name,
                'status', ea.status,
                'recognition', COALESCE(ea.service_health ->> 'recognition', 'OFFLINE'),
                'mediaMtx', COALESCE(ea.service_health ->> 'mediaMtx', 'OFFLINE'),
                'usbCamera', COALESCE(ea.service_health ->> 'usbCamera', 'OFFLINE'),
                'employeesSynced', CASE
                  WHEN COALESCE(ea.service_health ->> 'employeesSynced', '') ~ '^[0-9]+$'
                    THEN (ea.service_health ->> 'employeesSynced')::int
                  ELSE 0
                END,
                'cctvTotal', (
                  SELECT count(*)::int FROM cameras c
                  WHERE c.company_id = ea.company_id AND c.edge_agent_id = ea.id
                    AND c.camera_role = 'CCTV' AND c.deleted_at IS NULL
                ),
                'cctvOnline', (
                  SELECT count(*)::int FROM cameras c
                  WHERE c.company_id = ea.company_id AND c.edge_agent_id = ea.id
                    AND c.camera_role = 'CCTV' AND c.deleted_at IS NULL AND c.status = 'ONLINE'
                ),
                'lastHeartbeatAt', ea.last_heartbeat_at::text
              )
              ORDER BY b.name, ea.created_at
            ),
            '[]'::jsonb
          )
          FROM edge_agents ea
          JOIN branches b ON b.company_id = ea.company_id AND b.id = ea.branch_id
          WHERE ea.company_id = $1 AND ea.status <> 'DISABLED'
            AND ea.id = (
              SELECT latest.id
              FROM edge_agents latest
              WHERE latest.company_id = ea.company_id
                AND latest.branch_id = ea.branch_id
                AND latest.status <> 'DISABLED'
              ORDER BY CASE latest.status WHEN 'ONLINE' THEN 0 WHEN 'ERROR' THEN 1 WHEN 'OFFLINE' THEN 2 ELSE 3 END,
                       latest.last_heartbeat_at DESC NULLS LAST,
                       latest.provisioned_at DESC NULLS LAST,
                       latest.created_at DESC
              LIMIT 1
            )
        ) AS "agentHealth",
        (
          SELECT count(*)::int
          FROM information_schema.tables
          WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        ) AS "tableCount",
        (SELECT count(*)::int FROM permissions) AS "permissionCount"
    `, [tenant.companyId, tenant.companyTimezone]);
    const counts = countsResult.rows[0];
    if (!counts) throw new Error("Dashboard summary returned no counts.");

    return NextResponse.json(
      {
        ok: true,
        summary: {
          employees: counts.employees,
          cameras: counts.cameras,
          attendanceToday: counts.attendanceToday,
          onlineAgents: counts.onlineAgents,
          agentHealth: counts.agentHealth,
          // getTenantContext() has already verified an active company.
          companies: 1,
        },
        database: {
          status: "connected",
          tableCount: counts.tableCount,
          permissionCount: counts.permissionCount,
        },
        generatedAt: new Date().toISOString(),
      },
      { headers: privateResponseCache(60) },
    );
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
