import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import {
  canAccessBranch,
  getAuthorizationMap,
  getTenantContext,
  type PermissionScope,
} from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

function unionScopes(scopes: Array<PermissionScope | undefined>) {
  return {
    companyWide: scopes.some((scope) => scope?.companyWide),
    branchIds: [...new Set(scopes.flatMap((scope) => scope?.branchIds ?? []))],
  };
}

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return NextResponse.json(
      { ok: false, message: "Authentication is required." },
      { status: 401 },
    );
  }

  const tenant = await getTenantContext(session.user.id);
  if (!tenant) {
    return NextResponse.json(
      { ok: false, message: "Company setup is required." },
      { status: 403 },
    );
  }

  const authorization = await getAuthorizationMap(tenant);
  const viewScope = authorization["attendance.view"];
  if (!viewScope) {
    return NextResponse.json(
      { ok: false, message: "You do not have permission to view attendance." },
      { status: 403 },
    );
  }

  const url = new URL(request.url);
  const requestedDate = url.searchParams.get("date") ?? "";
  const search = (url.searchParams.get("search") ?? "").trim().slice(0, 80);
  const branchId = (url.searchParams.get("branchId") ?? "").trim();
  const requestedPage = Number(url.searchParams.get("page") ?? "1");
  const page = Number.isSafeInteger(requestedPage) ? Math.max(1, Math.min(requestedPage, 10_000)) : 1;
  const pageSize = 50;
  const date = validDate(requestedDate)
    ? requestedDate
    : new Intl.DateTimeFormat("en-CA", {
        timeZone: tenant.companyTimezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());

  if (branchId && (!uuidPattern.test(branchId) || !canAccessBranch(viewScope, branchId))) {
    return NextResponse.json(
      { ok: false, message: "The branch filter is not available." },
      { status: 400 },
    );
  }

  const parameters: unknown[] = [tenant.companyId, date];
  const conditions = [
    "e.company_id = $1",
    "e.deleted_at IS NULL",
    "e.employment_status IN ('PROBATIONARY','REGULAR')",
  ];

  if (!viewScope.companyWide) {
    parameters.push(viewScope.branchIds);
    conditions.push(`e.branch_id = ANY($${parameters.length}::uuid[])`);
  }

  if (branchId) {
    parameters.push(branchId);
    conditions.push(`e.branch_id = $${parameters.length}`);
  }

  if (search) {
    parameters.push(`%${search}%`);
    const index = parameters.length;
    conditions.push(`(
      e.employee_number ILIKE $${index}
      OR concat_ws(' ', e.first_name, e.middle_name, e.last_name) ILIKE $${index}
      OR e.position ILIKE $${index}
    )`);
  }

  try {
    const daysQuery = pool.query(
      `
        SELECT
          ad.id::text AS "attendanceDayId",
          e.id::text AS "employeeId",
          e.employee_number AS "employeeNumber",
          concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName",
          e.position,
          e.branch_id::text AS "branchId",
          b.name AS "branchName",
          b.branch_code AS "branchCode",
          COALESCE(ad.status, 'NO_RECORD') AS status,
          ad.regular_minutes AS "regularMinutes",
          ad.overtime_minutes AS "overtimeMinutes",
          ad.late_minutes AS "lateMinutes",
          ad.undertime_minutes AS "undertimeMinutes",
          ad.break_minutes AS "breakMinutes",
          ad.first_time_in::text AS "firstTimeIn",
          ad.last_time_out::text AS "lastTimeOut",
          ad.approved_at::text AS "approvedAt",
          COALESCE(events.event_count, 0)::int AS "eventCount",
          COALESCE(corrections.has_pending, false) AS "hasPendingCorrection"
        FROM employees e
        JOIN branches b
          ON b.company_id = e.company_id
         AND b.id = e.branch_id
        LEFT JOIN attendance_days ad
          ON ad.company_id = e.company_id
         AND ad.employee_id = e.id
         AND ad.work_date = $2::date
        LEFT JOIN LATERAL (
          SELECT count(*)::int AS event_count
          FROM attendance_events ae
          WHERE ae.company_id = e.company_id
            AND ae.employee_id = e.id
            AND ae.decision = 'ACCEPTED'
            AND ae.captured_at >= ($2::date AT TIME ZONE $${parameters.length + 1})
            AND ae.captured_at < (($2::date + interval '1 day') AT TIME ZONE $${parameters.length + 1})
        ) events ON true
        LEFT JOIN LATERAL (
          SELECT true AS has_pending
          FROM attendance_corrections ac
          WHERE ac.company_id = e.company_id
            AND ac.attendance_day_id = ad.id
            AND ac.status = 'PENDING'
          LIMIT 1
        ) corrections ON true
        WHERE ${conditions.join(" AND ")}
        ORDER BY e.last_name ASC, e.first_name ASC
        LIMIT $${parameters.length + 2} OFFSET $${parameters.length + 3}
      `,
      [...parameters, tenant.companyTimezone, pageSize, (page - 1) * pageSize],
    );

    // Totals apply to the complete filtered roster, while row details are paginated.
    const totalsQuery = pool.query<{
      roster: number; present: number; late: number; incomplete: number;
      noRecord: number; overtimeMinutes: number;
    }>(`
      SELECT count(*)::int AS roster,
        count(*) FILTER (WHERE ad.status IN ('PRESENT','LATE'))::int AS present,
        count(*) FILTER (WHERE ad.status = 'LATE')::int AS late,
        count(*) FILTER (WHERE ad.status = 'INCOMPLETE')::int AS incomplete,
        count(*) FILTER (WHERE ad.status IS NULL OR ad.status = 'NO_RECORD')::int AS "noRecord",
        coalesce(sum(ad.overtime_minutes),0)::int AS "overtimeMinutes"
      FROM employees e
      LEFT JOIN attendance_days ad
        ON ad.company_id = e.company_id AND ad.employee_id = e.id AND ad.work_date = $2::date
      WHERE ${conditions.join(" AND ")}
    `, parameters);

    const rosterScope = unionScopes([
      viewScope,
      authorization["attendance.edit"],
      authorization["attendance.approve"],
    ]);
    const rosterParameters: unknown[] = [tenant.companyId];
    let rosterCondition = "";
    if (!rosterScope.companyWide) {
      rosterParameters.push(rosterScope.branchIds);
      rosterCondition = "AND id = ANY($2::uuid[])";
    }

    const branchesQuery = pool.query(
      `
        SELECT id::text AS id, name, branch_code AS code
        FROM branches
        WHERE company_id = $1
          AND status = 'ACTIVE'
          AND deleted_at IS NULL
          ${rosterCondition}
        ORDER BY name ASC
      `,
      rosterParameters,
    );

    const editScope = authorization["attendance.edit"];
    const employeeParameters: unknown[] = [tenant.companyId];
    let employeeScopeCondition = "AND false";
    if (editScope?.companyWide) {
      employeeScopeCondition = "";
    } else if (editScope?.branchIds.length) {
      employeeParameters.push(editScope.branchIds);
      employeeScopeCondition = "AND e.branch_id = ANY($2::uuid[])";
    }

    const employeesQuery = pool.query(
      `
        SELECT
          e.id::text AS id,
          e.employee_number AS "employeeNumber",
          concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS name,
          e.branch_id::text AS "branchId",
          b.name AS "branchName"
        FROM employees e
        JOIN branches b ON b.company_id = e.company_id AND b.id = e.branch_id
        WHERE e.company_id = $1
          AND e.deleted_at IS NULL
          AND e.employment_status IN ('PROBATIONARY','REGULAR')
          ${employeeScopeCondition}
        ORDER BY e.last_name ASC, e.first_name ASC
      `,
      employeeParameters,
    );

    const approveScope = authorization["attendance.approve"];
    const correctionParameters: unknown[] = [tenant.companyId];
    let correctionScopeCondition = "AND false";
    if (approveScope?.companyWide) {
      correctionScopeCondition = "";
    } else if (approveScope?.branchIds.length) {
      correctionParameters.push(approveScope.branchIds);
      correctionScopeCondition = "AND ac.branch_id = ANY($2::uuid[])";
    }

    const correctionsQuery = pool.query(
      `
        SELECT
          ac.id::text AS id,
          ac.attendance_day_id::text AS "attendanceDayId",
          ac.employee_id::text AS "employeeId",
          concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName",
          e.employee_number AS "employeeNumber",
          b.name AS "branchName",
          ad.work_date::text AS "workDate",
          ac.reason,
          ac.proposed_status AS "proposedStatus",
          ac.proposed_first_time_in::text AS "proposedFirstTimeIn",
          ac.proposed_last_time_out::text AS "proposedLastTimeOut",
          ac.proposed_regular_minutes AS "proposedRegularMinutes",
          ac.proposed_overtime_minutes AS "proposedOvertimeMinutes",
          ac.proposed_late_minutes AS "proposedLateMinutes",
          ac.proposed_undertime_minutes AS "proposedUndertimeMinutes",
          ac.proposed_break_minutes AS "proposedBreakMinutes",
          ac.created_at::text AS "createdAt"
        FROM attendance_corrections ac
        JOIN attendance_days ad
          ON ad.company_id = ac.company_id
         AND ad.id = ac.attendance_day_id
        JOIN employees e
          ON e.company_id = ac.company_id
         AND e.id = ac.employee_id
        JOIN branches b
          ON b.company_id = ac.company_id
         AND b.id = ac.branch_id
        WHERE ac.company_id = $1
          AND ac.status = 'PENDING'
          ${correctionScopeCondition}
        ORDER BY ac.created_at ASC
        LIMIT 50
      `,
      correctionParameters,
    );

    const [daysResult, totalsResult, branchesResult, employeesResult, correctionsResult] =
      await Promise.all([daysQuery, totalsQuery, branchesQuery, employeesQuery, correctionsQuery]);
    const rows = daysResult.rows as Array<Record<string, unknown>>;
    return NextResponse.json({
      ok: true,
      date,
      page,
      pageSize,
      totalRows: totalsResult.rows[0]?.roster ?? 0,
      attendance: rows,
      branches: branchesResult.rows,
      employees: employeesResult.rows,
      pendingCorrections: correctionsResult.rows,
      summary: totalsResult.rows[0],
      capabilities: {
        edit: Boolean(editScope),
        approve: Boolean(approveScope),
      },
      scopes: {
        view: viewScope,
        edit: editScope ?? null,
        approve: approveScope ?? null,
      },
    });
  } catch (error) {
    console.error(
      "Attendance page query failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );
    return NextResponse.json(
      { ok: false, message: "Unable to load attendance." },
      { status: 500 },
    );
  }
}
