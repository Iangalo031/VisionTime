import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders, requestSecurityContext } from "@/lib/security";
import {
  makeCsv,
  parseReportFilters,
  queryAttendance,
  queryPayroll,
  ReportInputError,
} from "@/lib/reports";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function localDate(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

function attendanceCsv(rows: Array<Record<string, unknown>>) {
  return makeCsv(
    ["Date", "Employee No.", "Employee", "Branch", "Department", "Employment Status", "Attendance Status", "Time In", "Time Out", "Regular Minutes", "OT Minutes", "Late Minutes", "Undertime Minutes", "Break Minutes"],
    rows.map((row) => [
      row.workDate, row.employeeNumber, row.employeeName, row.branchName, row.department,
      row.employmentStatus, row.status, row.firstTimeIn, row.lastTimeOut, row.regularMinutes,
      row.overtimeMinutes, row.lateMinutes, row.undertimeMinutes, row.breakMinutes,
    ]),
  );
}

function payrollCsv(rows: Array<Record<string, unknown>>) {
  return makeCsv(
    ["Pay Date", "Period", "Period Start", "Period End", "Payroll Status", "Employee No.", "Employee", "Branch", "Department", "Employment Status", "Salary Type", "Days Worked", "OT Hours", "Basic Pay", "Gross Pay", "Deductions", "Net Pay"],
    rows.map((row) => [
      row.payDate, row.periodName, row.periodStart, row.periodEnd, row.status, row.employeeNumber,
      row.employeeName, row.branchName, row.department, row.employmentStatus, row.salaryType,
      row.daysWorked, row.overtimeHours, row.basicPay, row.grossPay, row.totalDeductions, row.netPay,
    ]),
  );
}

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const scope = authorization["reports.view"];
  if (!scope) return NextResponse.json({ ok: false, message: "You cannot export reports." }, { status: 403 });

  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, policy: "report-export", limit: 15, windowSeconds: 60 });
    if (!rate.allowed) return NextResponse.json(
      { ok: false, message: "Too many exports. Please wait before trying again." },
      { status: 429, headers: rateLimitHeaders(rate) },
    );
    const filters = parseReportFilters(new URL(request.url), localDate(tenant.companyTimezone));
    if (filters.report === "overview") {
      throw new ReportInputError("Choose Attendance or Payroll before exporting.");
    }
    const result = filters.report === "attendance"
      ? await queryAttendance(tenant.companyId, filters, scope, 10_000)
      : await queryPayroll(tenant.companyId, filters, scope, 10_000);
    const rows = result.rows as Array<Record<string, unknown>>;
    const csv = filters.report === "attendance" ? attendanceCsv(rows) : payrollCsv(rows);
    const filename = `visiontime-${filters.report}-${filters.from}-to-${filters.to}.csv`;

    const trace = requestSecurityContext(request);
    await pool.query(
      `INSERT INTO audit_logs (
         company_id, actor_user_id, action, entity_type, request_id, ip_hash, metadata
       ) VALUES ($1, $2, 'reports.exported', 'report', $3, $4, $5::jsonb)`,
      [tenant.companyId, tenant.userId, trace.requestId, trace.ipHash, JSON.stringify({
        report: filters.report,
        from: filters.from,
        to: filters.to,
        branchId: filters.branchId || null,
        employeeId: filters.employeeId || null,
        rowCount: rows.length,
        capped: rows.length === 10_000,
      })],
    );

    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
        ...rateLimitHeaders(rate),
      },
    });
  } catch (error) {
    if (error instanceof ReportInputError) {
      return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    }
    console.error("Report export failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to export this report." }, { status: 500 });
  }
}
