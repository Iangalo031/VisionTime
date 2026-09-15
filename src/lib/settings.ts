export const dayKeys = [
  "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
] as const;

export type DayKey = (typeof dayKeys)[number];

export const defaultAttendanceSettings = {
  workingDays: [1, 2, 3, 4, 5],
  startTime: "08:00",
  endTime: "17:00",
  breakMinutes: 60,
  graceMinutes: 10,
  lateThresholdMinutes: 0,
  overtimeThresholdMinutes: 30,
  minimumWorkMinutes: 60,
  autoTimeOutHours: 16,
  allowManualEvents: true,
};

export const defaultRecognitionSettings = {
  model: "opencv-sface",
  modelVersion: "2021dec",
  acceptThreshold: 0.5,
  reviewThreshold: 0.363,
  duplicateEnrollmentThreshold: 0.72,
  confirmationFrames: 3,
  cooldownSeconds: 90,
  minimumWorkMinutes: 60,
  livenessMode: "TEMPORAL_CONFIRMATION_ONLY",
};

export const defaultPayrollSettings = {
  standardDayHours: 8,
  workingDaysPerYear: 261,
  defaultFrequency: "SEMIMONTHLY",
  overtimeMultiplier: 1.25,
  deductLateUndertime: true,
  statutoryDeductionsMode: "MANUAL",
  payslipDelivery: "PRINT",
  settingsReviewed: false,
};

export const defaultNotificationSettings = {
  attendanceAlerts: true,
  cameraOfflineAlerts: true,
  leaveAlerts: true,
  payrollAlerts: true,
  emailEnabled: false,
  dailySummaryEnabled: false,
};

export const defaultRetentionSettings = {
  attendanceDays: 2555,
  auditLogDays: 2555,
  biometricDaysAfterSeparation: 90,
  autoDeleteExpiredBiometrics: false,
};

export class SettingsInputError extends Error {}

function record(value: unknown) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown, label: string, minimum: number, maximum: number) {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (normalized.length < minimum || normalized.length > maximum) {
    throw new SettingsInputError(`${label} must contain ${minimum}-${maximum} characters.`);
  }
  return normalized;
}

function optionalText(value: unknown, label: string, maximum: number) {
  if (value === null || value === undefined || value === "") return "";
  return text(value, label, 1, maximum);
}

function numberValue(value: unknown, label: string, minimum: number, maximum: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) {
    throw new SettingsInputError(`${label} must be between ${minimum} and ${maximum}.`);
  }
  return parsed;
}

function integer(value: unknown, label: string, minimum: number, maximum: number) {
  const parsed = numberValue(value, label, minimum, maximum);
  if (!Number.isInteger(parsed)) throw new SettingsInputError(`${label} must be a whole number.`);
  return parsed;
}

function booleanValue(value: unknown) {
  return value === true;
}

function oneOf<T extends string>(value: unknown, label: string, allowed: readonly T[]) {
  const normalized = String(value);
  if (!allowed.includes(normalized as T)) {
    throw new SettingsInputError(`${label} is invalid.`);
  }
  return normalized as T;
}

function validTime(value: unknown, label: string) {
  const normalized = String(value ?? "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(normalized)) {
    throw new SettingsInputError(`${label} must use HH:MM format.`);
  }
  return normalized;
}

function validTimezone(value: unknown) {
  const timezone = text(value, "Timezone", 1, 80);
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }).format(); }
  catch { throw new SettingsInputError("Choose a valid IANA timezone."); }
  return timezone;
}

function validEmail(value: unknown) {
  const email = optionalText(value, "Contact email", 254).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new SettingsInputError("Enter a valid contact email.");
  }
  return email;
}

function uuid(value: unknown, label: string) {
  const normalized = String(value ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized)) {
    throw new SettingsInputError(`${label} is invalid.`);
  }
  return normalized;
}

