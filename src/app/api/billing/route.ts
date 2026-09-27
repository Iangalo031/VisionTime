import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { getTenantContext } from "@/lib/tenant";
import { billingReturnUrl, getCompanySubscription, SUBSCRIPTION_PRICES, subscriptionIsUsable, type PlanCode } from "@/lib/subscriptions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const plans = new Set<PlanCode>(["MONTHLY", "ANNUAL", "BRANCH_ADD_ON"]);

async function context(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const tenant = await getTenantContext(session.user.id);
  return tenant ? { session, tenant } : null;
}

async function payMongoCheckout(reference: string, title: string, amountCentavos: number) {
  const secret = process.env.PAYMONGO_SECRET_KEY;
  if (!secret) throw new Error("PayMongo is not configured yet.");
  const success = billingReturnUrl(`/billing?payment=success&ref=${encodeURIComponent(reference)}`);
  const cancel = billingReturnUrl("/billing?payment=cancelled");
  const response = await fetch("https://api.paymongo.com/v1/checkout_sessions", {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${secret}:`).toString("base64")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ data: { attributes: {
      line_items: [{ currency: "PHP", amount: amountCentavos, name: title, quantity: 1 }],
      payment_method_types: ["gcash", "paymaya", "card", "grab_pay"],
      success_url: success, cancel_url: cancel, description: title, metadata: { visiontimePaymentReference: reference },
    } } }),
  });
  const body = await response.json() as { data?: { id?: string; attributes?: { checkout_url?: string } }; errors?: Array<{ detail?: string }> };
  const url = body.data?.attributes?.checkout_url;
  if (!response.ok || !url || !body.data?.id) throw new Error(body.errors?.[0]?.detail ?? "PayMongo checkout could not be created.");
  return { providerReference: body.data.id, checkoutUrl: url };
}

async function paypalCheckout(reference: string, title: string, amountCentavos: number) {
  const clientId = process.env.PAYPAL_CLIENT_ID;
  const secret = process.env.PAYPAL_CLIENT_SECRET;
  if (!clientId || !secret) throw new Error("PayPal is not configured yet.");
  const sandbox = process.env.PAYPAL_MODE !== "live";
  const base = sandbox ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com";
  const tokenResponse = await fetch(`${base}/v1/oauth2/token`, { method: "POST", headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials" });
  const tokenBody = await tokenResponse.json() as { access_token?: string };
  if (!tokenResponse.ok || !tokenBody.access_token) throw new Error("PayPal authentication failed.");
  const success = billingReturnUrl(`/billing?payment=success&ref=${encodeURIComponent(reference)}`);
  const orderResponse = await fetch(`${base}/v2/checkout/orders`, {
    method: "POST", headers: { Authorization: `Bearer ${tokenBody.access_token}`, "Content-Type": "application/json", "PayPal-Request-Id": reference },
    body: JSON.stringify({ intent: "CAPTURE", purchase_units: [{ reference_id: reference, description: title, amount: { currency_code: "PHP", value: (amountCentavos / 100).toFixed(2) } }], application_context: { return_url: success, cancel_url: billingReturnUrl("/billing?payment=cancelled"), user_action: "PAY_NOW" } }),
  });
  const order = await orderResponse.json() as { id?: string; links?: Array<{ rel?: string; href?: string }> };
  const checkoutUrl = order.links?.find((link) => link.rel === "approve")?.href;
  if (!orderResponse.ok || !order.id || !checkoutUrl) throw new Error("PayPal checkout could not be created.");
  return { providerReference: order.id, checkoutUrl };
}

export async function GET(request: Request) {
  const current = await context(request);
  if (!current) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const subscription = await getCompanySubscription(current.tenant.companyId);
  return NextResponse.json({ ok: true, subscription, usable: subscription ? subscriptionIsUsable(subscription) : false, plans: SUBSCRIPTION_PRICES });
}

export async function POST(request: Request) {
  const current = await context(request);
  if (!current) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  let input: { planCode?: unknown; provider?: unknown };
  try { input = await request.json(); } catch { return NextResponse.json({ ok: false, message: "Invalid billing request." }, { status: 400 }); }
  const planCode = typeof input.planCode === "string" ? input.planCode as PlanCode : null;
  const provider = input.provider === "PAYMONGO" || input.provider === "PAYPAL" ? input.provider : null;
  if (!planCode || !plans.has(planCode) || !provider) return NextResponse.json({ ok: false, message: "Choose a valid plan and payment method." }, { status: 400 });
  const subscription = await getCompanySubscription(current.tenant.companyId);
  if (!subscription) return NextResponse.json({ ok: false, message: "Subscription setup is incomplete. Run the subscription migration first." }, { status: 409 });
  const selected = SUBSCRIPTION_PRICES[planCode];
  const reference = `vt_${current.tenant.companyId.slice(0, 8)}_${crypto.randomUUID()}`;
  const title = planCode === "BRANCH_ADD_ON" ? "VisionTime additional branch" : `VisionTime ${planCode === "ANNUAL" ? "annual" : "monthly"} subscription`;
  try {
    const checkout = provider === "PAYMONGO" ? await payMongoCheckout(reference, title, selected.amountCentavos) : await paypalCheckout(reference, title, selected.amountCentavos);
    await pool.query(`INSERT INTO subscription_payments (subscription_id, company_id, provider, provider_reference, amount_centavos, plan_code, metadata) VALUES ($1, $2, $3, $4, $5, $6, jsonb_build_object('checkoutReference', $7))`, [subscription.id, current.tenant.companyId, provider, checkout.providerReference, selected.amountCentavos, planCode, reference]);
    return NextResponse.json({ ok: true, checkoutUrl: checkout.checkoutUrl });
  } catch (error) {
    return NextResponse.json({ ok: false, message: error instanceof Error ? error.message : "Unable to start checkout." }, { status: 502 });
  }
}
