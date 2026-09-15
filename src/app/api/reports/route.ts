import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  parseReportFilters,
  queryAttendance,
  queryOverview,
  queryPayroll,
  queryReportMetadata,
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

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const scope = authorization["reports.view"];
  if (!scope) return NextResponse.json({ ok: false, message: "You cannot view reports." }, { status: 403 });

  try {
    const today = localDate(tenant.companyTimezone);
    const filters = parseReportFilters(new URL(request.url), today);
    const [metadata, reportData] = await Promise.all([
      queryReportMetadata(tenant.companyId, scope),
      filters.report === "attendance"
        ? queryAttendance(tenant.companyId, filters, scope)
        : filters.report === "payroll"
          ? queryPayroll(tenant.companyId, filters, scope)
          : queryOverview(tenant.companyId, filters, scope, today),
    ]);
    return NextResponse.json({
      ok: true,
      report: filters.report,
      filters,
      metadata,
      data: reportData,
      organization: {
        name: tenant.companyName,
        timezone: tenant.companyTimezone,
        currency: tenant.companyCurrency,
      },
      generatedAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    if (error instanceof ReportInputError) {
      return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    }
    console.error("Reports load failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load reports." }, { status: 500 });
  }
}
