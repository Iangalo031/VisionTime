import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import {
  getTenantAuthorizationContext,
  type AuthorizationMap,
  type TenantContext,
} from "@/lib/tenant";

export type DashboardCore = {
  employees: number;
  cameras: number;
  attendanceToday: number;
  onlineAgents: number;
};

export type AgentHealth = {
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

export type InventoryCategoryTracking = {
  id: string;
  name: string;
  itemCount: number;
  availableUnits: number;
  lowStockCount: number;
  stockValue: number;
};

export type DashboardOrganization = {
  name: string;
  role: string;
  timezone: string;
  currency: string;
};

export type DashboardRequestContext = {
  tenant: TenantContext;
  authorization: AuthorizationMap;
};

export type DashboardAccessResult =
  | { context: DashboardRequestContext }
  | { code: "AUTHENTICATION_REQUIRED" | "ONBOARDING_REQUIRED" | "SCANNER_ONLY"; message: string };

export async function getDashboardAccess(
  requestHeaders: Headers,
): Promise<DashboardAccessResult> {
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session) {
    return {
      code: "AUTHENTICATION_REQUIRED",
      message: "Authentication is required.",
    };
  }

  const access = await getTenantAuthorizationContext(session.user.id);
  if (!access) {
    return {
      code: "ONBOARDING_REQUIRED",
      message: "Company setup is required.",
    };
  }

  if (
    access.authorization["inventory.consume"] &&
    !access.authorization["inventory.view"]
  ) {
    return {
      code: "SCANNER_ONLY",
      message: "Employee scanner accounts cannot access dashboard data.",
    };
  }

  return { context: access };
}

export function dashboardOrganization(tenant: TenantContext): DashboardOrganization {
  return {
    name: tenant.companyName,
    role: tenant.roleName,
    timezone: tenant.companyTimezone,
    currency: tenant.companyCurrency,
  };
}

export async function loadDashboardCore(
  tenant: TenantContext,
): Promise<DashboardCore> {
  const result = await pool.query<DashboardCore>(
    `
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
        ) AS "onlineAgents"
    `,
    [tenant.companyId, tenant.companyTimezone],
  );

  const core = result.rows[0];
  if (!core) throw new Error("Dashboard core query returned no summary.");
  return core;
}

export async function loadDashboardDetails(
  tenant: TenantContext,
): Promise<{
  agentHealth: AgentHealth[];
  inventoryTracking: InventoryCategoryTracking[];
}> {
  const [agents, inventoryTracking] = await Promise.all([
    pool
      .query<{ agentHealth: AgentHealth[] }>(
        `
          WITH ranked_agents AS (
            SELECT
              ea.*,
              row_number() OVER (
                PARTITION BY ea.branch_id
                ORDER BY
                  CASE ea.status WHEN 'ONLINE' THEN 0 WHEN 'ERROR' THEN 1 WHEN 'OFFLINE' THEN 2 ELSE 3 END,
                  ea.last_heartbeat_at DESC NULLS LAST,
                  ea.provisioned_at DESC NULLS LAST,
                  ea.created_at DESC
              ) AS rank
            FROM edge_agents ea
            WHERE ea.company_id = $1 AND ea.status <> 'DISABLED'
          ),
          camera_health AS (
            SELECT
              c.edge_agent_id,
              count(*)::int AS cctv_total,
              count(*) FILTER (WHERE c.status = 'ONLINE')::int AS cctv_online
            FROM cameras c
            WHERE c.company_id = $1
              AND c.camera_role = 'CCTV'
              AND c.deleted_at IS NULL
              AND c.edge_agent_id IS NOT NULL
            GROUP BY c.edge_agent_id
          )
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
                'cctvTotal', COALESCE(ch.cctv_total, 0),
                'cctvOnline', COALESCE(ch.cctv_online, 0),
                'lastHeartbeatAt', ea.last_heartbeat_at::text
              )
              ORDER BY b.name, ea.created_at
            ),
            '[]'::jsonb
          ) AS "agentHealth"
          FROM ranked_agents ea
          JOIN branches b
            ON b.company_id = ea.company_id
           AND b.id = ea.branch_id
          LEFT JOIN camera_health ch
            ON ch.edge_agent_id = ea.id
          WHERE ea.rank = 1
        `,
        [tenant.companyId],
      )
      .then((result) => result.rows[0]?.agentHealth ?? []),
    pool
      .query<InventoryCategoryTracking>(
        `
          WITH item_stock AS (
            SELECT
              i.id,
              i.category_id,
              i.cost,
              COALESCE(SUM(s.quantity - s.reserved_quantity), 0) AS available_units,
              COALESCE(MAX(s.reorder_level), i.reorder_level) AS reorder_level
            FROM inventory_items i
            LEFT JOIN inventory_branch_stocks s
              ON s.company_id = i.company_id AND s.item_id = i.id
            WHERE i.company_id = $1
              AND i.active = true
              AND i.deleted_at IS NULL
            GROUP BY i.id, i.category_id, i.cost, i.reorder_level
          )
          SELECT
            c.id::text AS id,
            c.name,
            COUNT(item_stock.id)::int AS "itemCount",
            COALESCE(SUM(item_stock.available_units), 0)::float8 AS "availableUnits",
            COUNT(item_stock.id) FILTER (
              WHERE item_stock.available_units <= item_stock.reorder_level
            )::int AS "lowStockCount",
            COALESCE(
              SUM(GREATEST(item_stock.available_units, 0) * item_stock.cost),
              0
            )::float8 AS "stockValue"
          FROM inventory_categories c
          LEFT JOIN item_stock ON item_stock.category_id = c.id
          WHERE c.company_id = $1 AND c.active = true
          GROUP BY c.id, c.name
          ORDER BY "lowStockCount" DESC, "itemCount" DESC, c.name ASC
          LIMIT 8
        `,
        [tenant.companyId],
      )
      .then((result) => result.rows)
      .catch((inventoryError) => {
        console.warn(
          "Dashboard inventory tracking is unavailable:",
          inventoryError instanceof Error ? inventoryError.message : "Unknown error",
        );
        return [] as InventoryCategoryTracking[];
      }),
  ]);

  return { agentHealth: agents, inventoryTracking };
}
