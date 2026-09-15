export const scheduleDayKeys = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

export type ScheduleDayKey = (typeof scheduleDayKeys)[number];

export type ScheduleDayRule = {
  enabled: boolean;
  isWorkDay: boolean;
  startTime: string;
  endTime: string;
  breakMinutes: number;
};

export type ScheduleValues = {
  id?: string;
  name: string;
  branchId: string | null;
  scheduleType: "FIXED" | "FLEXIBLE" | "SHIFT" | "OVERNIGHT";
  weeklyRules: Record<ScheduleDayKey, ScheduleDayRule>;
  graceMinutes: number;
  lateThresholdMinutes: number;
  overtimeThresholdMinutes: number;
  status: "ACTIVE" | "INACTIVE";
};

export type AssignmentValues = {
  scheduleId: string;
  employeeIds: string[];
  effectiveFrom: string;
  effectiveTo: string | null;
};

export class ScheduleInputError extends Error {}

function record(value: unknown) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown, label: string, minimum: number, maximum: number) {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (normalized.length < minimum || normalized.length > maximum) {
    throw new ScheduleInputError(`${label} must contain ${minimum}-${maximum} characters.`);
  }
  return normalized;
}

function integer(value: unknown, label: string, minimum: number, maximum: number) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new ScheduleInputError(`${label} must be a whole number from ${minimum} to ${maximum}.`);
  }
  return parsed;
}

function oneOf<T extends string>(value: unknown, label: string, choices: readonly T[]) {
  const normalized = String(value ?? "").toUpperCase();
  if (!choices.includes(normalized as T)) throw new ScheduleInputError(`${label} is invalid.`);
  return normalized as T;
}

export function scheduleUuid(value: unknown, label: string) {
  const normalized = String(value ?? "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized)) {
    throw new ScheduleInputError(`${label} is invalid.`);
  }
  return normalized;
}

function time(value: unknown, label: string) {
  const normalized = String(value ?? "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(normalized)) {
    throw new ScheduleInputError(`${label} must use HH:MM format.`);
  }
  return normalized;
}

export function scheduleDate(value: unknown, label: string) {
  const normalized = String(value ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) throw new ScheduleInputError(`${label} is invalid.`);
  const parsed = new Date(`${normalized}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== normalized) {
    throw new ScheduleInputError(`${label} is invalid.`);
  }
  return normalized;
}

export function parseScheduleValues(value: unknown, requireId = false): ScheduleValues {
  const input = record(value);
  const weekly = record(input.weeklyRules);
  const id = input.id === undefined ? undefined : scheduleUuid(input.id, "Schedule");
  if (requireId && !id) throw new ScheduleInputError("Schedule is required.");

  const weeklyRules = Object.fromEntries(scheduleDayKeys.map((key) => {
    const rule = record(weekly[key]);
    const enabled = rule.enabled === true || rule.isWorkDay === true;
    return [key, {
      enabled,
      isWorkDay: enabled,
      startTime: time(rule.startTime ?? "08:00", `${key} start time`),
      endTime: time(rule.endTime ?? "17:00", `${key} end time`),
      breakMinutes: integer(rule.breakMinutes ?? 60, `${key} break`, 0, 240),
    }];
  })) as Record<ScheduleDayKey, ScheduleDayRule>;

  if (!Object.values(weeklyRules).some((rule) => rule.enabled)) {
    throw new ScheduleInputError("Choose at least one working day.");
  }

  return {
    id,
    name: text(input.name, "Schedule name", 2, 80),
    branchId: input.branchId ? scheduleUuid(input.branchId, "Branch") : null,
    scheduleType: oneOf(input.scheduleType, "Schedule type", ["FIXED", "FLEXIBLE", "SHIFT", "OVERNIGHT"] as const),
    weeklyRules,
    graceMinutes: integer(input.graceMinutes, "Grace period", 0, 180),
    lateThresholdMinutes: integer(input.lateThresholdMinutes, "Late threshold", 0, 180),
    overtimeThresholdMinutes: integer(input.overtimeThresholdMinutes, "Overtime threshold", 0, 480),
    status: oneOf(input.status, "Schedule status", ["ACTIVE", "INACTIVE"] as const),
  };
}

export function parseAssignmentValues(value: unknown): AssignmentValues {
  const input = record(value);
  const employeeIds = Array.isArray(input.employeeIds)
    ? [...new Set(input.employeeIds.map((item) => scheduleUuid(item, "Employee")))]
    : [];
  if (!employeeIds.length || employeeIds.length > 200) {
    throw new ScheduleInputError("Choose 1-200 employees.");
  }
  const effectiveFrom = scheduleDate(input.effectiveFrom, "Effective-from date");
  const effectiveTo = input.effectiveTo ? scheduleDate(input.effectiveTo, "Effective-to date") : null;
  if (effectiveTo && effectiveTo < effectiveFrom) {
    throw new ScheduleInputError("Effective-to date cannot be earlier than effective-from date.");
  }
  return {
    scheduleId: scheduleUuid(input.scheduleId, "Schedule"),
    employeeIds,
    effectiveFrom,
    effectiveTo,
  };
}
