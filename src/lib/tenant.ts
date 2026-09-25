import { pool } from "@/lib/postgres";

export type TenantContext = {
  userId: string;
  companyId: string;
  companyName: string;
  companyTimezone: string;
  companyCurrency: string;
  roleName: string;
};

export type PermissionScope = {
  companyWide: boolean;
  branchIds: string[];
};

export type AuthorizationMap = Record<string, PermissionScope>;

type TenantAuthorizationRow = {
  userId: string;
  companyId: string;
  companyName: string;
  companyTimezone: string;
  companyCurrency: string;
  roleName: string;
  authorization: AuthorizationMap | null;
};

export async function getTenantContext(
  authUserId: string,
): Promise<TenantContext | null> {
  const result = await pool.query<TenantContext>(
    `
      SELECT
        u.id::text AS "userId",
        c.id::text AS "companyId",
        c.name AS "companyName",
        c.timezone AS "companyTimezone",
        c.currency AS "companyCurrency",
        COALESCE(r.name, 'Member') AS "roleName"
      FROM users u
      JOIN companies c
        ON c.id = u.company_id
       AND c.deleted_at IS NULL
      LEFT JOIN user_roles ur
        ON ur.company_id = u.company_id
       AND ur.user_id = u.id
       AND ur.branch_id IS NULL
      LEFT JOIN roles r
        ON r.id = ur.role_id
       AND r.company_id = u.company_id
      WHERE u.auth_provider = 'better-auth'
        AND u.auth_subject = $1
        AND u.status = 'ACTIVE'
        AND u.deleted_at IS NULL
      ORDER BY r.is_system_role DESC, r.name ASC
      LIMIT 1
    `,
    [authUserId],
  );

  return result.rows[0] ?? null;
}

export async function getAuthorizationMap(
  tenant: Pick<TenantContext, "userId" | "companyId">,
): Promise<AuthorizationMap> {
  const result = await pool.query<{
    permissionCode: string;
    companyWide: boolean;
    branchIds: string[] | null;
  }>(
    `
      SELECT
        rp.permission_code AS "permissionCode",
        bool_or(ur.branch_id IS NULL) AS "companyWide",
        array_remove(
          array_agg(DISTINCT ur.branch_id::text),
          NULL
        ) AS "branchIds"
      FROM user_roles ur
      JOIN role_permissions rp
        ON rp.role_id = ur.role_id
      WHERE ur.company_id = $1
        AND ur.user_id = $2
      GROUP BY rp.permission_code
    `,
    [tenant.companyId, tenant.userId],
  );

  return Object.fromEntries(
    result.rows.map((row) => [
      row.permissionCode,
      {
        companyWide: row.companyWide,
        branchIds: row.branchIds ?? [],
      },
    ]),
  );
}

/**
 * Resolves the active company and its permission map in one database query.
 * API handlers commonly need both values, so this avoids one cross-region
 * round trip per read without relaxing tenant or permission checks.
 */
export async function getTenantAuthorizationContext(
  authUserId: string,
): Promise<{ tenant: TenantContext; authorization: AuthorizationMap } | null> {
  const result = await pool.query<TenantAuthorizationRow>(
    `
      WITH tenant AS (
        SELECT
          u.id AS user_id,
          c.id AS company_id,
          c.name AS company_name,
          c.timezone AS company_timezone,
          c.currency AS company_currency,
          COALESCE(r.name, 'Member') AS role_name
        FROM users u
        JOIN companies c
          ON c.id = u.company_id
         AND c.deleted_at IS NULL
        LEFT JOIN user_roles ur
          ON ur.company_id = u.company_id
         AND ur.user_id = u.id
         AND ur.branch_id IS NULL
        LEFT JOIN roles r
          ON r.id = ur.role_id
         AND r.company_id = u.company_id
        WHERE u.auth_provider = 'better-auth'
          AND u.auth_subject = $1
          AND u.status = 'ACTIVE'
          AND u.deleted_at IS NULL
        ORDER BY r.is_system_role DESC NULLS LAST, r.name ASC
        LIMIT 1
      ),
      permission_rows AS (
        SELECT
          rp.permission_code AS permission_code,
          bool_or(ur.branch_id IS NULL) AS company_wide,
          array_remove(
            array_agg(DISTINCT ur.branch_id::text),
            NULL
          ) AS branch_ids
        FROM user_roles ur
        JOIN role_permissions rp
          ON rp.role_id = ur.role_id
        JOIN tenant t
          ON t.company_id = ur.company_id
         AND t.user_id = ur.user_id
        GROUP BY rp.permission_code
      )
      SELECT
        t.user_id::text AS "userId",
        t.company_id::text AS "companyId",
        t.company_name AS "companyName",
        t.company_timezone AS "companyTimezone",
        t.company_currency AS "companyCurrency",
        t.role_name AS "roleName",
        COALESCE(
          jsonb_object_agg(
            p.permission_code,
            jsonb_build_object(
              'companyWide', p.company_wide,
              'branchIds', COALESCE(to_jsonb(p.branch_ids), '[]'::jsonb)
            )
          ) FILTER (WHERE p.permission_code IS NOT NULL),
          '{}'::jsonb
        ) AS authorization
      FROM tenant t
      LEFT JOIN permission_rows p ON true
      GROUP BY
        t.user_id,
        t.company_id,
        t.company_name,
        t.company_timezone,
        t.company_currency,
        t.role_name
    `,
    [authUserId],
  );

  const row = result.rows[0];
  if (!row) return null;

  return {
    tenant: {
      userId: row.userId,
      companyId: row.companyId,
      companyName: row.companyName,
      companyTimezone: row.companyTimezone,
      companyCurrency: row.companyCurrency,
      roleName: row.roleName,
    },
    authorization: row.authorization ?? {},
  };
}

export function canAccessBranch(
  scope: PermissionScope | undefined,
  branchId: string,
) {
  return Boolean(
    scope && (scope.companyWide || scope.branchIds.includes(branchId)),
  );
}
