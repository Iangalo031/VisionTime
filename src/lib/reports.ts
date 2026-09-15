import { pool } from "@/lib/postgres";
import type { PermissionScope } from "@/lib/tenant";

export const REPORT_STATUSES = [
  "PRESENT", "ABSENT", "LATE", "LEAVE", "HOLIDAY", "REST_DAY", "INCOMPLETE",
] as const;
export const PAYROLL_STATUSES = [
  "DRAFT", "CALCULATING", "FOR_REVIEW", "APPROVED", "PAID", "LOCKED",
] as const;

export type ReportKind = "overview" | "attendance" | "payroll";
export type ReportFilters = {
  report: ReportKind;
  from: string;
  to: string;
  branchId: string;
  employeeId: string;
  department: string;
  employmentStatus: string;
  status: string;
  search: string;
  page: number;
  pageSize: number;
  sort: string;
  direction: "asc" | "desc";
};

export class ReportInputError extends Error {}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const employmentStatuses = new Set(["PROBATIONARY", "REGULAR", "INACTIVE", "RESIGNED", "TERMINATED"]);

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function addDays(value: string, amount: number) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function dateSpan(from: string, to: string) {
  return Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export function parseReportFilters(url: URL, today: string): ReportFilters {
  const reportValue = url.searchParams.get("report") ?? "overview";
  if (!new Set(["overview", "attendance", "payroll"]).has(reportValue)) {
    throw new ReportInputError("Invalid report type.");
  }
  const from = url.searchParams.get("from") ?? addDays(today, -29);
  const to = url.searchParams.get("to") ?? today;
  if (!validDate(from) || !validDate(to) || from > to || dateSpan(from, to) > 366) {
    throw new ReportInputError("Choose a valid date range of up to 366 days.");
  }
  const branchId = url.searchParams.get("branchId") ?? "";
  const employeeId = url.searchParams.get("employeeId") ?? "";
  if ((branchId && !uuidPattern.test(branchId)) || (employeeId && !uuidPattern.test(employeeId))) {
    throw new ReportInputError("Invalid branch or employee filter.");
  }
  const employmentStatus = (url.searchParams.get("employmentStatus") ?? "").toUpperCase();
  if (employmentStatus && !employmentStatuses.has(employmentStatus)) {
    throw new ReportInputError("Invalid employment status.");
  }
  const status = (url.searchParams.get("status") ?? "").toUpperCase();
  const validStatuses = reportValue === "payroll" ? PAYROLL_STATUSES : REPORT_STATUSES;
  if (status && !(validStatuses as readonly string[]).includes(status)) {
    throw new ReportInputError("Invalid report status.");
  }
  const page = Math.max(1, Math.min(100_000, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1));
  const pageSize = Math.max(10, Math.min(100, Number.parseInt(url.searchParams.get("pageSize") ?? "25", 10) || 25));
  const direction = url.searchParams.get("direction")?.toLowerCase() === "asc" ? "asc" : "desc";
  return {
    report: reportValue as ReportKind,
    from,
    to,
    branchId,
    employeeId,
    department: (url.searchParams.get("department") ?? "").trim().slice(0, 120),
    employmentStatus,
    status,
    search: (url.searchParams.get("search") ?? "").trim().slice(0, 120),
    page,
    pageSize,
    sort: (url.searchParams.get("sort") ?? "").trim(),
    direction,
  };
}

class SqlBuilder {
  values: unknown[];
  clauses: string[] = [];

  constructor(companyId: string, companyColumn: string) {
    this.values = [companyId];
    this.clauses.push(`${companyColumn} = $1`);
  }

  add(columnSql: string, value: unknown, cast = "") {
    this.values.push(value);
    this.clauses.push(`${columnSql} $${this.values.length}${cast}`);
  }

  param(value: unknown, cast = "") {
    this.values.push(value);
    return `$${this.values.length}${cast}`;
  }

  where() {
    return this.clauses.join(" AND ");
  }
}

function applyBranchScope(query: SqlBuilder, scope: PermissionScope, column: string) {
  if (!scope.companyWide) query.add(`${column} = ANY(`, scope.branchIds, "::uuid[])");
}

function applyEmployeeFilters(query: SqlBuilder, filters: ReportFilters, scope: PermissionScope, employeeAlias = "e", branchColumn = "e.branch_id") {
  applyBranchScope(query, scope, branchColumn);
  if (filters.branchId) query.add(`${branchColumn} =`, filters.branchId, "::uuid");
  if (filters.employeeId) query.add(`${employeeAlias}.id =`, filters.employeeId, "::uuid");
  if (filters.department) query.add(`COALESCE(${employeeAlias}.department, '') =`, filters.department);
  if (filters.employmentStatus) query.add(`${employeeAlias}.employment_status =`, filters.employmentStatus);
  if (filters.search) {
    const parameter = query.param(`%${filters.search}%`);
    query.clauses.push(`(${employeeAlias}.employee_number ILIKE ${parameter} OR concat_ws(' ', ${employeeAlias}.first_name, ${employeeAlias}.middle_name, ${employeeAlias}.last_name) ILIKE ${parameter})`);
  }
}

function pagination(filters: ReportFilters, total: number) {
  return {
    page: filters.page,
    pageSize: filters.pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / filters.pageSize)),
  };
}

