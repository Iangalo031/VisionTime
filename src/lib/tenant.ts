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

export function canAccessBranch(
  scope: PermissionScope | undefined,
  branchId: string,
) {
  return Boolean(
    scope && (scope.companyWide || scope.branchIds.includes(branchId)),
  );
}
