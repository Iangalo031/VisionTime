import type { PoolClient } from "pg";
import { dateRange } from "@/lib/leave";

export const payrollFrequencies = [
  "WEEKLY",
  "BIWEEKLY",
  "SEMIMONTHLY",
  "MONTHLY",
  "CUSTOM",
] as const;

export type PayrollFrequency = (typeof payrollFrequencies)[number];

export type PayrollRules = {
  standardDayHours: number;
  workingDaysPerYear: number;
  overtimeMultiplier: number;
  deductLateUndertime: boolean;
  statutoryDeductionsMode: "MANUAL";
  settingsReviewed: boolean;
  payslipDelivery: "PRINT" | "EMAIL" | "BOTH";
  customPeriodsPerYear?: number;
};

type WeeklyRule = { enabled?: boolean; isWorkDay?: boolean };
type SalaryAllowance = { code?: string; description?: string; amount?: number };
type SalaryRow = {
  id: string;
  salaryVersionCount: number;
  salaryType: "DAILY" | "HOURLY" | "MONTHLY";
  dailyRate: number | null;
  hourlyRate: number | null;
  monthlySalary: number | null;
  allowances: unknown;
  overtimeRules: unknown;
  holidayRules: unknown;
  nightDifferentialRate: number;
};

export type PayrollLine = {
  type: "EARNING" | "DEDUCTION";
  code: string;
  description: string;
  quantity: number | null;
  rate: number | null;
  amount: number;
  metadata?: Record<string, unknown>;
  sortOrder: number;
};

export type PayrollCalculation = {
  salaryHistoryId: string;
  branchId: string;
  attendanceSnapshot: Record<string, unknown>;
  calculationSnapshot: Record<string, unknown>;
  basicPay: number;
  daysWorked: number;
  paidLeaveDays: number;
  hoursWorked: number;
  overtimeHours: number;
  lateMinutes: number;
  undertimeMinutes: number;
  absentDays: number;
  incompleteDays: number;
  lines: PayrollLine[];
};

const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function finiteNumber(value: unknown, fallback: number, minimum: number, maximum: number) {
  const number = Number(value);
  return Number.isFinite(number) && number >= minimum && number <= maximum ? number : fallback;
}

export function parsePayrollRules(value: unknown): PayrollRules {
  const input = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  const payslipDelivery = new Set(["PRINT", "EMAIL", "BOTH"]).has(String(input.payslipDelivery))
    ? String(input.payslipDelivery) as PayrollRules["payslipDelivery"] : "PRINT";
  return {
    standardDayHours: finiteNumber(input.standardDayHours, 8, 1, 24),
    workingDaysPerYear: finiteNumber(input.workingDaysPerYear, 261, 1, 366),
    overtimeMultiplier: finiteNumber(input.overtimeMultiplier, 1.25, 1, 5),
    deductLateUndertime: input.deductLateUndertime !== false,
    statutoryDeductionsMode: "MANUAL",
    settingsReviewed: input.settingsReviewed === true,
    payslipDelivery,
    customPeriodsPerYear: input.customPeriodsPerYear === undefined
      ? undefined : finiteNumber(input.customPeriodsPerYear, 24, 1, 366),
  };
}

export function periodsPerYear(frequency: PayrollFrequency, rules: PayrollRules) {
  if (frequency === "WEEKLY") return 52;
  if (frequency === "BIWEEKLY") return 26;
  if (frequency === "MONTHLY") return 12;
  if (frequency === "CUSTOM") return rules.customPeriodsPerYear ?? 24;
  return 24;
}

function parseAllowances(value: unknown): SalaryAllowance[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const allowance = item as SalaryAllowance;
    const amount = Number(allowance.amount);
    if (!Number.isFinite(amount) || amount <= 0) return [];
    return [{
      code: typeof allowance.code === "string" ? allowance.code.slice(0, 40) : "ALLOWANCE",
      description: typeof allowance.description === "string" ? allowance.description.slice(0, 160) : "Salary allowance",
      amount,
    }];
  });
}