export async function queryReportMetadata(companyId: string, scope: PermissionScope) {
  const branchValues: unknown[] = [companyId];
  const branchScope = scope.companyWide ? "" : "AND b.id = ANY($2::uuid[])";
  if (!scope.companyWide) branchValues.push(scope.branchIds);
  const employeeValues: unknown[] = [companyId];
  const employeeScope = scope.companyWide ? "" : "AND e.branch_id = ANY($2::uuid[])";
  if (!scope.companyWide) employeeValues.push(scope.branchIds);
  const [branches, employees, departments] = await Promise.all([
    pool.query(
      `SELECT b.id::text AS id, b.name, b.branch_code AS code
       FROM branches b WHERE b.company_id = $1 AND b.deleted_at IS NULL ${branchScope}
       ORDER BY b.name`,
      branchValues,
    ),
    pool.query(
      `SELECT e.id::text AS id, e.employee_number AS "employeeNumber",
              concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS name,
              e.branch_id::text AS "branchId"
       FROM employees e WHERE e.company_id = $1 AND e.deleted_at IS NULL ${employeeScope}
       ORDER BY e.last_name, e.first_name LIMIT 1000`,
      employeeValues,
    ),
    pool.query(
      `SELECT DISTINCT e.department FROM employees e
       WHERE e.company_id = $1 AND e.deleted_at IS NULL AND NULLIF(btrim(e.department), '') IS NOT NULL ${employeeScope}
       ORDER BY e.department`,
      employeeValues,
    ),
  ]);
  return {
    branches: branches.rows,
    employees: employees.rows,
    departments: departments.rows.map((row) => String(row.department)),
    employmentStatuses: [...employmentStatuses],
  };
}

