import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  employmentStatuses,
  parseEmployeePayload,
  salaryColumns,
} from "@/lib/employee-validation";
import { pool } from "@/lib/postgres";
import { privateResponseCache } from "@/lib/private-response-cache";
import {
  canAccessBranch,
  getTenantAuthorizationContext,
  type PermissionScope,
} from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function unionScopes(scopes: Array<PermissionScope | undefined>) {
  return {
    companyWide: scopes.some((scope) => scope?.companyWide),
    branchIds: [...new Set(scopes.flatMap((scope) => scope?.branchIds ?? []))],
  };
}

async function requestContext(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;

  const access = await getTenantAuthorizationContext(session.user.id);
  if (!access) return null;

  return {
    session,
    tenant: access.tenant,
    authorization: access.authorization,
  };
}

export async function GET(request: Request) {
  const context = await requestContext(request);

  if (!context) {
    return NextResponse.json(
      { ok: false, message: "Authentication is required." },
      { status: 401 },
    );
  }

  const { tenant, authorization } = context;
  const viewScope = authorization["employees.view"];

  if (!viewScope) {
    return NextResponse.json(
      { ok: false, message: "You do not have permission to view employees." },
      { status: 403 },
    );
  }

  const url = new URL(request.url);
  const search = (url.searchParams.get("search") ?? "").trim().slice(0, 80);
  const status = (url.searchParams.get("status") ?? "ALL").toUpperCase();
  const branchId = (url.searchParams.get("branchId") ?? "").trim();
  const requestedPage = Number(url.searchParams.get("page") ?? "1");
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const pageSize = 10;

  if (status !== "ALL" && !employmentStatuses.includes(status as never)) {
    return NextResponse.json(
      { ok: false, message: "The employment status filter is invalid." },
      { status: 400 },
    );
  }

  if (branchId && (!uuidPattern.test(branchId) || !canAccessBranch(viewScope, branchId))) {
    return NextResponse.json(
      { ok: false, message: "The branch filter is not available." },
      { status: 400 },
    );
  }

  const parameters: unknown[] = [tenant.companyId];
  const conditions = ["e.company_id = $1", "e.deleted_at IS NULL"];

  if (!viewScope.companyWide) {
    parameters.push(viewScope.branchIds);
    conditions.push(`e.branch_id = ANY($${parameters.length}::uuid[])`);
  }

  if (search) {
    parameters.push(`%${search}%`);
    const index = parameters.length;
    conditions.push(`(
      e.employee_number ILIKE $${index}
      OR e.first_name ILIKE $${index}
      OR e.middle_name ILIKE $${index}
      OR e.last_name ILIKE $${index}
      OR concat_ws(' ', e.first_name, e.middle_name, e.last_name) ILIKE $${index}
      OR e.position ILIKE $${index}
      OR e.department ILIKE $${index}
    )`);
  }

  if (status !== "ALL") {
    parameters.push(status);
    conditions.push(`e.employment_status = $${parameters.length}`);
  }

  if (branchId) {
    parameters.push(branchId);
    conditions.push(`e.branch_id = $${parameters.length}`);
  }

  const whereClause = conditions.join(" AND ");
  const salaryScope = authorization["payroll.view"];
  const salaryCompanyWide = salaryScope?.companyWide ?? false;
  const salaryBranchIds = salaryScope?.branchIds ?? [];

  const allEmployeeScopes = unionScopes([
    viewScope,
    authorization["employees.create"],
    authorization["employees.update"],
  ]);
  const branchParameters: unknown[] = [tenant.companyId];
  let branchCondition = "";

  if (!allEmployeeScopes.companyWide) {
    branchParameters.push(allEmployeeScopes.branchIds);
    branchCondition = "AND id = ANY($2::uuid[])";
  }

  try {
    // Counting/filter branches are independent. Run them together so the
    // employee directory pays one fewer cross-region query wait on load.
    const [countResult, branchesResult] = await Promise.all([
      pool.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM employees e WHERE ${whereClause}`,
        parameters,
      ),
      pool.query(
        `
          SELECT id::text AS id, name, branch_code AS code
          FROM branches
          WHERE company_id = $1
            AND status = 'ACTIVE'
            AND deleted_at IS NULL
            ${branchCondition}
          ORDER BY name ASC
        `,
        branchParameters,
      ),
    ]);
    const total = Number(countResult.rows[0]?.count ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);

    const listParameters = [
      ...parameters,
      salaryCompanyWide,
      salaryBranchIds,
      pageSize,
      (safePage - 1) * pageSize,
    ];
    const salaryCompanyWideIndex = parameters.length + 1;
    const salaryBranchesIndex = parameters.length + 2;
    const limitIndex = parameters.length + 3;
    const offsetIndex = parameters.length + 4;

    const employeesResult = await pool.query(
      `
        SELECT
          e.id::text AS "id",
          e.branch_id::text AS "branchId",
          b.name AS "branchName",
          b.branch_code AS "branchCode",
          e.employee_number AS "employeeNumber",
          e.first_name AS "firstName",
          e.middle_name AS "middleName",
          e.last_name AS "lastName",
          e.email,
          e.phone,
          e.address,
          e.birth_date::text AS "birthDate",
          e.position,
          e.department,
          e.date_hired::text AS "dateHired",
          e.employment_status AS "employmentStatus",
          e.employment_type AS "employmentType",
          e.recognition_enabled AS "recognitionEnabled",
          e.created_at::text AS "createdAt",
          salary.salary_type AS "salaryType",
          salary.rate::text AS "salaryRate",
          salary.effective_from::text AS "salaryEffectiveFrom"
        FROM employees e
        JOIN branches b
          ON b.company_id = e.company_id
         AND b.id = e.branch_id
        LEFT JOIN LATERAL (
          SELECT
            sh.salary_type,
            CASE sh.salary_type
              WHEN 'DAILY' THEN sh.daily_rate
              WHEN 'HOURLY' THEN sh.hourly_rate
              WHEN 'MONTHLY' THEN sh.monthly_salary
            END AS rate,
            sh.effective_from
          FROM salary_history sh
          WHERE sh.company_id = e.company_id
            AND sh.employee_id = e.id
            AND sh.effective_from <= current_date
            AND (sh.effective_to IS NULL OR sh.effective_to >= current_date)
            AND (
              $${salaryCompanyWideIndex}::boolean
              OR e.branch_id = ANY($${salaryBranchesIndex}::uuid[])
            )
          ORDER BY sh.effective_from DESC
          LIMIT 1
        ) salary ON true
        WHERE ${whereClause}
        ORDER BY e.created_at DESC, e.last_name ASC, e.first_name ASC
        LIMIT $${limitIndex}
        OFFSET $${offsetIndex}
      `,
      listParameters,
    );

    return NextResponse.json({
      ok: true,
      employees: employeesResult.rows,
      branches: branchesResult.rows,
      pagination: { page: safePage, pageSize, total, totalPages },
      capabilities: {
        create: Boolean(authorization["employees.create"]),
        update: Boolean(authorization["employees.update"]),
        delete: Boolean(authorization["employees.delete"]),
        viewSalary: Boolean(authorization["payroll.view"]),
        manageSalary: Boolean(authorization["payroll.create"]),
      },
      scopes: {
        view: viewScope,
        create: authorization["employees.create"] ?? null,
        update: authorization["employees.update"] ?? null,
        delete: authorization["employees.delete"] ?? null,
        salary: authorization["payroll.create"] ?? null,
      },
    }, { headers: privateResponseCache(15) });
  } catch (error) {
    console.error(
      "Employee list failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );
    return NextResponse.json(
      { ok: false, message: "Unable to load employees." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const context = await requestContext(request);

  if (!context) {
    return NextResponse.json(
      { ok: false, message: "Authentication is required." },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, message: "The employee form data is invalid." },
      { status: 400 },
    );
  }

  const parsed = parseEmployeePayload(body);
  if (!parsed.ok) {
    return NextResponse.json(
      { ok: false, message: parsed.message },
      { status: 400 },
    );
  }

  const { tenant, authorization } = context;
  const createScope = authorization["employees.create"];

  if (!canAccessBranch(createScope, parsed.data.branchId)) {
    return NextResponse.json(
      { ok: false, message: "You cannot create employees in this branch." },
      { status: 403 },
    );
  }

  if (
    parsed.data.salary &&
    !canAccessBranch(authorization["payroll.create"], parsed.data.branchId)
  ) {
    return NextResponse.json(
      { ok: false, message: "You cannot create salary profiles in this branch." },
      { status: 403 },
    );
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const branchResult = await client.query(
      `
        SELECT id
        FROM branches
        WHERE company_id = $1
          AND id = $2
          AND status = 'ACTIVE'
          AND deleted_at IS NULL
      `,
      [tenant.companyId, parsed.data.branchId],
    );

    if (!branchResult.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "The selected branch is unavailable." },
        { status: 400 },
      );
    }

    const employeeResult = await client.query<{ id: string }>(
      `
        INSERT INTO employees (
          company_id, branch_id, employee_number,
          first_name, middle_name, last_name,
          email, phone, address, birth_date,
          position, department, date_hired,
          employment_status, employment_type, recognition_enabled
        )
        VALUES (
          $1, $2, $3,
          $4, NULLIF($5, ''), $6,
          NULLIF($7, ''), NULLIF($8, ''), NULLIF($9, ''), $10,
          $11, NULLIF($12, ''), $13,
          $14, $15, false
        )
        RETURNING id
      `,
      [
        tenant.companyId,
        parsed.data.branchId,
        parsed.data.employeeNumber,
        parsed.data.firstName,
        parsed.data.middleName,
        parsed.data.lastName,
        parsed.data.email,
        parsed.data.phone,
        parsed.data.address,
        parsed.data.birthDate,
        parsed.data.position,
        parsed.data.department,
        parsed.data.dateHired,
        parsed.data.employmentStatus,
        parsed.data.employmentType,
      ],
    );
    const employeeId = employeeResult.rows[0].id;

    if (parsed.data.salary) {
      const rates = salaryColumns(parsed.data.salary.type, parsed.data.salary.rate);
      await client.query(
        `
          INSERT INTO salary_history (
            company_id, employee_id, salary_type,
            daily_rate, hourly_rate, monthly_salary,
            effective_from, created_by_user_id
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `,
        [
          tenant.companyId,
          employeeId,
          parsed.data.salary.type,
          rates.dailyRate,
          rates.hourlyRate,
          rates.monthlySalary,
          parsed.data.salary.effectiveFrom,
          tenant.userId,
        ],
      );
    }

    await client.query(
      `
        INSERT INTO audit_logs (
          company_id, actor_user_id, action, entity_type, entity_id, metadata
        )
        VALUES (
          $1, $2, 'employee.created', 'employee', $3,
          jsonb_build_object(
            'employeeNumber', $4::text,
            'branchId', $5::text,
            'salaryProfileCreated', $6::boolean
          )
        )
      `,
      [
        tenant.companyId,
        tenant.userId,
        employeeId,
        parsed.data.employeeNumber,
        parsed.data.branchId,
        Boolean(parsed.data.salary),
      ],
    );

    await client.query("COMMIT");
    return NextResponse.json({ ok: true, employeeId }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error(
      "Employee creation failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      return NextResponse.json(
        { ok: false, message: "That employee number is already in use." },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { ok: false, message: "Unable to create the employee." },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}
