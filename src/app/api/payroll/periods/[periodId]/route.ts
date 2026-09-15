import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  calculateEmployeePayroll,
  parsePayrollRules,
  replaceCalculatedPayroll,
  type PayrollFrequency,
} from "@/lib/payroll";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext, type PermissionScope } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const actions = new Set(["RECALCULATE", "SUBMIT", "RETURN_TO_DRAFT", "APPROVE", "MARK_PAID", "LOCK"]);

function canAccessPeriod(scope: PermissionScope | undefined, branchIds: string[]) {
  return Boolean(scope && (scope.companyWide || (branchIds.length > 0 && branchIds.every((id) => scope.branchIds.includes(id)))));
}

export async function PATCH(
  request: Request,
  routeContext: { params: Promise<{ periodId: string }> },
) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const { periodId } = await routeContext.params;
  if (!uuidPattern.test(periodId)) return NextResponse.json({ ok: false, message: "Invalid payroll period." }, { status: 400 });
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid payroll action." }, { status: 400 });
  }
  const action = typeof body.action === "string" ? body.action.toUpperCase() : "";
  if (!actions.has(action)) return NextResponse.json({ ok: false, message: "Invalid payroll action." }, { status: 400 });
  const scope = action === "RECALCULATE" || action === "SUBMIT"
    ? authorization["payroll.create"] : authorization["payroll.approve"];
  if (!scope) return NextResponse.json({ ok: false, message: "You cannot perform this payroll action." }, { status: 403 });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const periodResult = await client.query<{
      status: string; periodStart: string; periodEnd: string; payFrequency: PayrollFrequency;
      rulesSnapshot: unknown; branchIds: string[];
    }>(
      `SELECT pp.status, pp.period_start::text AS "periodStart", pp.period_end::text AS "periodEnd",
              pp.pay_frequency AS "payFrequency", pp.rules_snapshot AS "rulesSnapshot",
              COALESCE(scoped."branchIds", ARRAY[]::text[]) AS "branchIds"
       FROM payroll_periods pp
       LEFT JOIN LATERAL (
         SELECT array_agg(DISTINCT pr.branch_id::text) AS "branchIds"
         FROM payroll_records pr WHERE pr.company_id = pp.company_id AND pr.payroll_period_id = pp.id
       ) scoped ON true
       WHERE pp.company_id = $1 AND pp.id = $2 FOR UPDATE OF pp`,
      [tenant.companyId, periodId],
    );
    const period = periodResult.rows[0];
    if (!period) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "Payroll period not found." }, { status: 404 });
    }
    if (!canAccessPeriod(scope, period.branchIds)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ ok: false, message: "This payroll period includes a branch outside your scope." }, { status: 403 });
    }

    if (action === "RECALCULATE") {
      if (period.status !== "DRAFT") {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Only a draft payroll can be recalculated." }, { status: 409 });
      }
      const settingsResult = await client.query<{ payrollSettings: unknown }>(
        `SELECT payroll_settings AS "payrollSettings" FROM companies WHERE id = $1 FOR SHARE`,
        [tenant.companyId],
      );
      const rules = parsePayrollRules(settingsResult.rows[0]?.payrollSettings);
      await client.query(
        `UPDATE payroll_periods SET status = 'CALCULATING', rules_snapshot = $3::jsonb
         WHERE company_id = $1 AND id = $2`,
        [tenant.companyId, periodId, JSON.stringify(rules)],
      );
      const records = await client.query<{ id: string; employeeId: string }>(
        `SELECT id::text AS id, employee_id::text AS "employeeId" FROM payroll_records
         WHERE company_id = $1 AND payroll_period_id = $2 ORDER BY id FOR UPDATE`,
        [tenant.companyId, periodId],
      );
      for (const record of records.rows) {
        const calculation = await calculateEmployeePayroll(client, {
          companyId: tenant.companyId, employeeId: record.employeeId,
          periodStart: period.periodStart, periodEnd: period.periodEnd,
          frequency: period.payFrequency, rules,
        });
        await replaceCalculatedPayroll(client, { companyId: tenant.companyId, recordId: record.id, calculation });
      }
      await client.query(`UPDATE payroll_periods SET status = 'DRAFT' WHERE company_id = $1 AND id = $2`, [tenant.companyId, periodId]);
    } else if (action === "SUBMIT") {
      if (period.status !== "DRAFT") {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Only a draft payroll can be submitted." }, { status: 409 });
      }
      const rules = parsePayrollRules(period.rulesSnapshot);
      const check = await client.query<{ incompleteDays: number; recordCount: number }>(
        `SELECT COALESCE(sum(incomplete_days),0)::int AS "incompleteDays", count(*)::int AS "recordCount"
         FROM payroll_records WHERE company_id = $1 AND payroll_period_id = $2`,
        [tenant.companyId, periodId],
      );
      if (!rules.settingsReviewed) {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Review Payroll settings, then click Recalculate before submitting." }, { status: 409 });
      }
      if (!check.rows[0]?.recordCount || check.rows[0].incompleteDays > 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Resolve incomplete attendance before submitting this payroll." }, { status: 409 });
      }
      await client.query(
        `UPDATE payroll_periods SET status = 'FOR_REVIEW', submitted_by_user_id = $3, submitted_at = now()
         WHERE company_id = $1 AND id = $2`, [tenant.companyId, periodId, tenant.userId],
      );
    } else if (action === "RETURN_TO_DRAFT") {
      if (period.status !== "FOR_REVIEW") {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Only payroll for review can return to draft." }, { status: 409 });
      }
      await client.query(
        `UPDATE payroll_periods SET status = 'DRAFT', submitted_by_user_id = NULL, submitted_at = NULL
         WHERE company_id = $1 AND id = $2`, [tenant.companyId, periodId],
      );
    } else if (action === "APPROVE") {
      if (period.status !== "FOR_REVIEW") {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "This payroll is not ready for approval." }, { status: 409 });
      }
      const incomplete = await client.query<{ count: number }>(
        `SELECT COALESCE(sum(incomplete_days),0)::int AS count FROM payroll_records
         WHERE company_id = $1 AND payroll_period_id = $2`, [tenant.companyId, periodId],
      );
      if ((incomplete.rows[0]?.count ?? 0) > 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Incomplete attendance prevents approval." }, { status: 409 });
      }
      await client.query(
        `UPDATE payroll_periods SET status = 'APPROVED', approved_by_user_id = $3, approved_at = now()
         WHERE company_id = $1 AND id = $2`, [tenant.companyId, periodId, tenant.userId],
      );
    } else if (action === "MARK_PAID") {
      if (period.status !== "APPROVED") {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Approve this payroll before marking it paid." }, { status: 409 });
      }
      await client.query(
        `UPDATE payroll_periods SET status = 'PAID', paid_by_user_id = $3, paid_at = now()
         WHERE company_id = $1 AND id = $2`, [tenant.companyId, periodId, tenant.userId],
      );
    } else if (action === "LOCK") {
      if (!new Set(["APPROVED", "PAID"]).has(period.status)) {
        await client.query("ROLLBACK");
        return NextResponse.json({ ok: false, message: "Only approved or paid payroll can be locked." }, { status: 409 });
      }
      await client.query(
        `UPDATE payroll_periods SET status = 'LOCKED', locked_by_user_id = $3, locked_at = now()
         WHERE company_id = $1 AND id = $2`, [tenant.companyId, periodId, tenant.userId],
      );
    }

    await client.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,$3,'payroll_period',$4,jsonb_build_object('previousStatus',$5::text))`,
      [tenant.companyId, tenant.userId, `payroll.${action.toLowerCase()}`, periodId, period.status],
    );
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("Payroll action failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to update the payroll period." }, { status: 500 });
  } finally {
    client.release();
  }
}
