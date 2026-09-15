import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { parseEmployeePayload, salaryColumns } from "@/lib/employee-validation";
import { pool } from "@/lib/postgres";
import {
  canAccessBranch,
  getAuthorizationMap,
  getTenantContext,
} from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function requestContext(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;

  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return null;

  return {
    tenant,
    authorization: await getAuthorizationMap(tenant),
  };
}

export async function PATCH(
  request: Request,
  routeContext: { params: Promise<{ employeeId: string }> },
) {
  const context = await requestContext(request);
  if (!context) {
    return NextResponse.json(
      { ok: false, message: "Authentication is required." },
      { status: 401 },
    );
  }

  const { employeeId } = await routeContext.params;
  if (!uuidPattern.test(employeeId)) {
    return NextResponse.json(
      { ok: false, message: "The employee identifier is invalid." },
      { status: 400 },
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
  const updateScope = authorization["employees.update"];
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const existingResult = await client.query<{
      branchId: string;
      employeeNumber: string;
    }>(
      `
        SELECT
          branch_id::text AS "branchId",
          employee_number AS "employeeNumber"
        FROM employees
        WHERE company_id = $1
          AND id = $2
          AND deleted_at IS NULL
        FOR UPDATE
      `,
      [tenant.companyId, employeeId],
    );
    const existing = existingResult.rows[0];

    if (!existing) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "Employee not found." },
        { status: 404 },
      );
    }

    if (
      !canAccessBranch(updateScope, existing.branchId) ||
      !canAccessBranch(updateScope, parsed.data.branchId)
    ) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "You cannot update this employee or branch." },
        { status: 403 },
      );
    }

    if (
      parsed.data.salary &&
      !canAccessBranch(authorization["payroll.create"], parsed.data.branchId)
    ) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "You cannot create salary profiles in this branch." },
        { status: 403 },
      );
    }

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

    await client.query(
      `
        UPDATE employees
        SET
          branch_id = $3,
          employee_number = $4,
          first_name = $5,
          middle_name = NULLIF($6, ''),
          last_name = $7,
          email = NULLIF($8, ''),
          phone = NULLIF($9, ''),
          address = NULLIF($10, ''),
          birth_date = $11,
          position = $12,
          department = NULLIF($13, ''),
          date_hired = $14,
          employment_status = $15,
          employment_type = $16
        WHERE company_id = $1
          AND id = $2
          AND deleted_at IS NULL
      `,
      [
        tenant.companyId,
        employeeId,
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

    if (parsed.data.salary) {
      const latestSalaryResult = await client.query<{ effectiveFrom: string }>(
        `
          SELECT effective_from::text AS "effectiveFrom"
          FROM salary_history
          WHERE company_id = $1
            AND employee_id = $2
          ORDER BY effective_from DESC
          LIMIT 1
          FOR UPDATE
        `,
        [tenant.companyId, employeeId],
      );
      const latestEffectiveFrom = latestSalaryResult.rows[0]?.effectiveFrom;

      if (
        latestEffectiveFrom &&
        parsed.data.salary.effectiveFrom <= latestEffectiveFrom
      ) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          {
            ok: false,
            message: `New salary date must be after ${latestEffectiveFrom}.`,
          },
          { status: 409 },
        );
      }

      await client.query(
        `
          UPDATE salary_history
          SET effective_to = $3::date - 1
          WHERE company_id = $1
            AND employee_id = $2
            AND effective_to IS NULL
        `,
        [tenant.companyId, employeeId, parsed.data.salary.effectiveFrom],
      );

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
          $1, $2, 'employee.updated', 'employee', $3,
          jsonb_build_object(
            'employeeNumber', $4::text,
            'previousEmployeeNumber', $5::text,
            'branchId', $6::text,
            'salaryProfileCreated', $7::boolean
          )
        )
      `,
      [
        tenant.companyId,
        tenant.userId,
        employeeId,
        parsed.data.employeeNumber,
        existing.employeeNumber,
        parsed.data.branchId,
        Boolean(parsed.data.salary),
      ],
    );

    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error(
      "Employee update failed:",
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
      { ok: false, message: "Unable to update the employee." },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}

export async function DELETE(
  request: Request,
  routeContext: { params: Promise<{ employeeId: string }> },
) {
  const context = await requestContext(request);
  if (!context) {
    return NextResponse.json(
      { ok: false, message: "Authentication is required." },
      { status: 401 },
    );
  }

  const { employeeId } = await routeContext.params;
  if (!uuidPattern.test(employeeId)) {
    return NextResponse.json(
      { ok: false, message: "The employee identifier is invalid." },
      { status: 400 },
    );
  }

  const { tenant, authorization } = context;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const existingResult = await client.query<{
      branchId: string;
      employeeNumber: string;
    }>(
      `
        SELECT
          branch_id::text AS "branchId",
          employee_number AS "employeeNumber"
        FROM employees
        WHERE company_id = $1
          AND id = $2
          AND deleted_at IS NULL
        FOR UPDATE
      `,
      [tenant.companyId, employeeId],
    );
    const existing = existingResult.rows[0];

    if (!existing) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "Employee not found." },
        { status: 404 },
      );
    }

    if (!canAccessBranch(authorization["employees.delete"], existing.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { ok: false, message: "You cannot deactivate this employee." },
        { status: 403 },
      );
    }

    await client.query(
      `
        UPDATE employees
        SET
          employment_status = 'INACTIVE',
          recognition_enabled = false,
          deleted_at = now()
        WHERE company_id = $1
          AND id = $2
      `,
      [tenant.companyId, employeeId],
    );

    await client.query(
      `
        INSERT INTO audit_logs (
          company_id, actor_user_id, action, entity_type, entity_id, metadata
        )
        VALUES (
          $1, $2, 'employee.deactivated', 'employee', $3,
          jsonb_build_object('employeeNumber', $4::text)
        )
      `,
      [tenant.companyId, tenant.userId, employeeId, existing.employeeNumber],
    );

    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error(
      "Employee deactivation failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );
    return NextResponse.json(
      { ok: false, message: "Unable to deactivate the employee." },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}
