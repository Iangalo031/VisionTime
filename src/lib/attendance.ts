import type { PoolClient } from "pg";
import type { TenantContext } from "@/lib/tenant";

type AttendanceEvent = {
  eventType: string;
  capturedAt: Date;
};

type WeeklyRule = {
  enabled?: boolean;
  isWorkDay?: boolean;
  start?: string;
  startTime?: string;
  end?: string;
  endTime?: string;
  breakMinutes?: number;
};

function minutesBetween(later: Date, earlier: Date) {
  return Math.max(0, Math.round((later.getTime() - earlier.getTime()) / 60_000));
}

function validTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function dayKey(workDate: string) {
  const date = new Date(`${workDate}T12:00:00Z`);
  return ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][
    date.getUTCDay()
  ];
}

type RecognitionWindow = {
  workDate: string;
  outcome: "TOO_EARLY" | "NON_WORK_DAY" | null;
  startsAt?: Date;
};

/**
 * Resolve the schedule day for a recognition event and block an early TIME_IN.
 * Assigned schedules take precedence; without one we preserve the old behavior.
 * Overnight shifts remain attached to the day on which the shift started.
 */
export async function recognitionWorkWindow(
  client: PoolClient,
  companyId: string,
  employeeId: string,
  capturedAt: string,
  timezone: string,
): Promise<RecognitionWindow> {
  const datesResult = await client.query<{ today: string; yesterday: string }>(
    `SELECT ($1::timestamptz AT TIME ZONE $2)::date::text AS today,
            (($1::timestamptz AT TIME ZONE $2)::date - 1)::text AS yesterday`,
    [capturedAt, timezone],
  );
  const { today, yesterday } = datesResult.rows[0];
  const scheduleResult = await client.query<{ weeklyRules: Record<string, WeeklyRule> }>(
    `SELECT ws.weekly_rules AS "weeklyRules"
       FROM employee_schedules es
       JOIN work_schedules ws ON ws.company_id = es.company_id AND ws.id = es.schedule_id
      WHERE es.company_id = $1 AND es.employee_id = $2 AND ws.status = 'ACTIVE'
        AND es.effective_from <= $3::date
        AND (es.effective_to IS NULL OR es.effective_to >= $3::date)
      ORDER BY es.effective_from DESC LIMIT 1`,
    [companyId, employeeId, today],
  );
  const rules = scheduleResult.rows[0]?.weeklyRules;
  if (!rules) return { workDate: today, outcome: null };

  const bounds = async (date: string, rule: WeeklyRule | undefined) => {
    const start = rule?.startTime ?? rule?.start;
    const end = rule?.endTime ?? rule?.end;
    const enabled = Boolean(rule && rule.enabled !== false && rule.isWorkDay !== false);
    if (!enabled || !validTime(start) || !validTime(end)) return null;
    const result = await client.query<{ startsAt: Date; endsAt: Date }>(
      `SELECT (($1::date + $2::time) AT TIME ZONE $4) AS "startsAt",
              ((CASE WHEN $3::time <= $2::time THEN $1::date + 1 ELSE $1::date END
                + $3::time) AT TIME ZONE $4) AS "endsAt"`,
      [date, start, end, timezone],
    );
    return result.rows[0];
  };

  const captured = new Date(capturedAt);
  const previousRule = rules[dayKey(yesterday)];
  const previousStart = previousRule?.startTime ?? previousRule?.start;
  const previousEnd = previousRule?.endTime ?? previousRule?.end;
  if (validTime(previousStart) && validTime(previousEnd) && previousEnd <= previousStart) {
    const previous = await bounds(yesterday, previousRule);
    if (previous && captured >= previous.startsAt && captured <= previous.endsAt) {
      return { workDate: yesterday, outcome: null, startsAt: previous.startsAt };
    }
  }

  const todayRule = rules[dayKey(today)];
  const current = await bounds(today, todayRule);
  if (!current) return { workDate: today, outcome: "NON_WORK_DAY" };
  if (captured < current.startsAt) {
    return { workDate: today, outcome: "TOO_EARLY", startsAt: current.startsAt };
  }
  return { workDate: today, outcome: null, startsAt: current.startsAt };
}

export async function localWorkDate(
  client: PoolClient,
  capturedAt: string,
  timezone: string,
) {
  const result = await client.query<{ workDate: string }>(
    `SELECT ($1::timestamptz AT TIME ZONE $2)::date::text AS "workDate"`,
    [capturedAt, timezone],
  );
  return result.rows[0].workDate;
}