export async function queryOverview(companyId: string, filters: ReportFilters, scope: PermissionScope, today: string) {
  const employeeQuery = new SqlBuilder(companyId, "e.company_id");
  employeeQuery.clauses.push("e.deleted_at IS NULL");
  applyEmployeeFilters(employeeQuery, filters, scope);

  const branchQuery = new SqlBuilder(companyId, "b.company_id");
  branchQuery.clauses.push("b.deleted_at IS NULL");
  applyBranchScope(branchQuery, scope, "b.id");
  if (filters.branchId) branchQuery.add("b.id =", filters.branchId, "::uuid");

  const cameraQuery = new SqlBuilder(companyId, "c.company_id");
  cameraQuery.clauses.push("c.deleted_at IS NULL");
  applyBranchScope(cameraQuery, scope, "c.branch_id");
  if (filters.branchId) cameraQuery.add("c.branch_id =", filters.branchId, "::uuid");

  const attendanceQuery = new SqlBuilder(companyId, "ad.company_id");
  attendanceQuery.clauses.push("e.deleted_at IS NULL");
  applyEmployeeFilters(attendanceQuery, filters, scope);
  attendanceQuery.add("ad.work_date >=", filters.from, "::date");
  attendanceQuery.add("ad.work_date <=", filters.to, "::date");

  const payrollQuery = new SqlBuilder(companyId, "pr.company_id");
  payrollQuery.clauses.push("e.deleted_at IS NULL");
  applyEmployeeFilters(payrollQuery, filters, scope, "e", "pr.branch_id");
  payrollQuery.add("pp.pay_date >=", filters.from, "::date");
  payrollQuery.add("pp.pay_date <=", filters.to, "::date");

  const todayQuery = new SqlBuilder(companyId, "ad.company_id");
  todayQuery.clauses.push("e.deleted_at IS NULL");
  applyEmployeeFilters(todayQuery, filters, scope);
  todayQuery.add("ad.work_date =", today, "::date");

  const currentPayrollQuery = new SqlBuilder(companyId, "pp.company_id");
  applyBranchScope(currentPayrollQuery, scope, "COALESCE(pp.branch_id, pr.branch_id)");
  if (filters.branchId) currentPayrollQuery.add("COALESCE(pp.branch_id, pr.branch_id) =", filters.branchId, "::uuid");

  const [employeeMetric, branchMetric, cameraMetric, todayMetric, currentPayroll, attendanceTrend, branchAttendance, payrollCosts, employeeDistribution] = await Promise.all([
    pool.query(`SELECT count(*)::int AS count FROM employees e WHERE ${employeeQuery.where()}`, employeeQuery.values),
    pool.query(`SELECT count(*)::int AS count FROM branches b WHERE ${branchQuery.where()}`, branchQuery.values),
    pool.query(
      `SELECT count(*) FILTER (WHERE c.status = 'ONLINE')::int AS online,
              count(*) FILTER (WHERE c.status <> 'ONLINE' AND c.status <> 'DISABLED')::int AS offline
       FROM cameras c WHERE ${cameraQuery.where()}`,
      cameraQuery.values,
    ),
    pool.query(
      `SELECT count(*) FILTER (WHERE ad.status IN ('PRESENT','LATE'))::int AS present,
              count(*) FILTER (WHERE ad.status = 'LATE')::int AS late,
              count(*) FILTER (WHERE ad.status = 'ABSENT')::int AS absent,
              COALESCE(sum(ad.overtime_minutes), 0)::int AS "overtimeMinutes"
       FROM attendance_days ad JOIN employees e ON e.company_id = ad.company_id AND e.id = ad.employee_id
       WHERE ${todayQuery.where()}`,
      todayQuery.values,
    ),
    pool.query(
      `SELECT pp.id::text AS id, pp.name, pp.status, pp.pay_date::text AS "payDate",
              COALESCE(sum(pr.net_pay), 0)::float8 AS "netPay"
       FROM payroll_periods pp LEFT JOIN payroll_records pr
         ON pr.company_id = pp.company_id AND pr.payroll_period_id = pp.id
       WHERE ${currentPayrollQuery.where()}
       GROUP BY pp.id ORDER BY pp.pay_date DESC, pp.created_at DESC LIMIT 1`,
      currentPayrollQuery.values,
    ),
    pool.query(
      `SELECT ad.work_date::text AS date,
              count(*) FILTER (WHERE ad.status IN ('PRESENT','LATE'))::int AS present,
              count(*) FILTER (WHERE ad.status = 'LATE')::int AS late,
              count(*) FILTER (WHERE ad.status = 'ABSENT')::int AS absent,
              COALESCE(sum(ad.overtime_minutes), 0)::int AS "overtimeMinutes",
              COALESCE(sum(ad.undertime_minutes), 0)::int AS "undertimeMinutes"
       FROM attendance_days ad JOIN employees e ON e.company_id = ad.company_id AND e.id = ad.employee_id
       WHERE ${attendanceQuery.where()} GROUP BY ad.work_date ORDER BY ad.work_date`,
      attendanceQuery.values,
    ),
    pool.query(
      `SELECT b.id::text AS "branchId", b.name AS "branchName",
              count(*) FILTER (WHERE ad.status IN ('PRESENT','LATE'))::int AS present,
              count(*) FILTER (WHERE ad.status = 'LATE')::int AS late,
              count(*) FILTER (WHERE ad.status = 'ABSENT')::int AS absent
       FROM attendance_days ad JOIN employees e ON e.company_id = ad.company_id AND e.id = ad.employee_id
       JOIN branches b ON b.company_id = ad.company_id AND b.id = ad.branch_id
       WHERE ${attendanceQuery.where()} GROUP BY b.id ORDER BY present DESC, b.name LIMIT 20`,
      attendanceQuery.values,
    ),
    pool.query(
      `SELECT pp.id::text AS "periodId", pp.name, pp.pay_date::text AS "payDate",
              COALESCE(sum(pr.gross_pay), 0)::float8 AS gross,
              COALESCE(sum(pr.total_deductions), 0)::float8 AS deductions,
              COALESCE(sum(pr.net_pay), 0)::float8 AS net
       FROM payroll_records pr JOIN payroll_periods pp ON pp.company_id = pr.company_id AND pp.id = pr.payroll_period_id
       JOIN employees e ON e.company_id = pr.company_id AND e.id = pr.employee_id
       WHERE ${payrollQuery.where()} GROUP BY pp.id ORDER BY pp.pay_date LIMIT 24`,
      payrollQuery.values,
    ),
    pool.query(
      `SELECT COALESCE(NULLIF(btrim(e.department), ''), 'Unassigned') AS department, count(*)::int AS count
       FROM employees e WHERE ${employeeQuery.where()} GROUP BY 1 ORDER BY count DESC, department LIMIT 20`,
      employeeQuery.values,
    ),
  ]);

  return {
    metrics: {
      totalEmployees: employeeMetric.rows[0]?.count ?? 0,
      totalBranches: branchMetric.rows[0]?.count ?? 0,
      onlineCameras: cameraMetric.rows[0]?.online ?? 0,
      offlineCameras: cameraMetric.rows[0]?.offline ?? 0,
      presentToday: todayMetric.rows[0]?.present ?? 0,
      lateToday: todayMetric.rows[0]?.late ?? 0,
      absentToday: todayMetric.rows[0]?.absent ?? 0,
      overtimeTodayMinutes: todayMetric.rows[0]?.overtimeMinutes ?? 0,
      currentPayroll: currentPayroll.rows[0] ?? null,
    },
    charts: {
      attendanceTrend: attendanceTrend.rows,
      branchAttendance: branchAttendance.rows,
      payrollCosts: payrollCosts.rows,
      employeeDistribution: employeeDistribution.rows,
    },
  };
}

