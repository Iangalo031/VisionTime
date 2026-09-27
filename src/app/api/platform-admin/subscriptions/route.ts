import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { isPlatformAdmin, type PlanCode } from "@/lib/subscriptions";
import { getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function admin(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session || !(await isPlatformAdmin(session.user.email))) return null;
  // The platform owner must still be an authenticated VisionTime tenant;
  // platform_admins elevates access above that company boundary.
  if (!(await getTenantContext(session.user.id))) return null;
  return session;
}

export async function GET(request: Request) {
  if (!await admin(request)) return NextResponse.json({ ok: false, message: "Platform administrator access is required." }, { status: 403 });
  const result = await pool.query(`
    SELECT s.id::text AS "id", c.id::text AS "companyId", c.name AS "companyName", c.contact_email AS "contactEmail",
      s.plan_code AS "planCode", s.status, s.branch_limit AS "branchLimit", s.trial_ends_at AS "trialEndsAt",
      s.current_period_ends_at AS "currentPeriodEndsAt", s.provider,
      (SELECT count(*)::int FROM branches b WHERE b.company_id = c.id AND b.status = 'ACTIVE') AS "activeBranches",
      (SELECT count(*)::int FROM subscription_payments p WHERE p.company_id = c.id AND p.status = 'PENDING') AS "pendingPayments"
    FROM company_subscriptions s JOIN companies c ON c.id = s.company_id
    WHERE c.deleted_at IS NULL ORDER BY s.updated_at DESC, c.name ASC`);
  return NextResponse.json({ ok: true, subscriptions: result.rows });
}

export async function PATCH(request: Request) {
  if (!await admin(request)) return NextResponse.json({ ok: false, message: "Platform administrator access is required." }, { status: 403 });
  let input: { subscriptionId?: unknown; status?: unknown; planCode?: unknown; branchLimit?: unknown; periodEndsAt?: unknown };
  try { input = await request.json(); } catch { return NextResponse.json({ ok: false, message: "Invalid update." }, { status: 400 }); }
  const subscriptionId = typeof input.subscriptionId === "string" ? input.subscriptionId : "";
  const status = typeof input.status === "string" ? input.status : "";
  const planCode = typeof input.planCode === "string" ? input.planCode : "";
  const branchLimit = Number(input.branchLimit);
  const allowedStatus = new Set(["TRIALING", "ACTIVE", "PAST_DUE", "CANCELLED", "SUSPENDED", "EXPIRED"]);
  const allowedPlan = new Set(["TRIAL", "MONTHLY", "ANNUAL", "BRANCH_ADD_ON"] satisfies Array<"TRIAL" | PlanCode>);
  if (!/^[0-9a-f-]{36}$/i.test(subscriptionId) || !allowedStatus.has(status) || !allowedPlan.has(planCode as "TRIAL" | PlanCode) || !Number.isInteger(branchLimit) || branchLimit < 1 || branchLimit > 500) return NextResponse.json({ ok: false, message: "Invalid subscription values." }, { status: 400 });
  const periodEndsAt = typeof input.periodEndsAt === "string" && input.periodEndsAt ? new Date(input.periodEndsAt) : null;
  if (periodEndsAt && Number.isNaN(periodEndsAt.getTime())) return NextResponse.json({ ok: false, message: "Invalid renewal date." }, { status: 400 });
  const result = await pool.query(`UPDATE company_subscriptions SET status = $2, plan_code = $3, branch_limit = $4, current_period_starts_at = CASE WHEN $2 = 'ACTIVE' THEN COALESCE(current_period_starts_at, now()) ELSE current_period_starts_at END, current_period_ends_at = COALESCE($5::timestamptz, current_period_ends_at), provider = CASE WHEN $2 = 'ACTIVE' THEN COALESCE(provider, 'MANUAL') ELSE provider END WHERE id = $1 RETURNING id`, [subscriptionId, status, planCode, branchLimit, periodEndsAt?.toISOString() ?? null]);
  if (!result.rowCount) return NextResponse.json({ ok: false, message: "Subscription not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
