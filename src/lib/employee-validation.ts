export const employmentStatuses = [
  "PROBATIONARY",
  "REGULAR",
  "INACTIVE",
  "RESIGNED",
  "TERMINATED",
] as const;

export const employmentTypes = [
  "FULL_TIME",
  "PART_TIME",
  "CONTRACT",
  "OTHER",
] as const;

export const salaryTypes = ["DAILY", "HOURLY", "MONTHLY"] as const;

export type EmploymentStatus = (typeof employmentStatuses)[number];
export type EmploymentType = (typeof employmentTypes)[number];
export type SalaryType = (typeof salaryTypes)[number];

export type EmployeePayload = {
  branchId: string;
  employeeNumber: string;
  firstName: string;
  middleName: string;
  lastName: string;
  email: string;
  phone: string;
  address: string;
  birthDate: string | null;
  position: string;
  department: string;
  dateHired: string;
  employmentStatus: EmploymentStatus;
  employmentType: EmploymentType;
  salary: {
    type: SalaryType;
    rate: number;
    effectiveFrom: string;
  } | null;
};

type ParseResult =
  | { ok: true; data: EmployeePayload }
  | { ok: false; message: string };

function text(value: unknown, maximum: number) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

function isDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

export function parseEmployeePayload(value: unknown): ParseResult {
  if (typeof value !== "object" || value === null) {
    return { ok: false, message: "The employee form data is invalid." };
  }

  const body = value as Record<string, unknown>;
  const branchId = text(body.branchId, 36);
  const employeeNumber = text(body.employeeNumber, 40).toUpperCase();
  const firstName = text(body.firstName, 100);
  const middleName = text(body.middleName, 100);
  const lastName = text(body.lastName, 100);
  const email = text(body.email, 254).toLowerCase();
  const phone = text(body.phone, 40);
  const address = text(body.address, 500);
  const birthDateText = text(body.birthDate, 10);
  const position = text(body.position, 120);
  const department = text(body.department, 120);
  const dateHired = text(body.dateHired, 10);
  const employmentStatus = text(body.employmentStatus, 30) as EmploymentStatus;
  const employmentType = text(body.employmentType, 30) as EmploymentType;

  if (!isUuid(branchId)) {
    return { ok: false, message: "Select a valid branch." };
  }

  if (!/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(employeeNumber)) {
    return {
      ok: false,
      message: "Employee number must use 2–40 letters, numbers, _ or -.",
    };
  }

  if (firstName.length < 1 || lastName.length < 1 || position.length < 2) {
    return {
      ok: false,
      message: "First name, last name, and position are required.",
    };
  }

  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, message: "Enter a valid employee email address." };
  }

  if (!isDate(dateHired)) {
    return { ok: false, message: "Enter a valid hiring date." };
  }

  if (birthDateText && !isDate(birthDateText)) {
    return { ok: false, message: "Enter a valid birth date." };
  }

  if (!employmentStatuses.includes(employmentStatus)) {
    return { ok: false, message: "Select a valid employment status." };
  }

  if (!employmentTypes.includes(employmentType)) {
    return { ok: false, message: "Select a valid employment type." };
  }

  let salary: EmployeePayload["salary"] = null;

  if (typeof body.salary === "object" && body.salary !== null) {
    const salaryInput = body.salary as Record<string, unknown>;
    const type = text(salaryInput.type, 20) as SalaryType;
    const effectiveFrom = text(salaryInput.effectiveFrom, 10);
    const rate = Number(salaryInput.rate);

    if (!salaryTypes.includes(type) || !Number.isFinite(rate) || rate <= 0) {
      return { ok: false, message: "Enter a valid salary type and rate." };
    }

    if (rate > 999999999999.99) {
      return { ok: false, message: "The salary rate is outside the allowed range." };
    }

    if (!isDate(effectiveFrom)) {
      return { ok: false, message: "Enter a valid salary effective date." };
    }

    salary = { type, rate: Math.round(rate * 100) / 100, effectiveFrom };
  }

  return {
    ok: true,
    data: {
      branchId,
      employeeNumber,
      firstName,
      middleName,
      lastName,
      email,
      phone,
      address,
      birthDate: birthDateText || null,
      position,
      department,
      dateHired,
      employmentStatus,
      employmentType,
      salary,
    },
  };
}

export function salaryColumns(type: SalaryType, rate: number) {
  return {
    dailyRate: type === "DAILY" ? rate : null,
    hourlyRate: type === "HOURLY" ? rate : null,
    monthlySalary: type === "MONTHLY" ? rate : null,
  };
}