export type ParsedSettingsUpdate =
  | { section: "company"; values: { name: string; address: string; contactEmail: string; contactPhone: string; timezone: string; currency: string } }
  | { section: "attendance"; values: typeof defaultAttendanceSettings }
  | { section: "recognition"; values: typeof defaultRecognitionSettings & { applyToCameras: boolean } }
  | { section: "payroll"; values: typeof defaultPayrollSettings }
  | { section: "notifications"; values: typeof defaultNotificationSettings }
  | { section: "retention"; values: typeof defaultRetentionSettings }
  | { section: "branch"; values: { id: string; branchCode: string; name: string; address: string; contactPhone: string; timezone: string; status: "ACTIVE" | "INACTIVE" } }
  | { section: "camera"; values: { id: string; recognitionThreshold: number; cooldownSeconds: number; attendanceMode: "ENTRY" | "EXIT" | "BOTH" | "MONITOR"; recognitionEnabled: boolean; attendanceEnabled: boolean } }
  | { section: "role"; values: { id: string; permissionCodes: string[] } };

export function parseSettingsUpdate(value: unknown): ParsedSettingsUpdate {
  const input = record(value);
  const values = record(input.values);
  const section = String(input.section ?? "");

  if (section === "company") return { section, values: {
    name: text(values.name, "Company name", 2, 120),
    address: optionalText(values.address, "Address", 500),
    contactEmail: validEmail(values.contactEmail),
    contactPhone: optionalText(values.contactPhone, "Contact phone", 40),
    timezone: validTimezone(values.timezone),
    currency: oneOf(String(values.currency ?? "").toUpperCase(), "Currency", ["PHP", "USD", "EUR", "SGD", "AUD", "JPY"] as const),
  }};

  if (section === "attendance") {
    const rawDays = Array.isArray(values.workingDays) ? values.workingDays : [];
    const workingDays = [...new Set(rawDays.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort();
    if (!workingDays.length) throw new SettingsInputError("Choose at least one working day.");
    return { section, values: {
      workingDays,
      startTime: validTime(values.startTime, "Start time"),
      endTime: validTime(values.endTime, "End time"),
      breakMinutes: integer(values.breakMinutes, "Break minutes", 0, 240),
      graceMinutes: integer(values.graceMinutes, "Grace period", 0, 180),
      lateThresholdMinutes: integer(values.lateThresholdMinutes, "Late threshold", 0, 180),
      overtimeThresholdMinutes: integer(values.overtimeThresholdMinutes, "Overtime threshold", 0, 480),
      minimumWorkMinutes: integer(values.minimumWorkMinutes, "Minimum work duration", 0, 720),
      autoTimeOutHours: integer(values.autoTimeOutHours, "Automatic time-out hours", 1, 36),
      allowManualEvents: booleanValue(values.allowManualEvents),
    }};
  }

  if (section === "recognition") return { section, values: {
    model: "opencv-sface",
    modelVersion: "2021dec",
    acceptThreshold: numberValue(values.acceptThreshold, "Accept threshold", 0.2, 0.95),
    reviewThreshold: numberValue(values.reviewThreshold, "Review threshold", 0.1, 0.9),
    duplicateEnrollmentThreshold: numberValue(values.duplicateEnrollmentThreshold, "Duplicate enrollment threshold", 0.5, 0.99),
    confirmationFrames: integer(values.confirmationFrames, "Confirmation frames", 1, 8),
    cooldownSeconds: integer(values.cooldownSeconds, "Recognition cooldown", 15, 3600),
    minimumWorkMinutes: integer(values.minimumWorkMinutes, "Minimum work duration", 0, 720),
    livenessMode: "TEMPORAL_CONFIRMATION_ONLY",
    applyToCameras: booleanValue(values.applyToCameras),
  }};

  if (section === "payroll") return { section, values: {
    standardDayHours: numberValue(values.standardDayHours, "Standard day hours", 1, 24),
    workingDaysPerYear: integer(values.workingDaysPerYear, "Working days per year", 1, 366),
    defaultFrequency: oneOf(values.defaultFrequency, "Default frequency", ["WEEKLY", "BIWEEKLY", "SEMIMONTHLY", "MONTHLY"] as const),
    overtimeMultiplier: numberValue(values.overtimeMultiplier, "Overtime multiplier", 1, 5),
    deductLateUndertime: booleanValue(values.deductLateUndertime),
    statutoryDeductionsMode: "MANUAL",
    payslipDelivery: oneOf(values.payslipDelivery, "Payslip delivery", ["PRINT", "EMAIL", "BOTH"] as const),
    settingsReviewed: true,
  }};

  if (section === "notifications") return { section, values: {
    attendanceAlerts: booleanValue(values.attendanceAlerts),
    cameraOfflineAlerts: booleanValue(values.cameraOfflineAlerts),
    leaveAlerts: booleanValue(values.leaveAlerts),
    payrollAlerts: booleanValue(values.payrollAlerts),
    emailEnabled: booleanValue(values.emailEnabled),
    dailySummaryEnabled: booleanValue(values.dailySummaryEnabled),
  }};

  if (section === "retention") return { section, values: {
    attendanceDays: integer(values.attendanceDays, "Attendance retention", 365, 3650),
    auditLogDays: integer(values.auditLogDays, "Audit-log retention", 365, 3650),
    biometricDaysAfterSeparation: integer(values.biometricDaysAfterSeparation, "Biometric retention", 1, 3650),
    autoDeleteExpiredBiometrics: booleanValue(values.autoDeleteExpiredBiometrics),
  }};

  if (section === "branch") return { section, values: {
    id: uuid(values.id, "Branch"),
    branchCode: text(values.branchCode, "Branch code", 2, 30).toUpperCase(),
    name: text(values.name, "Branch name", 2, 120),
    address: optionalText(values.address, "Branch address", 500),
    contactPhone: optionalText(values.contactPhone, "Branch phone", 40),
    timezone: validTimezone(values.timezone),
    status: oneOf(values.status, "Branch status", ["ACTIVE", "INACTIVE"] as const),
  }};

  if (section === "camera") return { section, values: {
    id: uuid(values.id, "Camera"),
    recognitionThreshold: numberValue(values.recognitionThreshold, "Recognition threshold", 0.2, 0.95),
    cooldownSeconds: integer(values.cooldownSeconds, "Camera cooldown", 15, 3600),
    attendanceMode: oneOf(values.attendanceMode, "Attendance mode", ["ENTRY", "EXIT", "BOTH", "MONITOR"] as const),
    recognitionEnabled: booleanValue(values.recognitionEnabled),
    attendanceEnabled: booleanValue(values.attendanceEnabled),
  }};

  if (section === "role") {
    const permissionCodes = Array.isArray(values.permissionCodes)
      ? [...new Set(values.permissionCodes.map(String).filter((code) => /^[a-z][a-z0-9_.]{2,80}$/.test(code)))].sort()
      : [];
    return { section, values: { id: uuid(values.id, "Role"), permissionCodes } };
  }

  throw new SettingsInputError("Choose a valid settings section.");
}

export function weeklyRulesFor(settings: typeof defaultAttendanceSettings) {
  return Object.fromEntries(dayKeys.map((key, day) => [key, {
    enabled: settings.workingDays.includes(day),
    isWorkDay: settings.workingDays.includes(day),
    startTime: settings.startTime,
    endTime: settings.endTime,
    breakMinutes: settings.breakMinutes,
  }])) as Record<DayKey, { enabled: boolean; isWorkDay: boolean; startTime: string; endTime: string; breakMinutes: number }>;
}

export function mergeObject<T extends Record<string, unknown>>(defaults: T, value: unknown): T {
  return { ...defaults, ...record(value) } as T;
}