function configuredMultiplier(value: unknown, key: string) {
  if (typeof value !== "object" || value === null) return 1;
  return finiteNumber((value as Record<string, unknown>)[key], 1, 1, 5);
}

export async function calculateEmployeePayroll(
  client: PoolClient,
  input: {
    companyId: string;
    employeeId: string;
    periodStart: string;
    periodEnd: string;
    frequency: PayrollFrequency;
    rules: PayrollRules;
  },
): Promise<PayrollCalculation> {
  const salaryResult = await client.query<SalaryRow & { branchId: string }>(
    `SELECT sh.id::text AS id, e.branch_id::text AS "branchId",
            (SELECT count(*)::int FROM salary_history salary_count
             WHERE salary_count.company_id = e.company_id AND salary_count.employee_id = e.id
               AND salary_count.effective_from <= $4::date
               AND (salary_count.effective_to IS NULL OR salary_count.effective_to >= $3::date)) AS "salaryVersionCount",
            sh.salary_type AS "salaryType", sh.daily_rate::float8 AS "dailyRate",
            sh.hourly_rate::float8 AS "hourlyRate", sh.monthly_salary::float8 AS "monthlySalary",
            sh.allowances, sh.overtime_rules AS "overtimeRules", sh.holiday_rules AS "holidayRules",
            sh.night_differential_rate::float8 AS "nightDifferentialRate"
     FROM employees e
     JOIN LATERAL (
       SELECT * FROM salary_history sh
       WHERE sh.company_id = e.company_id AND sh.employee_id = e.id
         AND sh.effective_from <= $4::date
         AND (sh.effective_to IS NULL OR sh.effective_to >= $3::date)
       ORDER BY sh.effective_from DESC LIMIT 1
     ) sh ON true
     WHERE e.company_id = $1 AND e.id = $2 AND e.deleted_at IS NULL
       AND e.employment_status IN ('PROBATIONARY','REGULAR')`,
    [input.companyId, input.employeeId, input.periodStart, input.periodEnd],
  );
  const salary = salaryResult.rows[0];
  if (!salary) throw new Error("This employee has no salary profile effective in the selected period.");
  if (salary.salaryVersionCount > 1) {
    throw new Error("This employee has a salary change inside the selected range. Split the payroll period at the effective date.");
  }

  const [attendanceResult, paidLeaveResult, scheduleResult, holidayResult] = await Promise.all([
    client.query<{
      workDate: string; status: string; regularMinutes: number; overtimeMinutes: number;
      lateMinutes: number; undertimeMinutes: number;
    }>(
      `SELECT work_date::text AS "workDate", status,
              regular_minutes AS "regularMinutes", overtime_minutes AS "overtimeMinutes",
              late_minutes AS "lateMinutes", undertime_minutes AS "undertimeMinutes"
       FROM attendance_days
       WHERE company_id = $1 AND employee_id = $2
         AND voided_at IS NULL
         AND work_date BETWEEN $3::date AND $4::date`,
      [input.companyId, input.employeeId, input.periodStart, input.periodEnd],
    ),
    client.query<{ paidDays: number; paidDates: string[] }>(
      `SELECT COALESCE(sum(CASE WHEN lr.portion = 'FULL_DAY' THEN 1 ELSE 0.5 END), 0)::float8 AS "paidDays",
              COALESCE(array_agg(DISTINCT ad.work_date::text), ARRAY[]::text[]) AS "paidDates"
       FROM attendance_days ad
       JOIN leave_requests lr ON lr.company_id = ad.company_id AND lr.employee_id = ad.employee_id
         AND ad.work_date BETWEEN lr.start_date AND lr.end_date AND lr.status = 'APPROVED'
       JOIN leave_types lt ON lt.company_id = lr.company_id AND lt.id = lr.leave_type_id AND lt.is_paid
       WHERE ad.company_id = $1 AND ad.employee_id = $2 AND ad.status = 'LEAVE'
         AND ad.voided_at IS NULL
         AND ad.work_date BETWEEN $3::date AND $4::date`,
      [input.companyId, input.employeeId, input.periodStart, input.periodEnd],
    ),
    client.query<{ effectiveFrom: string; effectiveTo: string | null; weeklyRules: Record<string, WeeklyRule> }>(
      `SELECT es.effective_from::text AS "effectiveFrom", es.effective_to::text AS "effectiveTo",
              ws.weekly_rules AS "weeklyRules"
       FROM employee_schedules es
       JOIN work_schedules ws ON ws.company_id = es.company_id AND ws.id = es.schedule_id
       WHERE es.company_id = $1 AND es.employee_id = $2 AND ws.status = 'ACTIVE'
         AND es.effective_from <= $4::date
         AND (es.effective_to IS NULL OR es.effective_to >= $3::date)
       ORDER BY es.effective_from DESC`,
      [input.companyId, input.employeeId, input.periodStart, input.periodEnd],
    ),
    client.query<{ holidayDate: string; holidayType: string }>(
      `SELECT holiday_date::text AS "holidayDate", holiday_type AS "holidayType"
       FROM holidays WHERE company_id = $1
         AND holiday_date BETWEEN $2::date AND $3::date
         AND (branch_id IS NULL OR branch_id = $4)`,
      [input.companyId, input.periodStart, input.periodEnd, salary.branchId],
    ),
  ]);

  const attendance = new Map(attendanceResult.rows.map((row) => [row.workDate, row]));
  const paidLeaveDates = new Set(paidLeaveResult.rows[0]?.paidDates ?? []);
  const holidays = new Map(holidayResult.rows.map((row) => [row.holidayDate, row.holidayType]));
  const expectedDates = dateRange(input.periodStart, input.periodEnd).filter((date) => {
    if (holidays.has(date)) return false;
    const schedule = scheduleResult.rows.find((row) => row.effectiveFrom <= date && (!row.effectiveTo || row.effectiveTo >= date));
    const day = new Date(`${date}T00:00:00Z`).getUTCDay();
    const rule = schedule?.weeklyRules?.[dayNames[day]];
    return rule ? rule.enabled !== false && rule.isWorkDay !== false : day >= 1 && day <= 5;
  });

  const workedStatuses = new Set(["PRESENT", "LATE", "HOLIDAY", "REST_DAY"]);
  const rows = attendanceResult.rows;
  const daysWorked = rows.filter((row) => workedStatuses.has(row.status) && row.regularMinutes > 0).length;
  const paidLeaveDays = paidLeaveResult.rows[0]?.paidDays ?? 0;
  const regularMinutes = rows.reduce((sum, row) => sum + row.regularMinutes, 0);
  const overtimeMinutes = rows.reduce((sum, row) => sum + row.overtimeMinutes, 0);
  const lateMinutes = rows.reduce((sum, row) => sum + row.lateMinutes, 0);
  const undertimeMinutes = rows.reduce((sum, row) => sum + row.undertimeMinutes, 0);
  const incompleteDays = rows.filter((row) => row.status === "INCOMPLETE").length;
  const absentDays = expectedDates.filter((date) => {
    const row = attendance.get(date);
    return !row || row.status === "ABSENT" || (row.status === "LEAVE" && !paidLeaveDates.has(date));
  }).length;

  const rules = input.rules;
  const dailyEquivalent = salary.salaryType === "DAILY"
    ? Number(salary.dailyRate)
    : salary.salaryType === "HOURLY"
      ? Number(salary.hourlyRate) * rules.standardDayHours
      : Number(salary.monthlySalary) * 12 / rules.workingDaysPerYear;
  const hourlyEquivalent = salary.salaryType === "HOURLY"
    ? Number(salary.hourlyRate)
    : dailyEquivalent / rules.standardDayHours;
  const hoursWorked = regularMinutes / 60;
  const overtimeHours = overtimeMinutes / 60;
  const basicPay = roundMoney(
    salary.salaryType === "MONTHLY"
      ? Number(salary.monthlySalary) * 12 / periodsPerYear(input.frequency, rules)
      : salary.salaryType === "DAILY"
        ? (daysWorked + paidLeaveDays) * Number(salary.dailyRate)
        : (hoursWorked + paidLeaveDays * rules.standardDayHours) * Number(salary.hourlyRate),
  );

  const lines: PayrollLine[] = [{
    type: "EARNING", code: "BASIC_PAY", description: "Basic pay",
    quantity: salary.salaryType === "MONTHLY" ? 1 : salary.salaryType === "DAILY" ? daysWorked + paidLeaveDays : hoursWorked + paidLeaveDays * rules.standardDayHours,
    rate: salary.salaryType === "MONTHLY" ? basicPay : salary.salaryType === "DAILY" ? Number(salary.dailyRate) : Number(salary.hourlyRate),
    amount: basicPay, sortOrder: 10,
  }];

  const overtimeMultiplier = configuredMultiplier(salary.overtimeRules, "ordinaryMultiplier") || rules.overtimeMultiplier;
  const overtimeAmount = roundMoney(overtimeHours * hourlyEquivalent * (overtimeMultiplier === 1 ? rules.overtimeMultiplier : overtimeMultiplier));
  if (overtimeAmount > 0) lines.push({
    type: "EARNING", code: "OVERTIME", description: "Overtime pay",
    quantity: overtimeHours, rate: roundMoney(hourlyEquivalent * (overtimeMultiplier === 1 ? rules.overtimeMultiplier : overtimeMultiplier)),
    amount: overtimeAmount, sortOrder: 20,
  });

  parseAllowances(salary.allowances).forEach((allowance, index) => lines.push({
    type: "EARNING", code: allowance.code ?? "ALLOWANCE", description: allowance.description ?? "Salary allowance",
    quantity: 1, rate: allowance.amount ?? 0, amount: roundMoney(allowance.amount ?? 0), sortOrder: 30 + index,
  }));

  for (const row of rows) {
    const holidayType = holidays.get(row.workDate);
    if (holidayType && row.regularMinutes > 0) {
      const multiplier = configuredMultiplier(salary.holidayRules, holidayType);
      const premium = roundMoney(row.regularMinutes / 60 * hourlyEquivalent * Math.max(0, multiplier - 1));
      if (premium > 0) lines.push({
        type: "EARNING", code: `HOLIDAY_${holidayType}`, description: `${holidayType.toLowerCase()} holiday premium`,
        quantity: row.regularMinutes / 60, rate: roundMoney(hourlyEquivalent * Math.max(0, multiplier - 1)),
        amount: premium, metadata: { workDate: row.workDate, multiplier }, sortOrder: 50,
      });
    }
    if (row.status === "REST_DAY" && row.regularMinutes > 0) {
      const multiplier = configuredMultiplier(salary.overtimeRules, "restDayMultiplier");
      const premium = roundMoney(row.regularMinutes / 60 * hourlyEquivalent * Math.max(0, multiplier - 1));
      if (premium > 0) lines.push({
        type: "EARNING", code: "REST_DAY_PREMIUM", description: "Rest-day premium",
        quantity: row.regularMinutes / 60, rate: roundMoney(hourlyEquivalent * Math.max(0, multiplier - 1)),
        amount: premium, metadata: { workDate: row.workDate, multiplier }, sortOrder: 55,
      });
    }
  }

  if (rules.deductLateUndertime && salary.salaryType !== "HOURLY") {
    const deduction = roundMoney((lateMinutes + undertimeMinutes) / 60 * hourlyEquivalent);
    if (deduction > 0) lines.push({
      type: "DEDUCTION", code: "LATE_UNDERTIME", description: "Late and undertime",
      quantity: (lateMinutes + undertimeMinutes) / 60, rate: roundMoney(hourlyEquivalent), amount: deduction, sortOrder: 100,
    });
  }
  if (salary.salaryType === "MONTHLY" && absentDays > 0) lines.push({
    type: "DEDUCTION", code: "ABSENCE", description: "Unpaid absence",
    quantity: absentDays, rate: roundMoney(dailyEquivalent), amount: roundMoney(absentDays * dailyEquivalent), sortOrder: 110,
  });

  return {
    salaryHistoryId: salary.id,
    branchId: salary.branchId,
    attendanceSnapshot: {
      periodStart: input.periodStart, periodEnd: input.periodEnd, expectedWorkDays: expectedDates.length,
      daysWorked, paidLeaveDays, hoursWorked: roundMoney(hoursWorked), overtimeHours: roundMoney(overtimeHours),
      lateMinutes, undertimeMinutes, absentDays, incompleteDays,
    },
    calculationSnapshot: {
      version: "phase8-1.0.0", salaryType: salary.salaryType, dailyEquivalent: roundMoney(dailyEquivalent),
      hourlyEquivalent: roundMoney(hourlyEquivalent), frequency: input.frequency, rules,
      statutoryDeductions: "Manual line items until verified contribution and tax tables are configured.",
    },
    basicPay, daysWorked, paidLeaveDays, hoursWorked: roundMoney(hoursWorked), overtimeHours: roundMoney(overtimeHours),
    lateMinutes, undertimeMinutes, absentDays, incompleteDays, lines,
  };
}

