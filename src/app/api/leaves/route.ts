import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { calculateLeaveDates, validLeaveDate } from "@/lib/leave";
import { pool } from "@/lib/postgres";
import {
  canAccessBranch,
  getAuthorizationMap,
  getTenantContext,
  type PermissionScope,
} from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const statuses = new Set(["PENDING", "APPROVED", "REJECTED", "CANCELLED"]);
const portions = new Set(["FULL_DAY", "FIRST_HALF", "SECOND_HALF"]);

function unionScopes(scopes: Array<PermissionScope | undefined>): PermissionScope {
  return {
    companyWide: scopes.some((scope) => scope?.companyWide),
    branchIds: [...new Set(scopes.flatMap((scope) => scope?.branchIds ?? []))],
  };
}

function currentYear(timezone: string) {
  return Number(new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric" }).format(new Date()));
}

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const viewScope = authorization["leaves.view"];
  if (!viewScope) return NextResponse.json({ ok: false, message: "You cannot view leave records." }, { status: 403 });

  const url = new URL(request.url);
  const requestedYear = Number(url.searchParams.get("year"));
  const year = Number.isInteger(requestedYear) && requestedYear >= 2000 && requestedYear <= 2200
    ? requestedYear : currentYear(tenant.companyTimezone);
  const status = (url.searchParams.get("status") ?? "").toUpperCase();
  const search = (url.searchParams.get("search") ?? "").trim().slice(0, 80);
  const branchId = (url.searchParams.get("branchId") ?? "").trim();
  const requestedPage = Number(url.searchParams.get("page"));
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const limit = 20;
  if (status && !statuses.has(status)) return NextResponse.json({ ok: false, message: "Invalid leave status filter." }, { status: 400 });
  if (branchId && (!uuidPattern.test(branchId) || !canAccessBranch(viewScope, branchId))) {
    return NextResponse.json({ ok: false, message: "The branch filter is unavailable." }, { status: 400 });
  }

  const parameters: unknown[] = [tenant.companyId, year];
  const conditions = ["lr.company_id = $1", "EXTRACT(YEAR FROM lr.start_date)::int = $2"];
  if (!viewScope.companyWide) {
    parameters.push(viewScope.branchIds);
    conditions.push(`lr.branch_id = ANY($${parameters.length}::uuid[])`);
  }
  if (branchId) {
    parameters.push(branchId);
    conditions.push(`lr.branch_id = $${parameters.length}`);
  }
  if (status) {
    parameters.push(status);
    conditions.push(`lr.status = $${parameters.length}`);
  }
  if (search) {
    parameters.push(`%${search}%`);
    const index = parameters.length;
    conditions.push(`(e.employee_number ILIKE $${index} OR concat_ws(' ', e.first_name, e.middle_name, e.last_name) ILIKE $${index})`);
  }

  const rosterScope = unionScopes([
    viewScope,
    authorization["leaves.request"],
    authorization["leaves.approve"],
  ]);
  try {
    const rosterParameters: unknown[] = [tenant.companyId];
    let rosterCondition = "";
    if (!rosterScope.companyWide) {
      rosterParameters.push(rosterScope.branchIds);
      rosterCondition = "AND e.branch_id = ANY($2::uuid[])";
    }
    const branchParameters: unknown[] = [tenant.companyId];
    let branchCondition = "";
    if (!viewScope.companyWide) {
      branchParameters.push(viewScope.branchIds);
      branchCondition = "AND b.id = ANY($2::uuid[])";
    }

    const [requestRows, totalRows, types, employees, branches] = await Promise.all([
      pool.query(
        `SELECT lr.id::text AS id, lr.employee_id::text AS "employeeId",
                lr.branch_id::text AS "branchId", e.employee_number AS "employeeNumber",
                concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName",
                e.position, b.name AS "branchName", lt.id::text AS "leaveTypeId",
                lt.name AS "leaveTypeName", lt.color, lt.is_paid AS "isPaid",
                lr.start_date::text AS "startDate", lr.end_date::text AS "endDate",
                lr.requested_days::float8 AS "requestedDays", lr.portion, lr.reason,
                lr.status, lr.review_note AS "reviewNote", lr.created_at::text AS "createdAt",
                lr.reviewed_at::text AS "reviewedAt",
                reviewer.full_name AS "reviewedBy"
         FROM leave_requests lr
         JOIN employees e ON e.company_id = lr.company_id AND e.id = lr.employee_id
         JOIN branches b ON b.company_id = lr.company_id AND b.id = lr.branch_id
         JOIN leave_types lt ON lt.company_id = lr.company_id AND lt.id = lr.leave_type_id
         LEFT JOIN users reviewer ON reviewer.company_id = lr.company_id AND reviewer.id = lr.reviewed_by_user_id
         WHERE ${conditions.join(" AND ")}
         ORDER BY (lr.status = 'PENDING') DESC, lr.start_date DESC, lr.created_at DESC
         LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        parameters,
      ),
      pool.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM leave_requests lr
         JOIN employees e ON e.company_id = lr.company_id AND e.id = lr.employee_id
         WHERE ${conditions.join(" AND ")}`,
        parameters,
      ),
      pool.query(
        `SELECT id::text AS id, code, name, color, is_paid AS "isPaid",
                default_annual_balance::float8 AS "defaultAnnualBalance",
                tracks_balance AS "tracksBalance", allow_half_day AS "allowHalfDay", status
         FROM leave_types WHERE company_id = $1 ORDER BY (status = 'ACTIVE') DESC, name`,
        [tenant.companyId],
      ),
      pool.query(
        `SELECT e.id::text AS id, e.employee_number AS "employeeNumber",
                concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS name,
                e.branch_id::text AS "branchId", b.name AS "branchName"
         FROM employees e JOIN branches b ON b.company_id = e.company_id AND b.id = e.branch_id
         WHERE e.company_id = $1 AND e.deleted_at IS NULL
           AND e.employment_status IN ('PROBATIONARY','REGULAR') ${rosterCondition}
         ORDER BY e.last_name, e.first_name`,
        rosterParameters,
      ),
      pool.query(
        `SELECT b.id::text AS id, b.name, b.branch_code AS code FROM branches b
         WHERE b.company_id = $1 AND b.status = 'ACTIVE' AND b.deleted_at IS NULL ${branchCondition}
         ORDER BY b.name`,
        branchParameters,
      ),
    ]);

    const employeeRows = employees.rows as Array<{ id: string; branchId: string }>;
    const requestedBalanceEmployee = url.searchParams.get("balanceEmployeeId") ?? "";
    const selectedBalanceEmployeeId = employeeRows.some((employee) => employee.id === requestedBalanceEmployee)
      ? requestedBalanceEmployee : employeeRows[0]?.id ?? "";
    const balances = selectedBalanceEmployeeId
      ? await pool.query(
          `SELECT lt.id::text AS "leaveTypeId", lt.name AS "leaveTypeName", lt.color,
                  lt.tracks_balance AS "tracksBalance",
                  COALESCE(lb.opening_balance, lt.default_annual_balance)::float8 AS "openingBalance",
                  COALESCE(lb.used_balance, 0)::float8 AS "usedBalance",
                  COALESCE(lb.adjusted_balance, 0)::float8 AS "adjustedBalance",
                  (COALESCE(lb.opening_balance, lt.default_annual_balance)
                   + COALESCE(lb.adjusted_balance, 0) - COALESCE(lb.used_balance, 0))::float8 AS available
           FROM leave_types lt
           LEFT JOIN leave_balances lb ON lb.company_id = lt.company_id
             AND lb.leave_type_id = lt.id AND lb.employee_id = $2 AND lb.balance_year = $3
           WHERE lt.company_id = $1 AND lt.status = 'ACTIVE' ORDER BY lt.name`,
          [tenant.companyId, selectedBalanceEmployeeId, year],
        ) : { rows: [] };

    const summaryParameters: unknown[] = [tenant.companyId, year, tenant.companyTimezone];
    let summaryScope = "";
    if (!viewScope.companyWide) {
      summaryParameters.push(viewScope.branchIds);
      summaryScope += ` AND branch_id = ANY($${summaryParameters.length}::uuid[])`;
    }
    if (branchId) {
      summaryParameters.push(branchId);
      summaryScope += ` AND branch_id = $${summaryParameters.length}`;
    }
    const summary = await pool.query(
      `SELECT count(*) FILTER (WHERE status = 'PENDING')::int AS pending,
              count(*) FILTER (WHERE status = 'APPROVED')::int AS approved,
              COALESCE(sum(requested_days) FILTER (WHERE status = 'APPROVED'), 0)::float8 AS "approvedDays",
              count(*) FILTER (WHERE status = 'APPROVED'
                AND (now() AT TIME ZONE $3)::date BETWEEN start_date AND end_date)::int AS "onLeaveToday"
       FROM leave_requests WHERE company_id = $1
         AND EXTRACT(YEAR FROM start_date)::int = $2 ${summaryScope}`,
      summaryParameters,
    );

    return NextResponse.json({
      ok: true,
      year,
      requests: requestRows.rows,
      types: types.rows,
      employees: employees.rows,
      branches: branches.rows,
      balances: balances.rows,
      selectedBalanceEmployeeId,
      summary: summary.rows[0],
      capabilities: {
        request: Boolean(authorization["leaves.request"]),
        approve: Boolean(authorization["leaves.approve"]),
        manageCompanySettings: Boolean(authorization["leaves.approve"]?.companyWide),
      },
      scopes: {
        request: authorization["leaves.request"] ?? null,
        approve: authorization["leaves.approve"] ?? null,
      },
      pagination: { page, limit, total: totalRows.rows[0]?.total ?? 0 },
    }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Leave list failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load leave management." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const requestScope = authorization["leaves.request"];
  if (!requestScope) return NextResponse.json({ ok: false, message: "You cannot submit leave requests." }, { status: 403 });
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid leave request." }, { status: 400 });
  }
  const employeeId = typeof body.employeeId === "string" ? body.employeeId : "";
  const leaveTypeId = typeof body.leaveTypeId === "string" ? body.leaveTypeId : "";
  const startDate = typeof body.startDate === "string" ? body.startDate : "";
  const endDate = typeof body.endDate === "string" ? body.endDate : "";
  const portion = typeof body.portion === "string" ? body.portion : "FULL_DAY";
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
  if (!uuidPattern.test(employeeId) || !uuidPattern.test(leaveTypeId) ||
      !validLeaveDate(startDate) || !validLeaveDate(endDate) || startDate > endDate ||
      startDate.slice(0, 4) !== endDate.slice(0, 4) || !portions.has(portion) || reason.length < 3 ||
      (portion !== "FULL_DAY" && startDate !== endDate)) {
    return NextResponse.json({ ok: false, message: "Complete the employee, type, dates, portion, and reason. Requests must stay within one calendar year." }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`${tenant.companyId}:${employeeId}`]);
    const calculated = await calculateLeaveDates(client, tenant.companyId, employeeId, startDate, endDate, portion);
    if (!canAccessBranch(requestScope, calculated.branchId)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "The employee is outside your leave-request scope." }, { status: 403 });
    }
    if (!calculated.requestedDays) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "The selected range contains no scheduled workdays." }, { status: 400 });
    }
    const typeResult = await client.query<{ allowHalfDay: boolean }>(
      `SELECT allow_half_day AS "allowHalfDay" FROM leave_types
       WHERE company_id = $1 AND id = $2 AND status = 'ACTIVE' FOR SHARE`,
      [tenant.companyId, leaveTypeId],
    );
    if (!typeResult.rows[0] || (portion !== "FULL_DAY" && !typeResult.rows[0].allowHalfDay)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "The selected leave type or portion is unavailable." }, { status: 400 });
    }
    const overlap = await client.query(
      `SELECT id FROM leave_requests WHERE company_id = $1 AND employee_id = $2
         AND status IN ('PENDING','APPROVED')
         AND daterange(start_date, end_date, '[]') && daterange($3::date, $4::date, '[]') LIMIT 1`,
      [tenant.companyId, employeeId, startDate, endDate],
    );
    if (overlap.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "This employee already has a pending or approved request covering these dates." }, { status: 409 });
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO leave_requests (
         company_id, branch_id, employee_id, leave_type_id, start_date, end_date,
         requested_days, portion, reason, status, submitted_by_user_id, request_metadata
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'PENDING',$10,$11::jsonb) RETURNING id::text AS id`,
      [tenant.companyId, calculated.branchId, employeeId, leaveTypeId, startDate, endDate,
       calculated.requestedDays, portion, reason, tenant.userId,
       JSON.stringify({ workDates: calculated.dates, calculationVersion: "phase7-v1" })],
    );
    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,'leave.request_submitted','leave_request',$3,
         jsonb_build_object('employeeId',$4::text,'branchId',$5::text,'leaveTypeId',$6::text,
           'startDate',$7::text,'endDate',$8::text,'requestedDays',$9::numeric))`,
      [tenant.companyId, tenant.userId, inserted.rows[0].id, employeeId, calculated.branchId,
       leaveTypeId, startDate, endDate, calculated.requestedDays],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true, requestId: inserted.rows[0].id, requestedDays: calculated.requestedDays }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Leave submission failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to submit the leave request." }, { status: 500 });
  } finally { client.release(); }
}