export async function recalculateAttendanceDay(
  client: PoolClient,
  tenant: TenantContext,
  employeeId: string,
  workDate: string,
) {
  const employeeResult = await client.query<{ branchId: string }>(
    `
      SELECT branch_id::text AS "branchId"
      FROM employees
      WHERE company_id = $1
        AND id = $2
        AND deleted_at IS NULL
    `,
    [tenant.companyId, employeeId],
  );
  const employee = employeeResult.rows[0];
  if (!employee) throw new Error("Employee not found during attendance calculation.");

  const eventsResult = await client.query<AttendanceEvent>(
    `
      SELECT event_type AS "eventType", captured_at AS "capturedAt"
      FROM attendance_events
      WHERE company_id = $1
        AND employee_id = $2
        AND decision = 'ACCEPTED'
        AND (captured_at AT TIME ZONE $4)::date = $3::date
      ORDER BY captured_at ASC
    `,
    [tenant.companyId, employeeId, workDate, tenant.companyTimezone],
  );
  const events = eventsResult.rows;

  const firstTimeIn = events.find((event) => event.eventType === "TIME_IN")?.capturedAt ?? null;
  const lastTimeOut =
    [...events].reverse().find((event) => event.eventType === "TIME_OUT")?.capturedAt ?? null;

  let openBreak: Date | null = null;
  let breakMinutes = 0;
  for (const event of events) {
    if (event.eventType === "BREAK_OUT" && !openBreak) {
      openBreak = event.capturedAt;
    } else if (event.eventType === "BREAK_IN" && openBreak) {
      breakMinutes += minutesBetween(event.capturedAt, openBreak);
      openBreak = null;
    }
  }

  let regularMinutes =
    firstTimeIn && lastTimeOut && lastTimeOut > firstTimeIn
      ? Math.max(0, minutesBetween(lastTimeOut, firstTimeIn) - breakMinutes)
      : 0;
  let overtimeMinutes = 0;
  let lateMinutes = 0;
  let undertimeMinutes = 0;

  const scheduleResult = await client.query<{
    weeklyRules: Record<string, WeeklyRule>;
    graceMinutes: number;
    lateThresholdMinutes: number;
    overtimeThresholdMinutes: number;
  }>(
    `
      SELECT
        ws.weekly_rules AS "weeklyRules",
        ws.grace_minutes AS "graceMinutes",
        ws.late_threshold_minutes AS "lateThresholdMinutes",
        ws.overtime_threshold_minutes AS "overtimeThresholdMinutes"
      FROM employee_schedules es
      JOIN work_schedules ws
        ON ws.company_id = es.company_id
       AND ws.id = es.schedule_id
       AND ws.status = 'ACTIVE'
      WHERE es.company_id = $1
        AND es.employee_id = $2
        AND es.effective_from <= $3::date
        AND (es.effective_to IS NULL OR es.effective_to >= $3::date)
      ORDER BY es.effective_from DESC
      LIMIT 1
    `,
    [tenant.companyId, employeeId, workDate],
  );
  const schedule = scheduleResult.rows[0];
  const rule = schedule?.weeklyRules?.[dayKey(workDate)];
  const startTime = rule?.startTime ?? rule?.start;
  const endTime = rule?.endTime ?? rule?.end;
  const workDay = rule && rule.enabled !== false && rule.isWorkDay !== false;

  if (workDay && validTime(startTime) && validTime(endTime) && firstTimeIn && lastTimeOut) {
    const scheduleTimesResult = await client.query<{
      startsAt: Date;
      endsAt: Date;
    }>(
      `
        SELECT
          (($1::date + $2::time) AT TIME ZONE $4) AS "startsAt",
          ((
            CASE WHEN $3::time <= $2::time THEN $1::date + 1 ELSE $1::date END
            + $3::time
          ) AT TIME ZONE $4) AS "endsAt"
      `,
      [workDate, startTime, endTime, tenant.companyTimezone],
    );
    const scheduled = scheduleTimesResult.rows[0];
    const rawLate = minutesBetween(firstTimeIn, scheduled.startsAt);
    const grace = Number(schedule.graceMinutes ?? 0);
    const lateThreshold = Number(schedule.lateThresholdMinutes ?? 0);
    lateMinutes = rawLate > grace + lateThreshold ? rawLate - grace : 0;
    undertimeMinutes = minutesBetween(scheduled.endsAt, lastTimeOut);
    const rawOvertime = minutesBetween(lastTimeOut, scheduled.endsAt);
    const overtimeThreshold = Number(schedule.overtimeThresholdMinutes ?? 0);
    overtimeMinutes = rawOvertime >= overtimeThreshold ? rawOvertime : 0;

    const scheduledMinutes = Math.max(
      0,
      minutesBetween(scheduled.endsAt, scheduled.startsAt) -
        Math.max(0, Number(rule.breakMinutes ?? 0)),
    );
    regularMinutes = Math.min(regularMinutes, scheduledMinutes || regularMinutes);
  }

  const status =
    !firstTimeIn || !lastTimeOut || lastTimeOut <= firstTimeIn
      ? "INCOMPLETE"
      : lateMinutes > 0
        ? "LATE"
        : "PRESENT";

  const result = await client.query<{ id: string }>(
    `
      INSERT INTO attendance_days (
        company_id, branch_id, employee_id, work_date, status,
        regular_minutes, overtime_minutes, late_minutes,
        undertime_minutes, break_minutes,
        first_time_in, last_time_out, calculation_version
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'phase4-v1')
      ON CONFLICT (company_id, employee_id, work_date)
      DO UPDATE SET
        branch_id = EXCLUDED.branch_id,
        status = EXCLUDED.status,
        regular_minutes = EXCLUDED.regular_minutes,
        overtime_minutes = EXCLUDED.overtime_minutes,
        late_minutes = EXCLUDED.late_minutes,
        undertime_minutes = EXCLUDED.undertime_minutes,
        break_minutes = EXCLUDED.break_minutes,
        first_time_in = EXCLUDED.first_time_in,
        last_time_out = EXCLUDED.last_time_out,
        approved_by_user_id = NULL,
        approved_at = NULL,
        calculation_version = EXCLUDED.calculation_version,
        voided_at = NULL,
        voided_by_user_id = NULL,
        void_reason = NULL
      RETURNING id
    `,
    [
      tenant.companyId,
      employee.branchId,
      employeeId,
      workDate,
      status,
      regularMinutes,
      overtimeMinutes,
      lateMinutes,
      undertimeMinutes,
      breakMinutes,
      firstTimeIn,
      lastTimeOut,
    ],
  );

  return { attendanceDayId: result.rows[0].id, status };
}