export async function queryAttendance(companyId: string, filters: ReportFilters, scope: PermissionScope, exportLimit?: number) {
  const query = new SqlBuilder(companyId, "ad.company_id");
  query.clauses.push("e.deleted_at IS NULL");
  applyEmployeeFilters(query, filters, scope);
  query.add("ad.work_date >=", filters.from, "::date");
  query.add("ad.work_date <=", filters.to, "::date");
  if (filters.status) query.add("ad.status =", filters.status);

  const sortColumns: Record<string, string> = {
    date: "ad.work_date", employee: "e.last_name", branch: "b.name", status: "ad.status",
    late: "ad.late_minutes", overtime: "ad.overtime_minutes", undertime: "ad.undertime_minutes",
  };
  const sort = sortColumns[filters.sort] ?? "ad.work_date";
  const direction = filters.direction === "asc" ? "ASC" : "DESC";
  const limit = exportLimit ?? filters.pageSize;
  const offset = exportLimit ? 0 : (filters.page - 1) * filters.pageSize;
  const limitParameter = query.param(limit);
  const offsetParameter = query.param(offset);

  const [rowsResult, totalsResult] = await Promise.all([
    pool.query(
      `SELECT ad.id::text AS id, ad.work_date::text AS "workDate", ad.status,
              e.id::text AS "employeeId", e.employee_number AS "employeeNumber",
              concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName",
              COALESCE(e.department, '') AS department, e.employment_status AS "employmentStatus",
              b.id::text AS "branchId", b.name AS "branchName",
              ad.first_time_in::text AS "firstTimeIn", ad.last_time_out::text AS "lastTimeOut",
              ad.regular_minutes AS "regularMinutes", ad.overtime_minutes AS "overtimeMinutes",
              ad.late_minutes AS "lateMinutes", ad.undertime_minutes AS "undertimeMinutes",
              ad.break_minutes AS "breakMinutes"
       FROM attendance_days ad JOIN employees e ON e.company_id = ad.company_id AND e.id = ad.employee_id
       JOIN branches b ON b.company_id = ad.company_id AND b.id = ad.branch_id
       WHERE ${query.where()} ORDER BY ${sort} ${direction}, ad.id ${direction}
       LIMIT ${limitParameter} OFFSET ${offsetParameter}`,
      query.values,
    ),
    pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE ad.status IN ('PRESENT','LATE'))::int AS present,
              count(*) FILTER (WHERE ad.status = 'LATE')::int AS late,
              count(*) FILTER (WHERE ad.status = 'ABSENT')::int AS absent,
              COALESCE(sum(ad.regular_minutes), 0)::int AS "regularMinutes",
              COALESCE(sum(ad.overtime_minutes), 0)::int AS "overtimeMinutes",
              COALESCE(sum(ad.late_minutes), 0)::int AS "lateMinutes",
              COALESCE(sum(ad.undertime_minutes), 0)::int AS "undertimeMinutes"
       FROM attendance_days ad JOIN employees e ON e.company_id = ad.company_id AND e.id = ad.employee_id
       WHERE ${query.clauses.join(" AND ")}`,
      query.values.slice(0, -2),
    ),
  ]);
  const totals = totalsResult.rows[0] ?? { total: 0 };
  return { rows: rowsResult.rows, totals, pagination: pagination(filters, Number(totals.total ?? 0)) };
}

export async function queryPayroll(companyId: string, filters: ReportFilters, scope: PermissionScope, exportLimit?: number) {
  const query = new SqlBuilder(companyId, "pr.company_id");
  query.clauses.push("e.deleted_at IS NULL");
  applyEmployeeFilters(query, filters, scope, "e", "pr.branch_id");
  query.add("pp.pay_date >=", filters.from, "::date");
  query.add("pp.pay_date <=", filters.to, "::date");
  if (filters.status) query.add("pp.status =", filters.status);

  const sortColumns: Record<string, string> = {
    date: "pp.pay_date", employee: "e.last_name", branch: "b.name", status: "pp.status",
    gross: "pr.gross_pay", deductions: "pr.total_deductions", net: "pr.net_pay", overtime: "pr.overtime_hours",
  };
  const sort = sortColumns[filters.sort] ?? "pp.pay_date";
  const direction = filters.direction === "asc" ? "ASC" : "DESC";
  const limit = exportLimit ?? filters.pageSize;
  const offset = exportLimit ? 0 : (filters.page - 1) * filters.pageSize;
  const limitParameter = query.param(limit);
  const offsetParameter = query.param(offset);
  const fromClause = `FROM payroll_records pr
    JOIN payroll_periods pp ON pp.company_id = pr.company_id AND pp.id = pr.payroll_period_id
    JOIN employees e ON e.company_id = pr.company_id AND e.id = pr.employee_id
    JOIN branches b ON b.company_id = pr.company_id AND b.id = pr.branch_id`;

  const [rowsResult, totalsResult, expensesResult] = await Promise.all([
    pool.query(
      `SELECT pr.id::text AS id, pp.id::text AS "periodId", pp.name AS "periodName",
              pp.period_start::text AS "periodStart", pp.period_end::text AS "periodEnd",
              pp.pay_date::text AS "payDate", pp.status,
              e.id::text AS "employeeId", e.employee_number AS "employeeNumber",
              concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName",
              COALESCE(e.department, '') AS department, e.employment_status AS "employmentStatus",
              b.id::text AS "branchId", b.name AS "branchName", sh.salary_type AS "salaryType",
              pr.days_worked::float8 AS "daysWorked", pr.overtime_hours::float8 AS "overtimeHours",
              pr.basic_pay::float8 AS "basicPay", pr.gross_pay::float8 AS "grossPay",
              pr.total_deductions::float8 AS "totalDeductions", pr.net_pay::float8 AS "netPay"
       ${fromClause} JOIN salary_history sh ON sh.company_id = pr.company_id AND sh.id = pr.salary_history_id
       WHERE ${query.where()} ORDER BY ${sort} ${direction}, pr.id ${direction}
       LIMIT ${limitParameter} OFFSET ${offsetParameter}`,
      query.values,
    ),
    pool.query(
      `SELECT count(*)::int AS total, count(DISTINCT pr.employee_id)::int AS employees,
              count(DISTINCT pp.id)::int AS periods,
              COALESCE(sum(pr.basic_pay), 0)::float8 AS "basicPay",
              COALESCE(sum(pr.gross_pay), 0)::float8 AS "grossPay",
              COALESCE(sum(pr.total_deductions), 0)::float8 AS "totalDeductions",
              COALESCE(sum(pr.net_pay), 0)::float8 AS "netPay",
              COALESCE(sum(pr.overtime_hours), 0)::float8 AS "overtimeHours"
       ${fromClause} WHERE ${query.clauses.join(" AND ")}`,
      query.values.slice(0, -2),
    ),
    pool.query(
      `SELECT COALESCE(sum(pi.amount) FILTER (WHERE pi.item_type = 'EARNING' AND pi.code = 'OVERTIME'), 0)::float8 AS "overtimeExpense",
              COALESCE(sum(pi.amount) FILTER (WHERE pi.item_type = 'EARNING' AND pi.code NOT IN
                ('BASIC_PAY','OVERTIME','REST_DAY_PREMIUM','HOLIDAY_REGULAR','HOLIDAY_SPECIAL','HOLIDAY_SPECIAL_WORKING')), 0)::float8 AS "allowanceExpense"
       ${fromClause} JOIN payroll_items pi ON pi.company_id = pr.company_id AND pi.payroll_record_id = pr.id
       WHERE ${query.clauses.join(" AND ")}`,
      query.values.slice(0, -2),
    ),
  ]);
  const totals = { ...(totalsResult.rows[0] ?? { total: 0 }), ...(expensesResult.rows[0] ?? {}) };
  return { rows: rowsResult.rows, totals, pagination: pagination(filters, Number(totals.total ?? 0)) };
}

function safeCsvCell(value: unknown) {
  if (value === null || value === undefined) return "";
  let text = String(value).replace(/\r?\n/g, " ");
  if (/^[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function makeCsv(headers: string[], rows: unknown[][]) {
  return `\uFEFF${[headers, ...rows].map((row) => row.map(safeCsvCell).join(",")).join("\r\n")}\r\n`;
}
