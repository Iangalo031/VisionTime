"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, CreditCard, Crown, LoaderCircle, ShieldCheck } from "lucide-react";

type Billing = { subscription: { planCode: string; status: string; branchLimit: number; trialEndsAt: string | null; currentPeriodEndsAt: string | null } | null; usable: boolean };
const plans = [
  { code: "MONTHLY", title: "Monthly", price: "₱799 / month", note: "One branch included" },
  { code: "ANNUAL", title: "Annual", price: "₱8,630 / year", note: "10% discount — save ₱958 yearly" },
  { code: "BRANCH_ADD_ON", title: "Additional branch", price: "₱799 / branch", note: "Add a branch to your workspace" },
] as const;

export default function BillingClient() {
  const [data, setData] = useState<Billing | null>(null); const [busy, setBusy] = useState<string | null>(null); const [message, setMessage] = useState("");
  async function load() { const response = await fetch("/api/billing", { cache: "no-store" }); const body = await response.json(); if (response.ok && body.ok) setData(body); else setMessage(body.message ?? "Unable to load billing."); }
  useEffect(() => { void load(); }, []);
  async function checkout(planCode: typeof plans[number]["code"], provider: "PAYMONGO" | "PAYPAL") {
    setBusy(`${planCode}:${provider}`); setMessage("");
    try { const response = await fetch("/api/billing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ planCode, provider }) }); const body = await response.json(); if (!response.ok || !body.ok) throw new Error(body.message ?? "Checkout could not start."); window.location.assign(body.checkoutUrl); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Checkout could not start."); setBusy(null); }
  }
  const end = data?.subscription?.status === "TRIALING" ? data.subscription.trialEndsAt : data?.subscription?.currentPeriodEndsAt;
  return <main className="min-h-screen bg-slate-950 p-5 text-white sm:p-10"><div className="mx-auto max-w-5xl"><a href="/dashboard" className="text-sm font-bold text-cyan-300">← Back to dashboard</a><header className="mt-8 flex flex-wrap items-end justify-between gap-5"><div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">VisionTime subscription</p><h1 className="mt-2 text-4xl font-black tracking-tight">Keep every branch running.</h1><p className="mt-3 max-w-2xl text-slate-300">30 days free for every new workspace. Upgrade securely through PayMongo or PayPal when you are ready.</p></div><ShieldCheck className="size-12 text-emerald-300" /></header>{message && <p className="mt-6 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-100">{message}</p>}<section className="mt-8 rounded-3xl border border-cyan-300/20 bg-gradient-to-br from-cyan-400/15 to-blue-600/10 p-6"><p className="text-xs font-black uppercase tracking-widest text-cyan-200">Current access</p><div className="mt-2 flex flex-wrap items-baseline gap-3"><h2 className="text-3xl font-black">{data?.subscription?.status ?? "Loading…"}</h2>{data?.usable && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/15 px-3 py-1 text-xs font-black text-emerald-200"><CheckCircle2 className="size-4" />Active access</span>}</div><p className="mt-2 text-sm text-slate-300">{data?.subscription ? `${data.subscription.branchLimit} branch${data.subscription.branchLimit === 1 ? "" : "es"} included${end ? ` · renewal or trial end: ${new Intl.DateTimeFormat("en-PH", { dateStyle: "medium" }).format(new Date(end))}` : ""}` : "Your subscription will appear after setup."}</p></section><section className="mt-7 grid gap-5 md:grid-cols-3">{plans.map((plan) => <article key={plan.code} className={`rounded-3xl border p-6 ${plan.code === "ANNUAL" ? "border-cyan-300/60 bg-cyan-300/10" : "border-white/10 bg-white/5"}`}><Crown className="size-6 text-amber-300" /><h2 className="mt-4 text-xl font-black">{plan.title}</h2><p className="mt-2 text-2xl font-black">{plan.price}</p><p className="mt-2 min-h-10 text-sm text-slate-300">{plan.note}</p><div className="mt-6 grid gap-2"><button disabled={Boolean(busy)} onClick={() => void checkout(plan.code, "PAYMONGO")} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-cyan-300 px-3 text-sm font-black text-slate-950 disabled:opacity-50">{busy === `${plan.code}:PAYMONGO` ? <LoaderCircle className="size-4 animate-spin" /> : <CreditCard className="size-4" />}Pay with PayMongo</button><button disabled={Boolean(busy)} onClick={() => void checkout(plan.code, "PAYPAL")} className="h-11 rounded-xl border border-white/20 text-sm font-black disabled:opacity-50">Pay with PayPal</button></div></article>)}</section></div></main>;
}
