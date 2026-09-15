import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders, redactAuditMetadata } from "@/lib/security";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function localDate(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function daysBefore(value: string, days: number) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function dateSpan(from: string, to: string) {
  return Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const scope = authorization["audit_logs.view"];
  if (!scope) return NextResponse.json({ ok: false, message: "You cannot view audit logs." }, { status: 403 });

  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, policy: "audit-log-read", limit: 180, windowSeconds: 60 });
    if (!rate.allowed) return NextResponse.json(
      { ok: false, message: "Too many audit-log requests. Please try again shortly." },
      { status: 429, headers: rateLimitHeaders(rate) },
    );

    const url = new URL(request.url);
    const today = localDate(tenant.companyTimezone);
    const from = url.searchParams.get("from") ?? daysBefore(today, 29);
    const to = url.searchParams.get("to") ?? today;
    const action = (url.searchParams.get("action") ?? "").trim().slice(0, 120);
    const entityType = (url.searchParams.get("entityType") ?? "").trim().slice(0, 120);
    const search = (url.searchParams.get("search") ?? "").trim().slice(0, 120);
    const page = Math.max(1, Math.min(100_000, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1));
    const pageSize = Math.max(10, Math.min(100, Number.parseInt(url.searchParams.get("pageSize") ?? "30", 10) || 30));
    const direction = url.searchParams.get("direction") === "asc" ? "ASC" : "DESC";
    if (!validDate(from) || !validDate(to) || from > to || dateSpan(from, to) > 366) {
      return NextResponse.json({ ok: false, message: "Choose a valid date range of up to 366 days." }, { status: 400 });
    }

    const values: unknown[] = [tenant.companyId];
    const clauses = ["al.company_id = $1"];
    const add = (sql: string, value: unknown, cast = "") => {
      values.push(value); clauses.push(`${sql} $${values.length}${cast}`);
    };
    if (!scope.companyWide) add("COALESCE(al.metadata ->> 'branchId', '') = ANY(", scope.branchIds, "::text[])");
    values.push(from, tenant.companyTimezone);
    clauses.push(`al.created_at >= ($${values.length - 1}::date AT TIME ZONE $${values.length})`);
    values.push(to, tenant.companyTimezone);
    clauses.push(`al.created_at < (($${values.length - 1}::date + 1) AT TIME ZONE $${values.length})`);
    if (action) add("al.action =", action);
    if (entityType) add("al.entity_type =", entityType);
    if (search) {
      values.push(`%${search}%`);
      const parameter = `$${values.length}`;
      clauses.push(`(al.action ILIKE ${parameter} OR al.entity_type ILIKE ${parameter} OR
        COALESCE(u.full_name, '') ILIKE ${parameter} OR COALESCE(u.email, '') ILIKE ${parameter} OR
        COALESCE(al.entity_id::text, '') ILIKE ${parameter})`);
    }
    const filteredValueCount = values.length;
    values.push(pageSize, (page - 1) * pageSize);
    const where = clauses.join(" AND ");

    const optionValues: unknown[] = [tenant.companyId];
    let optionScope = "";
    if (!scope.companyWide) {
      optionValues.push(scope.branchIds);
      optionScope = "AND COALESCE(al.metadata ->> 'branchId', '') = ANY($2::text[])";
    }

    const [rowsResult, summaryResult, actionsResult, entitiesResult] = await Promise.all([
      pool.query(
        `SELECT al.id::text AS id, al.action, al.entity_type AS "entityType",
                al.entity_id::text AS "entityId", al.request_id AS "requestId",
                al.ip_hash AS "ipHash", al.metadata, al.created_at::text AS "createdAt",
                u.full_name AS "actorName", u.email AS "actorEmail"
         FROM audit_logs al LEFT JOIN users u
           ON u.company_id = al.company_id AND u.id = al.actor_user_id
         WHERE ${where} ORDER BY al.created_at ${direction}, al.id ${direction}
         LIMIT $${filteredValueCount + 1} OFFSET $${filteredValueCount + 2}`,
        values,
      ),
      pool.query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE (al.created_at AT TIME ZONE $${filteredValueCount + 1})::date = $${filteredValueCount + 2}::date)::int AS today,
                count(DISTINCT al.actor_user_id)::int AS actors,
                count(*) FILTER (WHERE al.action = 'reports.exported')::int AS exports
         FROM audit_logs al LEFT JOIN users u
           ON u.company_id = al.company_id AND u.id = al.actor_user_id
         WHERE ${where}`,
        [...values.slice(0, filteredValueCount), tenant.companyTimezone, today],
      ),
      pool.query(
        `SELECT DISTINCT al.action FROM audit_logs al
         WHERE al.company_id = $1 ${optionScope} ORDER BY al.action LIMIT 200`,
        optionValues,
      ),
      pool.query(
        `SELECT DISTINCT al.entity_type AS "entityType" FROM audit_logs al
         WHERE al.company_id = $1 ${optionScope} ORDER BY al.entity_type LIMIT 100`,
        optionValues,
      ),
    ]);

    const summary = summaryResult.rows[0] ?? { total: 0, today: 0, actors: 0, exports: 0 };
    return NextResponse.json({
      ok: true,
      logs: rowsResult.rows.map((row) => ({
        ...row,
        ipHash: row.ipHash ? String(row.ipHash).slice(0, 12) : null,
        metadata: redactAuditMetadata(row.metadata),
      })),
      summary,
      actions: actionsResult.rows.map((row) => String(row.action)),
      entityTypes: entitiesResult.rows.map((row) => String(row.entityType)),
      pagination: { page, pageSize, total: Number(summary.total ?? 0), totalPages: Math.max(1, Math.ceil(Number(summary.total ?? 0) / pageSize)) },
      scope: { companyWide: scope.companyWide, branchCount: scope.branchIds.length },
      organization: { name: tenant.companyName, timezone: tenant.companyTimezone },
      generatedAt: new Date().toISOString(),
    }, { headers: { ...rateLimitHeaders(rate), "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Audit-log load failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load audit logs. Run the Phase 10 SQL migration first." }, { status: 500 });
  }
}
