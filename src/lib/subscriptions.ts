import { pool } from "@/lib/postgres";

export const SUBSCRIPTION_PRICES = {
  MONTHLY: { amountCentavos: 79_900, label: "₱799 / month", periodDays: 30 },
  ANNUAL: { amountCentavos: 863_000, label: "₱8,630 / year", periodDays: 365 },
  BRANCH_ADD_ON: { amountCentavos: 79_900, label: "₱799 / additional branch", periodDays: 30 },
} as const;

export type PlanCode = keyof typeof SUBSCRIPTION_PRICES;
export type SubscriptionStatus = "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELLED" | "SUSPENDED" | "EXPIRED";

export type CompanySubscription = {
  id: string; companyId: string; planCode: "TRIAL" | PlanCode; status: SubscriptionStatus;
  branchLimit: number; trialEndsAt: string | null; currentPeriodEndsAt: string | null;
  provider: "PAYMONGO" | "PAYPAL" | "MANUAL" | null;
};

export function subscriptionIsUsable(subscription: CompanySubscription, now = Date.now()) {
  if (subscription.status === "ACTIVE") return !subscription.currentPeriodEndsAt || new Date(subscription.currentPeriodEndsAt).getTime() > now;
  return subscription.status === "TRIALING" && Boolean(subscription.trialEndsAt) && new Date(subscription.trialEndsAt!).getTime() > now;
}

export async function getCompanySubscription(companyId: string): Promise<CompanySubscription | null> {
  const result = await pool.query<CompanySubscription>(`
    SELECT id::text AS "id", company_id::text AS "companyId", plan_code AS "planCode", status,
      branch_limit AS "branchLimit", trial_ends_at AS "trialEndsAt",
      current_period_ends_at AS "currentPeriodEndsAt", provider
    FROM company_subscriptions WHERE company_id = $1 LIMIT 1`, [companyId]);
  return result.rows[0] ?? null;
}

export async function isPlatformAdmin(email: string) {
  const configured = (process.env.VISIONTIME_SUPER_ADMIN_EMAILS ?? "")
    .split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (configured.includes(email.toLowerCase())) return true;
  const result = await pool.query(`SELECT 1 FROM platform_admins WHERE lower(email) = lower($1) AND active = true LIMIT 1`, [email]);
  return Boolean(result.rowCount);
}

export function billingReturnUrl(path: string) {
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}${path}`;
}