export async function replaceCalculatedPayroll(
  client: PoolClient,
  input: { companyId: string; recordId: string; calculation: PayrollCalculation },
) {
  await client.query(
    `UPDATE payroll_records SET salary_history_id = $3, branch_id = $4,
       attendance_snapshot = $5::jsonb, calculation_snapshot = $6::jsonb,
       basic_pay = $7, days_worked = $8, paid_leave_days = $9, hours_worked = $10,
       overtime_hours = $11, late_minutes = $12, undertime_minutes = $13,
       absent_days = $14, incomplete_days = $15
     WHERE company_id = $1 AND id = $2`,
    [input.companyId, input.recordId, input.calculation.salaryHistoryId, input.calculation.branchId,
      JSON.stringify(input.calculation.attendanceSnapshot), JSON.stringify(input.calculation.calculationSnapshot),
      input.calculation.basicPay, input.calculation.daysWorked, input.calculation.paidLeaveDays,
      input.calculation.hoursWorked, input.calculation.overtimeHours, input.calculation.lateMinutes,
      input.calculation.undertimeMinutes, input.calculation.absentDays, input.calculation.incompleteDays],
  );
  await client.query(`DELETE FROM payroll_items WHERE company_id = $1 AND payroll_record_id = $2 AND source = 'CALCULATED'`, [input.companyId, input.recordId]);
  for (const line of input.calculation.lines) {
    await client.query(
      `INSERT INTO payroll_items (company_id, payroll_record_id, item_type, code, description,
         quantity, rate, amount, metadata, source, editable, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,'CALCULATED',false,$10)`,
      [input.companyId, input.recordId, line.type, line.code, line.description, line.quantity,
        line.rate, line.amount, JSON.stringify(line.metadata ?? {}), line.sortOrder],
    );
  }
  await refreshPayrollTotals(client, input.companyId, input.recordId);
}

export async function refreshPayrollTotals(client: PoolClient, companyId: string, recordId: string) {
  await client.query(
    `UPDATE payroll_records pr SET
       gross_pay = totals.gross, total_deductions = totals.deductions,
       net_pay = greatest(0, totals.gross - totals.deductions)
     FROM (
       SELECT COALESCE(sum(amount) FILTER (WHERE item_type = 'EARNING'),0) AS gross,
              COALESCE(sum(amount) FILTER (WHERE item_type = 'DEDUCTION'),0) AS deductions
       FROM payroll_items WHERE company_id = $1 AND payroll_record_id = $2
     ) totals
     WHERE pr.company_id = $1 AND pr.id = $2`,
    [companyId, recordId],
  );
}
