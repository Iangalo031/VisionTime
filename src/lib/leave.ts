import type { PoolClient } from "pg";

type WeeklyRule = {
  enabled?: boolean;
  isWorkDay?: boolean;
};

const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export function validLeaveDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function dateRange(startDate: string, endDate: string) {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  const dates: string[] = [];
  for (let cursor = start; cursor <= end && dates.length <= 366; cursor = new Date(cursor.getTime() + 86_400_000)) {
    dates.push(cursor.toISOString().slice(0, 10));
  }
  return dates;
}

export async function calculateLeaveDates(
  client: PoolClient,
  companyId: string,
  employeeId: string,
  startDate: string,
  endDate: string,
  portion: string,
) {
  const context = await client.query<{
    branchId: string;
    weeklyRules: Record<string, WeeklyRule> | null;
  }>(
    `SELECT e.branch_id::text AS "branchId", schedule.weekly_rules AS "weeklyRules"
     FROM employees e
     LEFT JOIN LATERAL (
       SELECT ws.weekly_rules
       FROM employee_schedules es
       JOIN work_schedules ws ON ws.company_id = es.company_id AND ws.id = es.schedule_id
       WHERE es.company_id = e.company_id AND es.employee_id = e.id
         AND ws.status = 'ACTIVE' AND es.effective_from <= $3::date
         AND (es.effective_to IS NULL OR es.effective_to >= $2::date)
       ORDER BY es.effective_from DESC LIMIT 1
     ) schedule ON true
     WHERE e.company_id = $1 AND e.id = $4 AND e.deleted_at IS NULL
       AND e.employment_status IN ('PROBATIONARY','REGULAR')`,
    [companyId, startDate, endDate, employeeId],
  );
  const employee = context.rows[0];
  if (!employee) throw new Error("The selected employee is unavailable.");

  const holidays = await client.query<{ holidayDate: string }>(
    `SELECT holiday_date::text AS "holidayDate" FROM holidays
     WHERE company_id = $1 AND holiday_date BETWEEN $2::date AND $3::date
       AND (branch_id IS NULL OR branch_id = $4)`,
    [companyId, startDate, endDate, employee.branchId],
  );
  const holidayDates = new Set(holidays.rows.map((row) => row.holidayDate));
  const dates = dateRange(startDate, endDate).filter((date) => {
    if (holidayDates.has(date)) return false;
    const parsed = new Date(`${date}T00:00:00Z`);
    const rule = employee.weeklyRules?.[dayNames[parsed.getUTCDay()]];
    if (rule) return rule.enabled !== false && rule.isWorkDay !== false;
    return parsed.getUTCDay() >= 1 && parsed.getUTCDay() <= 5;
  });
  const requestedDays = dates.length === 1 && portion !== "FULL_DAY" ? 0.5 : dates.length;
  return { branchId: employee.branchId, dates, requestedDays };
}
