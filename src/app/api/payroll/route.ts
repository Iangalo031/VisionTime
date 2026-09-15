import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  calculateEmployeePayroll,
  parsePayrollRules,
  payrollFrequencies,
  replaceCalculatedPayroll,
  type PayrollFrequency,
} from "@/lib/payroll";
import { pool } from "@/lib/postgres";
import { getCompanyEmailStatus } from "@/lib/payslip-email";
import {
  canAccessBranch,
  getAuthorizationMap,
  getTenantContext,
  type PermissionScope,
} from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function dayCount(start: string, end: string) {
  return Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}

function unionScopes(scopes: Array<PermissionScope | undefined>): PermissionScope {
  return {
    companyWide: scopes.some((scope) => scope?.companyWide),
    branchIds: [...new Set(scopes.flatMap((scope) => scope?.branchIds ?? []))],
  };
}

async function requestContext(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return null;
  return { tenant, authorization: await getAuthorizationMap(tenant) };
}

export async function GET(request: Request) {
  const context = await requestContext(request);
  if (!context) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const { tenant, authorization } = context;
  const viewScope = authorization["payroll.view"];
  if (!viewScope) return NextResponse.json({ ok: false, message: "You cannot view payroll." }, { status: 403 });

  const url = new URL(request.url);
  const periodId = url.searchParams.get("periodId") ?? "";
  if (periodId && !uuidPattern.test(periodId)) {
    return NextResponse.json({ ok: false, message: "Invalid payroll period." }, { status: 400 });
  }

  const periodParameters: unknown[] = [tenant.companyId];
  let periodScope = "";
  if (!viewScope.companyWide) {
    periodParameters.push(viewScope.branchIds);
    periodScope = `AND (pp.branch_id = ANY($2::uuid[]) OR EXISTS (
      SELECT 1 FROM payroll_records scoped_record
      WHERE scoped_record.company_id = pp.company_id AND scoped_record.payroll_period_id = pp.id
        AND scoped_record.branch_id = ANY($2::uuid[])
    ))`;
  }

  try {
    const periodsResult = await pool.query(
      `SELECT pp.id::text AS id, pp.name, pp.branch_id::text AS "branchId",
              b.name AS "branchName", pp.period_start::text AS "periodStart",
              pp.period_end::text AS "periodEnd", pp.pay_date::text AS "payDate",
              pp.pay_frequency AS "payFrequency", pp.status, pp.notes,
              pp.rules_snapshot AS "rulesSnapshot", pp.submitted_at::text AS "submittedAt",
              pp.approved_at::text AS "approvedAt", pp.paid_at::text AS "paidAt",
              pp.locked_at::text AS "lockedAt", pp.created_at::text AS "createdAt",
              count(pr.id)::int AS "employeeCount",
              COALESCE(sum(pr.gross_pay), 0)::float8 AS "grossPay",
              COALESCE(sum(pr.total_deductions), 0)::float8 AS "totalDeductions",
              COALESCE(sum(pr.net_pay), 0)::float8 AS "netPay",
              COALESCE(sum(pr.incomplete_days), 0)::int AS "incompleteDays"
       FROM payroll_periods pp
       LEFT JOIN branches b ON b.company_id = pp.company_id AND b.id = pp.branch_id
       LEFT JOIN payroll_records pr ON pr.company_id = pp.company_id AND pr.payroll_period_id = pp.id
         ${viewScope.companyWide ? "" : "AND pr.branch_id = ANY($2::uuid[])"}
       WHERE pp.company_id = $1 ${periodScope}
       GROUP BY pp.id, b.name ORDER BY pp.period_end DESC, pp.created_at DESC LIMIT 60`,
      periodParameters,
    );
    const periods = periodsResult.rows as Array<{ id: string }>;
    const selectedPeriodId = periods.some((period) => period.id === periodId) ? periodId : periods[0]?.id ?? "";

    const recordParameters: unknown[] = [tenant.companyId, selectedPeriodId || null];
    let recordScope = "";
    if (!viewScope.companyWide) {
      recordParameters.push(viewScope.branchIds);
      recordScope = `AND pr.branch_id = ANY($3::uuid[])`;
    }
    const recordsResult = selectedPeriodId ? await pool.query(
      `SELECT pr.id::text AS id, pr.employee_id::text AS "employeeId",
              pr.branch_id::text AS "branchId", b.name AS "branchName",
              e.employee_number AS "employeeNumber",
              concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName",
              e.position, sh.salary_type AS "salaryType",
              pr.days_worked::float8 AS "daysWorked", pr.paid_leave_days::float8 AS "paidLeaveDays",
              pr.hours_worked::float8 AS "hoursWorked", pr.overtime_hours::float8 AS "overtimeHours",
              pr.late_minutes AS "lateMinutes", pr.undertime_minutes AS "undertimeMinutes",
              pr.absent_days::float8 AS "absentDays", pr.incomplete_days AS "incompleteDays",
              pr.basic_pay::float8 AS "basicPay", pr.gross_pay::float8 AS "grossPay",
              pr.total_deductions::float8 AS "totalDeductions", pr.net_pay::float8 AS "netPay",
              e.email AS "employeeEmail", pr.payslip_email_status AS "payslipEmailStatus",
              pr.payslip_email_to AS "payslipEmailTo", pr.payslip_email_sent_at::text AS "payslipEmailSentAt",
              pr.payslip_email_error AS "payslipEmailError", pr.payslip_email_send_count AS "payslipEmailSendCount",
              pr.attendance_snapshot AS "attendanceSnapshot", pr.calculation_snapshot AS "calculationSnapshot",
              COALESCE(items.items, '[]'::json) AS items
       FROM payroll_records pr
       JOIN employees e ON e.company_id = pr.company_id AND e.id = pr.employee_id
       JOIN branches b ON b.company_id = pr.company_id AND b.id = pr.branch_id
       JOIN salary_history sh ON sh.company_id = pr.company_id AND sh.id = pr.salary_history_id
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'id', pi.id::text, 'type', pi.item_type, 'code', pi.code, 'description', pi.description,
           'quantity', pi.quantity::float8, 'rate', pi.rate::float8, 'amount', pi.amount::float8,
           'source', pi.source, 'editable', pi.editable
         ) ORDER BY pi.item_type DESC, pi.sort_order, pi.created_at) AS items
         FROM payroll_items pi WHERE pi.company_id = pr.company_id AND pi.payroll_record_id = pr.id
       ) items ON true
       WHERE pr.company_id = $1 AND pr.payroll_period_id = $2 ${recordScope}
       ORDER BY e.last_name, e.first_name`,
      recordParameters,
    ) : { rows: [] };

    const rosterScope = unionScopes([viewScope, authorization["payroll.create"], authorization["payroll.approve"]]);
    const rosterParameters: unknown[] = [tenant.companyId];
    let rosterCondition = "";
    if (!rosterScope.companyWide) {
      rosterParameters.push(rosterScope.branchIds);
      rosterCondition = `AND e.branch_id = ANY($2::uuid[])`;
    }
    const [employeesResult, branchesResult, settingsResult, emailSettings] = await Promise.all([
      pool.query(
        `SELECT e.id::text AS id, e.employee_number AS "employeeNumber",
                concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS name,
                e.branch_id::text AS "branchId", b.name AS "branchName",
                salary.salary_type AS "salaryType", salary.rate::float8 AS rate
         FROM employees e
         JOIN branches b ON b.company_id = e.company_id AND b.id = e.branch_id
         LEFT JOIN LATERAL (
           SELECT sh.salary_type, COALESCE(sh.daily_rate, sh.hourly_rate, sh.monthly_salary) AS rate
           FROM salary_history sh WHERE sh.company_id = e.company_id AND sh.employee_id = e.id
           ORDER BY sh.effective_from DESC LIMIT 1
         ) salary ON true
         WHERE e.company_id = $1 AND e.deleted_at IS NULL
           AND e.employment_status IN ('PROBATIONARY','REGULAR') ${rosterCondition}
         ORDER BY e.last_name, e.first_name`,
        rosterParameters,
      ),
      pool.query(
        `SELECT b.id::text AS id, b.name, b.branch_code AS code
         FROM branches b WHERE b.company_id = $1 AND b.status = 'ACTIVE' AND b.deleted_at IS NULL
         ${rosterScope.companyWide ? "" : "AND b.id = ANY($2::uuid[])"} ORDER BY b.name`,
        rosterScope.companyWide ? [tenant.companyId] : [tenant.companyId, rosterScope.branchIds],
      ),
      pool.query<{ payrollSettings: unknown }>(
        `SELECT payroll_settings AS "payrollSettings" FROM companies WHERE id = $1`,
        [tenant.companyId],
      ),
      getCompanyEmailStatus(tenant.companyId),
    ]);

    return NextResponse.json({
      ok: true,
      currency: tenant.companyCurrency,
      periods,
      selectedPeriodId,
      records: recordsResult.rows,
      employees: employeesResult.rows,
      branches: branchesResult.rows,
      settings: parsePayrollRules(settingsResult.rows[0]?.payrollSettings),
      emailSettings,
      capabilities: {
        create: Boolean(authorization["payroll.create"]),
        approve: Boolean(authorization["payroll.approve"]),
        manageSettings: Boolean(authorization["payroll.approve"]?.companyWide),
      },
      scopes: {
        create: authorization["payroll.create"] ?? null,
        approve: authorization["payroll.approve"] ?? null,
      },
    }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Payroll load failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load payroll. Run the Phase 8 and Phase 8.1 SQL migrations first." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const context = await requestContext(request);
  if (!context) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const { tenant, authorization } = context;
  const createScope = authorization["payroll.create"];
  if (!createScope) return NextResponse.json({ ok: false, message: "You cannot create payroll periods." }, { status: 403 });

  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid payroll period." }, { status: 400 });
  }
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
  const periodStart = typeof body.periodStart === "string" ? body.periodStart : "";
  const periodEnd = typeof body.periodEnd === "string" ? body.periodEnd : "";
  const payDate = typeof body.payDate === "string" ? body.payDate : "";
  const branchId = typeof body.branchId === "string" ? body.branchId : "";
  const frequency = typeof body.payFrequency === "string" ? body.payFrequency as PayrollFrequency : "SEMIMONTHLY";
  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 1000) : "";
  const employeeIds = Array.isArray(body.employeeIds)
    ? [...new Set(body.employeeIds.filter((id): id is string => typeof id === "string" && uuidPattern.test(id)))].slice(0, 250)
    : [];
  const currentDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: tenant.companyTimezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  if (name.length < 3 || !validDate(periodStart) || !validDate(periodEnd) || !validDate(payDate) ||
      periodStart > periodEnd || payDate < periodEnd || dayCount(periodStart, periodEnd) > 62 || !payrollFrequencies.includes(frequency)) {
    return NextResponse.json({ ok: false, message: "Enter a name, valid dates (maximum 62 days), and pay frequency." }, { status: 400 });
  }
  if (periodEnd > currentDate) {
    return NextResponse.json({ ok: false, message: "Payroll cannot include future attendance dates." }, { status: 400 });
  }
  if (branchId && (!uuidPattern.test(branchId) || !canAccessBranch(createScope, branchId))) {
    return NextResponse.json({ ok: false, message: "The selected branch is outside your payroll scope." }, { status: 403 });
  }
  if (!branchId && !createScope.companyWide) {
    return NextResponse.json({ ok: false, message: "Select a branch for this payroll period." }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const settingsResult = await client.query<{ payrollSettings: unknown }>(
      `SELECT payroll_settings AS "payrollSettings" FROM companies WHERE id = $1 FOR SHARE`, [tenant.companyId],
    );
    const rules = parsePayrollRules(settingsResult.rows[0]?.payrollSettings);
    const employeeParameters: unknown[] = [tenant.companyId, periodStart, periodEnd];
    const employeeConditions = [
      "e.company_id = $1", "e.deleted_at IS NULL", "e.employment_status IN ('PROBATIONARY','REGULAR')",
      `EXISTS (SELECT 1 FROM salary_history sh WHERE sh.company_id = e.company_id AND sh.employee_id = e.id
        AND sh.effective_from <= $3::date AND (sh.effective_to IS NULL OR sh.effective_to >= $2::date))`,
    ];
    if (branchId) {
      employeeParameters.push(branchId);
      employeeConditions.push(`e.branch_id = $${employeeParameters.length}`);
    } else if (!createScope.companyWide) {
      employeeParameters.push(createScope.branchIds);
      employeeConditions.push(`e.branch_id = ANY($${employeeParameters.length}::uuid[])`);
    }
    if (employeeIds.length) {
      employeeParameters.push(employeeIds);
      employeeConditions.push(`e.id = ANY($${employeeParameters.length}::uuid[])`);
    }
    const employeesResult = await client.query<{ id: string }>(
      `SELECT e.id::text AS id FROM employees e WHERE ${employeeConditions.join(" AND ")} ORDER BY e.id FOR SHARE`,
      employeeParameters,
    );
    if (!employeesResult.rowCount || (employeeIds.length && employeesResult.rowCount !== employeeIds.length)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Select active employees with salary profiles effective in this period." }, { status: 400 });
    }
    const duplicate = await client.query(
      `SELECT id FROM payroll_periods WHERE company_id = $1
       AND branch_id IS NOT DISTINCT FROM $2::uuid AND period_start = $3::date AND period_end = $4::date LIMIT 1`,
      [tenant.companyId, branchId || null, periodStart, periodEnd],
    );
    if (duplicate.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "A payroll period already exists for the same branch and dates." }, { status: 409 });
    }
    const periodResult = await client.query<{ id: string }>(
      `INSERT INTO payroll_periods (company_id, branch_id, name, period_start, period_end, pay_date,
         pay_frequency, status, rules_snapshot, notes, created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'CALCULATING',$8::jsonb,NULLIF($9,''),$10)
       RETURNING id::text AS id`,
      [tenant.companyId, branchId || null, name, periodStart, periodEnd, payDate, frequency,
        JSON.stringify(rules), notes, tenant.userId],
    );
    const payrollPeriodId = periodResult.rows[0].id;
    for (const employee of employeesResult.rows) {
      const calculation = await calculateEmployeePayroll(client, {
        companyId: tenant.companyId, employeeId: employee.id, periodStart, periodEnd, frequency, rules,
      });
      const recordResult = await client.query<{ id: string }>(
        `INSERT INTO payroll_records (company_id, payroll_period_id, employee_id, salary_history_id,
           branch_id, attendance_snapshot, calculation_snapshot)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb) RETURNING id::text AS id`,
        [tenant.companyId, payrollPeriodId, employee.id, calculation.salaryHistoryId, calculation.branchId,
          JSON.stringify(calculation.attendanceSnapshot), JSON.stringify(calculation.calculationSnapshot)],
      );
      await replaceCalculatedPayroll(client, { companyId: tenant.companyId, recordId: recordResult.rows[0].id, calculation });
    }
    await client.query(`UPDATE payroll_periods SET status = 'DRAFT' WHERE company_id = $1 AND id = $2`, [tenant.companyId, payrollPeriodId]);
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,'payroll.period_created','payroll_period',$3,
         jsonb_build_object('name',$4::text,'employeeCount',$5::int,'periodStart',$6::text,'periodEnd',$7::text))`,
      [tenant.companyId, tenant.userId, payrollPeriodId, name, employeesResult.rowCount, periodStart, periodEnd],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, payrollPeriodId });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Payroll period creation failed:", error instanceof Error ? error.message : "Unknown error");
    const message = error instanceof Error && error.message.startsWith("This employee")
      ? error.message : "Unable to create the payroll period.";
    return NextResponse.json({ ok: false, message }, { status: 500 });
  } finally {
    client.release();
  }
}
