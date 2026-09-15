"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useState, type ElementType, type FormEvent, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle, ArrowLeft, BadgeCheck, Banknote, Building2, Calculator, CalendarDays,
  Check, ChevronRight, CircleDollarSign, FileText, LoaderCircle, LockKeyhole,
  Mail, MailCheck, Plus, Printer, RefreshCw, Send, Settings2, Trash2, UserRoundCheck, Users, X,
} from "lucide-react";

type Scope = { companyWide: boolean; branchIds: string[] } | null;
type Status = "DRAFT" | "CALCULATING" | "FOR_REVIEW" | "APPROVED" | "PAID" | "LOCKED";
type Period = {
  id: string; name: string; branchId: string | null; branchName: string | null;
  periodStart: string; periodEnd: string; payDate: string; payFrequency: string; status: Status;
  employeeCount: number; grossPay: number; totalDeductions: number; netPay: number; incompleteDays: number;
};
type PayrollItem = {
  id: string; type: "EARNING" | "DEDUCTION"; code: string; description: string;
  quantity: number | null; rate: number | null; amount: number; source: "CALCULATED" | "MANUAL"; editable: boolean;
};
type PayrollRecord = {
  id: string; employeeId: string; employeeNumber: string; employeeName: string; position: string;
  branchId: string; branchName: string; salaryType: string; daysWorked: number; paidLeaveDays: number;
  hoursWorked: number; overtimeHours: number; lateMinutes: number; undertimeMinutes: number;
  absentDays: number; incompleteDays: number; basicPay: number; grossPay: number;
  totalDeductions: number; netPay: number; items: PayrollItem[];
  employeeEmail: string | null; payslipEmailStatus: "NOT_SENT" | "SENDING" | "SENT" | "FAILED";
  payslipEmailTo: string | null; payslipEmailSentAt: string | null; payslipEmailError: string | null;
  payslipEmailSendCount: number;
};
type Employee = { id: string; employeeNumber: string; name: string; branchId: string; branchName: string; salaryType: string | null; rate: number | null };
type Branch = { id: string; name: string; code: string };
type Settings = {
  standardDayHours: number; workingDaysPerYear: number; overtimeMultiplier: number;
  deductLateUndertime: boolean; statutoryDeductionsMode: "MANUAL"; settingsReviewed: boolean;
  payslipDelivery: "PRINT" | "EMAIL" | "BOTH";
};
type EmailSettings = {
  configured: boolean; hasCredential: boolean; keyConfigured: boolean;
  senderEmail: string; senderName: string;
  status: "NOT_CONFIGURED" | "UNVERIFIED" | "VERIFIED" | "FAILED";
  verifiedAt: string | null; lastTestedAt: string | null; lastError: string | null;
};
type PayrollResponse = {
  ok: true; currency: string; periods: Period[]; selectedPeriodId: string; records: PayrollRecord[];
  employees: Employee[]; branches: Branch[]; settings: Settings;
  emailSettings: EmailSettings;
  capabilities: { create: boolean; approve: boolean; manageSettings: boolean };
  scopes: { create: Scope; approve: Scope };
};

const statusStyle: Record<Status, string> = {
  DRAFT: "bg-slate-100 text-slate-700", CALCULATING: "bg-blue-50 text-blue-700",
  FOR_REVIEW: "bg-amber-50 text-amber-700", APPROVED: "bg-emerald-50 text-emerald-700",
  PAID: "bg-cyan-50 text-cyan-700", LOCKED: "bg-violet-50 text-violet-700",
};
const statusLabel: Record<Status, string> = {
  DRAFT: "Draft", CALCULATING: "Calculating", FOR_REVIEW: "For review",
  APPROVED: "Approved", PAID: "Paid", LOCKED: "Locked",
};

function today(timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function money(value: number, currency: string) {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency, minimumFractionDigits: 2 }).format(value || 0);
}
function shortDate(value: string) {
  return new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", year: "numeric" }).format(new Date(`${value}T00:00:00`));
}
function canUse(scope: Scope, branchId: string) {
  return Boolean(scope && (scope.companyWide || scope.branchIds.includes(branchId)));
}

function Modal({ title, description, children, onClose }: { title: string; description: string; children: ReactNode; onClose: () => void }) {
  return <motion.div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
    <motion.div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl" initial={{ opacity: 0, y: 16, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: .98 }} onMouseDown={(event) => event.stopPropagation()}>
      <div className="flex items-start justify-between gap-4"><div><h2 className="text-xl font-black tracking-tight text-slate-950">{title}</h2><p className="mt-1 text-sm text-slate-500">{description}</p></div><button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50"><X className="size-5" /></button></div>
      <div className="mt-6">{children}</div>
    </motion.div>
  </motion.div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="mb-2 block text-xs font-bold uppercase tracking-[.12em] text-slate-500">{label}</span>{children}</label>;
}
const inputClass = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10";

export default function PayrollClient({ organization }: { organization: { name: string; timezone: string } }) {
  const [data, setData] = useState<PayrollResponse | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [itemRecord, setItemRecord] = useState<PayrollRecord | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async (periodId = selectedId, quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const response = await fetch(`/api/payroll${periodId ? `?periodId=${periodId}` : ""}`, { cache: "no-store" });
      const payload = await response.json() as PayrollResponse | { message?: string };
      if (!response.ok || !("ok" in payload) || !payload.ok) throw new Error("message" in payload ? payload.message : "Unable to load payroll.");
      setData(payload); setSelectedId(payload.selectedPeriodId);
    } catch (error) { setMessage({ type: "error", text: error instanceof Error ? error.message : "Unable to load payroll." }); }
    finally { setLoading(false); }
  }, [selectedId]);

  useEffect(() => { void load(""); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const selected = data?.periods.find((period) => period.id === selectedId) ?? null;
  const records = data?.records ?? [];
  const summary = useMemo(() => ({
    gross: records.reduce((sum, row) => sum + row.grossPay, 0),
    deductions: records.reduce((sum, row) => sum + row.totalDeductions, 0),
    net: records.reduce((sum, row) => sum + row.netPay, 0),
    incomplete: records.reduce((sum, row) => sum + row.incompleteDays, 0),
  }), [records]);
  const metricCards: Array<{ label: string; value: string; icon: ElementType; style: string }> = [
    { label: "Gross pay", value: money(summary.gross, data?.currency ?? "PHP"), icon: Banknote, style: "bg-blue-50 text-blue-700" },
    { label: "Deductions", value: money(summary.deductions, data?.currency ?? "PHP"), icon: Calculator, style: "bg-amber-50 text-amber-700" },
    { label: "Net pay", value: money(summary.net, data?.currency ?? "PHP"), icon: BadgeCheck, style: "bg-emerald-50 text-emerald-700" },
    { label: "Incomplete days", value: String(summary.incomplete), icon: AlertCircle, style: summary.incomplete ? "bg-rose-50 text-rose-700" : "bg-slate-50 text-slate-600" },
  ];

  async function periodAction(action: string) {
    if (!selected) return;
    setBusy(action); setMessage(null);
    try {
      const response = await fetch(`/api/payroll/periods/${selected.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const payload = await response.json() as { ok?: boolean; message?: string };
      if (!response.ok) throw new Error(payload.message ?? "Payroll action failed.");
      setMessage({ type: "success", text: `${action.replaceAll("_", " ")} completed.` });
      await load(selected.id, true);
    } catch (error) { setMessage({ type: "error", text: error instanceof Error ? error.message : "Payroll action failed." }); }
    finally { setBusy(""); }
  }

  async function removeItem(item: PayrollItem) {
    setBusy(item.id); setMessage(null);
    try {
      const response = await fetch(`/api/payroll/items/${item.id}`, { method: "DELETE" });
      const payload = await response.json() as { message?: string };
      if (!response.ok) throw new Error(payload.message ?? "Unable to remove item.");
      await load(selectedId, true); setMessage({ type: "success", text: "Manual item removed." });
    } catch (error) { setMessage({ type: "error", text: error instanceof Error ? error.message : "Unable to remove item." }); }
    finally { setBusy(""); }
  }

  async function emailPayslip(record: PayrollRecord) {
    if (!record.employeeEmail) {
      setMessage({ type: "error", text: `${record.employeeName} has no employee email address.` });
      return;
    }
    const resend = record.payslipEmailStatus === "SENT";
    if (resend && !window.confirm(`Resend the payslip to ${record.employeeEmail}?`)) return;
    setBusy(`email-${record.id}`); setMessage(null);
    try {
      const response = await fetch(`/api/payroll/records/${record.id}/email`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force: resend }),
      });
      const payload = await response.json() as { ok?: boolean; to?: string; message?: string };
      if (!response.ok || !payload.ok) throw new Error(payload.message ?? "Unable to email the payslip.");
      await load(selectedId, true);
      setMessage({ type: "success", text: `Payslip emailed to ${payload.to}.` });
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "Unable to email the payslip." });
    } finally { setBusy(""); }
  }

  async function emailAllPayslips() {
    if (!selected || !window.confirm("Email every unsent payslip in this payroll period?")) return;
    setBusy("EMAIL_ALL"); setMessage(null);
    try {
      const response = await fetch(`/api/payroll/periods/${selected.id}/email`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force: false }),
      });
      const payload = await response.json() as { ok?: boolean; sent?: number; skipped?: number; failed?: number; failures?: Array<{ employeeName: string; message: string }>; message?: string };
      if (!response.ok) throw new Error(payload.message ?? "Unable to send payslips.");
      await load(selected.id, true);
      if (payload.failed) {
        const first = payload.failures?.[0];
        throw new Error(`${payload.sent ?? 0} sent, ${payload.failed} failed${first ? ` — ${first.employeeName}: ${first.message}` : "."}`);
      }
      setMessage({ type: "success", text: `${payload.sent ?? 0} payslip(s) emailed; ${payload.skipped ?? 0} already sent.` });
    } catch (error) {
      setMessage({ type: "error", text: error instanceof Error ? error.message : "Unable to send payslips." });
    } finally { setBusy(""); }
  }

  return <main className="min-h-screen bg-[#f4f7fb] text-slate-950">
    <header className="border-b border-slate-200 bg-white/90 backdrop-blur"><div className="mx-auto flex max-w-[1500px] items-center justify-between px-5 py-4 lg:px-8">
      <div className="flex items-center gap-3"><Link href="/dashboard" className="grid size-10 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"><ArrowLeft className="size-5" /></Link><div className="grid size-11 place-items-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-500/20"><CircleDollarSign className="size-6" /></div><div><h1 className="text-lg font-black tracking-tight">Payroll</h1><p className="text-xs text-slate-500">{organization.name}</p></div></div>
      <div className="flex items-center gap-2">{data?.capabilities.manageSettings && <button onClick={() => setSettingsOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"><Settings2 className="size-4" /><span className="hidden sm:inline">Settings</span></button>}{data?.capabilities.create && <button onClick={() => setCreateOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white shadow-lg shadow-blue-500/20 hover:bg-blue-700"><Plus className="size-4" />Create period</button>}</div>
    </div></header>

    <div className="mx-auto max-w-[1500px] px-5 py-6 lg:px-8">
      <section className="overflow-hidden rounded-[28px] bg-gradient-to-br from-[#020617] via-[#071331] to-[#123074] p-7 text-white shadow-[0_24px_80px_-40px_rgba(15,46,120,.85)] lg:p-9"><div className="flex flex-col justify-between gap-7 lg:flex-row lg:items-end">
        <div><p className="text-xs font-black uppercase tracking-[.2em] text-cyan-300">Phase 8 · Payroll control</p><h2 className="mt-3 text-3xl font-black tracking-[-.04em] lg:text-4xl">Calculate clearly. Approve confidently.</h2><p className="mt-3 max-w-2xl text-sm leading-6 text-blue-100">Attendance-backed pay, controlled adjustments, review workflow, immutable locks, and printable or emailed payslips.</p></div>
        <div className="flex gap-3"><div className="rounded-2xl border border-white/10 bg-white/10 px-5 py-4"><p className="text-[10px] font-bold uppercase tracking-widest text-blue-200">Periods</p><p className="mt-1 text-2xl font-black">{data?.periods.length ?? 0}</p></div><div className="rounded-2xl border border-white/10 bg-white/10 px-5 py-4"><p className="text-[10px] font-bold uppercase tracking-widest text-blue-200">Net payroll</p><p className="mt-1 text-2xl font-black">{money(summary.net, data?.currency ?? "PHP")}</p></div></div>
      </div></section>

      {!data?.settings.settingsReviewed && !loading && <div className="mt-5 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800"><AlertCircle className="mt-0.5 size-5 shrink-0" /><div><p className="font-bold">Payroll policy needs review</p><p className="mt-1">Open Settings and verify day hours, annual workdays, and overtime multiplier. Submission is blocked until reviewed.</p></div></div>}
      {data && data.settings.payslipDelivery !== "PRINT" && !data.emailSettings.configured && <div className="mt-5 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800"><Mail className="mt-0.5 size-5 shrink-0" /><div><p className="font-bold">This company&apos;s Gmail is not verified</p><p className="mt-1">Open Payroll Settings, enter this tenant&apos;s Gmail App Password, and test the connection. Printing remains available.</p></div></div>}
      {message && <div className={`mt-5 flex items-center gap-3 rounded-2xl border p-4 text-sm ${message.type === "error" ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>{message.type === "error" ? <AlertCircle className="size-5" /> : <Check className="size-5" />}<span>{message.text}</span></div>}

      <div className="mt-6 grid gap-6 xl:grid-cols-[330px_minmax(0,1fr)]">
        <aside className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex items-center justify-between px-2 py-2"><div><h3 className="font-black">Payroll periods</h3><p className="text-xs text-slate-500">Newest first</p></div><button onClick={() => void load(selectedId)} className="grid size-9 place-items-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /></button></div>
          <div className="mt-3 space-y-2">{data?.periods.map((period) => <button key={period.id} onClick={() => { setSelectedId(period.id); void load(period.id); }} className={`w-full rounded-2xl border p-4 text-left transition ${selectedId === period.id ? "border-blue-200 bg-blue-50 shadow-sm" : "border-slate-100 hover:border-slate-200 hover:bg-slate-50"}`}><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="truncate text-sm font-black">{period.name}</p><p className="mt-1 text-xs text-slate-500">{shortDate(period.periodStart)} – {shortDate(period.periodEnd)}</p></div><span className={`shrink-0 rounded-full px-2 py-1 text-[9px] font-black uppercase tracking-wider ${statusStyle[period.status]}`}>{statusLabel[period.status]}</span></div><div className="mt-3 flex items-center justify-between text-xs text-slate-500"><span>{period.branchName ?? "All branches"}</span><span>{period.employeeCount} employee{period.employeeCount === 1 ? "" : "s"}</span></div><p className="mt-3 text-base font-black text-slate-900">{money(period.netPay, data.currency)}</p></button>)}{!loading && !data?.periods.length && <div className="rounded-2xl bg-slate-50 p-6 text-center text-sm text-slate-500">No payroll period yet.</div>}</div>
        </aside>

        <section className="min-w-0 space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{metricCards.map(({ label, value, icon: Icon, style }) => <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4"><div className={`grid size-9 place-items-center rounded-xl ${style}`}><Icon className="size-4" /></div><p className="mt-4 text-xs font-medium text-slate-500">{label}</p><p className="mt-1 text-xl font-black tracking-tight">{value}</p></div>)}</div>

          {selected ? <div className="rounded-3xl border border-slate-200 bg-white shadow-sm"><div className="flex flex-col gap-4 border-b border-slate-100 p-5 lg:flex-row lg:items-center lg:justify-between"><div><div className="flex flex-wrap items-center gap-2"><h3 className="text-xl font-black tracking-tight">{selected.name}</h3><span className={`rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wider ${statusStyle[selected.status]}`}>{statusLabel[selected.status]}</span></div><p className="mt-1 text-sm text-slate-500">Pay date {shortDate(selected.payDate)} · {selected.payFrequency.toLowerCase()} · {selected.branchName ?? "All branches"}</p></div><div className="flex flex-wrap gap-2">
            {selected.status === "DRAFT" && data?.capabilities.create && <><button disabled={Boolean(busy)} onClick={() => void periodAction("RECALCULATE")} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-bold hover:bg-slate-50"><RefreshCw className={`size-4 ${busy === "RECALCULATE" ? "animate-spin" : ""}`} />Recalculate</button><button disabled={Boolean(busy)} onClick={() => void periodAction("SUBMIT")} className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700"><Send className="size-4" />Submit</button></>}
            {selected.status === "FOR_REVIEW" && data?.capabilities.approve && <><button disabled={Boolean(busy)} onClick={() => void periodAction("RETURN_TO_DRAFT")} className="h-10 rounded-xl border border-slate-200 px-3 text-xs font-bold hover:bg-slate-50">Return to draft</button><button disabled={Boolean(busy)} onClick={() => void periodAction("APPROVE")} className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white"><BadgeCheck className="size-4" />Approve</button></>}
            {selected.status === "APPROVED" && data?.capabilities.approve && <><button disabled={Boolean(busy)} onClick={() => void periodAction("MARK_PAID")} className="inline-flex h-10 items-center gap-2 rounded-xl bg-cyan-600 px-3 text-xs font-bold text-white"><Banknote className="size-4" />Mark paid</button><button disabled={Boolean(busy)} onClick={() => void periodAction("LOCK")} className="inline-flex h-10 items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-3 text-xs font-bold text-violet-700"><LockKeyhole className="size-4" />Lock</button></>}
            {selected.status === "PAID" && data?.capabilities.approve && <button disabled={Boolean(busy)} onClick={() => void periodAction("LOCK")} className="inline-flex h-10 items-center gap-2 rounded-xl bg-violet-600 px-3 text-xs font-bold text-white"><LockKeyhole className="size-4" />Lock payroll</button>}
            {new Set(["APPROVED", "PAID", "LOCKED"]).has(selected.status) && data?.capabilities.approve && data.settings.payslipDelivery !== "PRINT" && <button disabled={Boolean(busy) || !data.emailSettings.configured} onClick={() => void emailAllPayslips()} className="inline-flex h-10 items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-700 disabled:opacity-50"><Mail className={`size-4 ${busy === "EMAIL_ALL" ? "animate-pulse" : ""}`} />Send payslips</button>}
          </div></div>
            <div className="overflow-x-auto"><table className="w-full min-w-[980px] text-left"><thead><tr className="border-b border-slate-100 text-[10px] font-black uppercase tracking-[.14em] text-slate-400"><th className="px-5 py-4">Employee</th><th className="px-4 py-4">Attendance</th><th className="px-4 py-4 text-right">Basic</th><th className="px-4 py-4 text-right">Gross</th><th className="px-4 py-4 text-right">Deductions</th><th className="px-4 py-4 text-right">Net</th><th className="px-5 py-4 text-right">Actions</th></tr></thead><tbody>{records.map((record) => <Fragment key={record.id}><tr className="border-b border-slate-100 align-top hover:bg-slate-50/60"><td className="px-5 py-4"><p className="font-black">{record.employeeName}</p><p className="mt-1 text-xs text-slate-500">{record.employeeNumber} · {record.salaryType}</p>{record.payslipEmailStatus === "SENT" && <p className="mt-1 text-[10px] font-bold text-emerald-600">Payslip emailed</p>}{record.payslipEmailStatus === "FAILED" && <p className="mt-1 text-[10px] font-bold text-rose-600">Email failed — retry available</p>}</td><td className="px-4 py-4 text-xs text-slate-600"><p>{record.daysWorked} worked · {record.paidLeaveDays} paid leave</p><p className="mt-1">{record.overtimeHours}h OT · {record.incompleteDays} incomplete</p></td><td className="px-4 py-4 text-right text-sm font-semibold">{money(record.basicPay, data!.currency)}</td><td className="px-4 py-4 text-right text-sm font-semibold">{money(record.grossPay, data!.currency)}</td><td className="px-4 py-4 text-right text-sm font-semibold text-amber-700">{money(record.totalDeductions, data!.currency)}</td><td className="px-4 py-4 text-right font-black text-emerald-700">{money(record.netPay, data!.currency)}</td><td className="px-5 py-4"><div className="flex justify-end gap-2">{selected.status === "DRAFT" && data?.capabilities.create && canUse(data.scopes.create, record.branchId) && <button onClick={() => setItemRecord(record)} title="Add adjustment" className="grid size-9 place-items-center rounded-xl border border-slate-200 text-blue-600 hover:bg-blue-50"><Plus className="size-4" /></button>}{new Set(["APPROVED", "PAID", "LOCKED"]).has(selected.status) && data?.capabilities.approve && data.settings.payslipDelivery !== "PRINT" && <button disabled={busy === `email-${record.id}` || !data.emailSettings.configured || !record.employeeEmail} onClick={() => void emailPayslip(record)} title={record.employeeEmail ? (record.payslipEmailStatus === "SENT" ? "Resend payslip" : "Email payslip") : "Employee email is missing"} className={`grid size-9 place-items-center rounded-xl border disabled:opacity-40 ${record.payslipEmailStatus === "SENT" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-blue-200 bg-blue-50 text-blue-700"}`}>{record.payslipEmailStatus === "SENT" ? <MailCheck className="size-4" /> : <Mail className={`size-4 ${busy === `email-${record.id}` ? "animate-pulse" : ""}`} />}</button>}<Link href={`/payroll/${selected.id}/${record.id}`} title="Open payslip" className="grid size-9 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"><Printer className="size-4" /></Link><button onClick={() => setExpanded(expanded === record.id ? null : record.id)} title="Show line items" className="grid size-9 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"><ChevronRight className={`size-4 transition ${expanded === record.id ? "rotate-90" : ""}`} /></button></div></td></tr>{expanded === record.id && <tr className="bg-slate-50/70"><td colSpan={7} className="px-5 py-4"><div className="grid gap-4 md:grid-cols-2"><div><p className="mb-2 text-[10px] font-black uppercase tracking-wider text-slate-400">Earnings</p>{record.items.filter((item) => item.type === "EARNING").map((item) => <div key={item.id} className="flex items-center justify-between border-b border-slate-200 py-2 text-sm"><span>{item.description}<span className="ml-2 text-[10px] uppercase text-slate-400">{item.source}</span></span><span className="font-bold">{money(item.amount, data!.currency)}</span></div>)}</div><div><p className="mb-2 text-[10px] font-black uppercase tracking-wider text-slate-400">Deductions</p>{record.items.filter((item) => item.type === "DEDUCTION").map((item) => <div key={item.id} className="flex items-center justify-between border-b border-slate-200 py-2 text-sm"><span>{item.description}<span className="ml-2 text-[10px] uppercase text-slate-400">{item.source}</span></span><div className="flex items-center gap-2"><span className="font-bold">{money(item.amount, data!.currency)}</span>{item.editable && selected.status === "DRAFT" && <button disabled={busy === item.id} onClick={() => void removeItem(item)} className="text-rose-500"><Trash2 className="size-4" /></button>}</div></div>)}</div></div></td></tr>}</Fragment>)}{!records.length && <tr><td colSpan={7} className="p-12 text-center text-sm text-slate-500">No payroll records in this period.</td></tr>}</tbody></table></div>
          </div> : <div className="grid min-h-80 place-items-center rounded-3xl border border-dashed border-slate-300 bg-white text-center"><div><FileText className="mx-auto size-10 text-slate-300" /><p className="mt-3 font-bold">Create your first payroll period</p><p className="mt-1 text-sm text-slate-500">Salary profiles and attendance will be used automatically.</p></div></div>}
        </section>
      </div>
    </div>

    <AnimatePresence>{createOpen && data && <CreatePeriodModal data={data} timezone={organization.timezone} onClose={() => setCreateOpen(false)} onCreated={async (id) => { setCreateOpen(false); setSelectedId(id); await load(id, true); setMessage({ type: "success", text: "Draft payroll period created." }); }} />}{settingsOpen && data && <SettingsModal settings={data.settings} emailSettings={data.emailSettings} onClose={() => setSettingsOpen(false)} onSaved={async () => { setSettingsOpen(false); await load(selectedId, true); setMessage({ type: "success", text: "Payroll and company email settings saved." }); }} />}{itemRecord && data && <ItemModal record={itemRecord} onClose={() => setItemRecord(null)} onSaved={async () => { setItemRecord(null); await load(selectedId, true); setMessage({ type: "success", text: "Manual payroll item added." }); }} />}</AnimatePresence>
  </main>;
}

function CreatePeriodModal({ data, timezone, onClose, onCreated }: { data: PayrollResponse; timezone: string; onClose: () => void; onCreated: (id: string) => Promise<void> }) {
  const current = today(timezone);
  const [form, setForm] = useState({ name: "", periodStart: current, periodEnd: current, payDate: current, payFrequency: "SEMIMONTHLY", branchId: "", notes: "" });
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  const eligible = data.employees.filter((employee) => employee.salaryType && (!form.branchId || employee.branchId === form.branchId));
  useEffect(() => { setSelected(eligible.map((employee) => employee.id)); }, [form.branchId]); // eslint-disable-line react-hooks/exhaustive-deps
  async function submit(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError("");
    try { const response = await fetch("/api/payroll", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, employeeIds: selected }) }); const payload = await response.json() as { payrollPeriodId?: string; message?: string }; if (!response.ok || !payload.payrollPeriodId) throw new Error(payload.message ?? "Unable to create payroll."); await onCreated(payload.payrollPeriodId); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to create payroll."); } finally { setSaving(false); }
  }
  return <Modal title="Create payroll period" description="Select a date range and the employees to include." onClose={onClose}><form onSubmit={submit} className="space-y-5">{error && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}<div className="grid gap-4 sm:grid-cols-2"><Field label="Period name"><input required minLength={3} className={inputClass} placeholder="August 1–15 Payroll" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field><Field label="Branch"><select className={inputClass} value={form.branchId} onChange={(e) => setForm({ ...form, branchId: e.target.value })}><option value="">{data.scopes.create?.companyWide ? "All permitted branches" : "Select branch"}</option>{data.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></Field><Field label="Period start"><input type="date" className={inputClass} value={form.periodStart} onChange={(e) => setForm({ ...form, periodStart: e.target.value })} /></Field><Field label="Period end"><input type="date" className={inputClass} value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.target.value })} /></Field><Field label="Pay date"><input type="date" className={inputClass} value={form.payDate} onChange={(e) => setForm({ ...form, payDate: e.target.value })} /></Field><Field label="Frequency"><select className={inputClass} value={form.payFrequency} onChange={(e) => setForm({ ...form, payFrequency: e.target.value })}><option value="WEEKLY">Weekly</option><option value="BIWEEKLY">Biweekly</option><option value="SEMIMONTHLY">Semimonthly</option><option value="MONTHLY">Monthly</option><option value="CUSTOM">Custom</option></select></Field></div><Field label={`Employees (${selected.length} selected)`}><div className="max-h-48 overflow-y-auto rounded-2xl border border-slate-200 p-2">{eligible.map((employee) => <label key={employee.id} className="flex cursor-pointer items-center gap-3 rounded-xl p-3 hover:bg-slate-50"><input type="checkbox" checked={selected.includes(employee.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, employee.id] : selected.filter((id) => id !== employee.id))} /><div className="flex-1"><p className="text-sm font-bold">{employee.name}</p><p className="text-xs text-slate-500">{employee.employeeNumber} · {employee.branchName} · {employee.salaryType}</p></div></label>)}{!eligible.length && <p className="p-4 text-center text-sm text-slate-500">No employee with a salary profile.</p>}</div></Field><Field label="Notes"><textarea className="min-h-20 w-full rounded-xl border border-slate-200 p-3 text-sm outline-none focus:border-blue-500" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field><button disabled={saving || selected.length === 0} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 font-bold text-white disabled:opacity-50">{saving ? <LoaderCircle className="size-5 animate-spin" /> : <Calculator className="size-5" />}Calculate draft payroll</button></form></Modal>;
}

function SettingsModal({ settings, emailSettings, onClose, onSaved }: { settings: Settings; emailSettings: EmailSettings; onClose: () => void; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState(settings);
  const [emailState, setEmailState] = useState(emailSettings);
  const [emailForm, setEmailForm] = useState({ senderEmail: emailSettings.senderEmail, senderName: emailSettings.senderName, appPassword: "" });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function emailChanged() {
    return emailForm.senderEmail.trim().toLowerCase() !== emailState.senderEmail ||
      emailForm.senderName.trim() !== emailState.senderName || Boolean(emailForm.appPassword.trim());
  }

  async function saveEmailConfiguration() {
    const response = await fetch("/api/company-email-settings", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "SAVE", ...emailForm }),
    });
    const payload = await response.json() as { emailSettings?: EmailSettings; message?: string };
    if (!response.ok || !payload.emailSettings) throw new Error(payload.message ?? "Unable to save company Gmail settings.");
    setEmailState(payload.emailSettings);
    setEmailForm({ senderEmail: payload.emailSettings.senderEmail, senderName: payload.emailSettings.senderName, appPassword: "" });
    return payload.emailSettings;
  }

  async function verifyConnection(current: EmailSettings) {
    if (!current.hasCredential) throw new Error("Enter and save this company's Gmail App Password first.");
    const response = await fetch("/api/company-email-settings", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "TEST" }),
    });
    const payload = await response.json() as { emailSettings?: EmailSettings; message?: string };
    if (!response.ok || !payload.emailSettings) throw new Error(payload.message ?? "Gmail connection test failed.");
    setEmailState(payload.emailSettings);
    return payload.emailSettings;
  }

  async function testConnection() {
    setTesting(true); setError(""); setNotice("");
    try {
      if (!emailState.keyConfigured) throw new Error("The VisionTime server administrator must configure EMAIL_CREDENTIALS_KEY first.");
      const saved = emailChanged() ? await saveEmailConfiguration() : emailState;
      await verifyConnection(saved);
      setNotice("Company Gmail connection verified. No email was sent by this test.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Gmail connection test failed."); }
    finally { setTesting(false); }
  }

  async function disconnect() {
    if (!window.confirm("Remove this company's saved Gmail credential and switch payslips to Print only?")) return;
    setTesting(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/company-email-settings", { method: "DELETE" });
      const payload = await response.json() as { emailSettings?: EmailSettings; message?: string };
      if (!response.ok || !payload.emailSettings) throw new Error(payload.message ?? "Unable to disconnect company Gmail.");
      setEmailState(payload.emailSettings); setEmailForm({ senderEmail: "", senderName: "", appPassword: "" });
      setForm({ ...form, payslipDelivery: "PRINT" });
      await onSaved();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to disconnect company Gmail."); }
    finally { setTesting(false); }
  }

  async function submit(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      let current = emailState;
      const hasEmailInput = Boolean(emailForm.senderEmail.trim() || emailForm.senderName.trim() || emailForm.appPassword.trim());
      if ((emailChanged() && hasEmailInput) || form.payslipDelivery !== "PRINT") {
        if (!emailState.keyConfigured) throw new Error("The VisionTime server administrator must configure EMAIL_CREDENTIALS_KEY first.");
        if (emailChanged()) current = await saveEmailConfiguration();
        if (current.status !== "VERIFIED") current = await verifyConnection(current);
      }
      if (form.payslipDelivery !== "PRINT" && !current.configured) throw new Error("Verify this company's Gmail before enabling email delivery.");
      const response = await fetch("/api/payroll/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const payload = await response.json() as { message?: string };
      if (!response.ok) throw new Error(payload.message ?? "Unable to save payroll settings.");
      await onSaved();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to save settings."); }
    finally { setSaving(false); }
  }

  const statusClass = emailState.status === "VERIFIED" ? "border-emerald-200 bg-emerald-50 text-emerald-700" :
    emailState.status === "FAILED" ? "border-rose-200 bg-rose-50 text-rose-700" : "border-amber-200 bg-amber-50 text-amber-800";
  return <Modal title="Payroll & company email" description="These Gmail credentials belong only to this company tenant." onClose={onClose}><form onSubmit={submit} className="space-y-5">
    {error && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}{notice && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-800"><p className="font-bold">Review before real payroll</p><p>Government contributions and withholding tax stay manual. Add verified amounts as deduction line items; the app does not guess statutory tables.</p></div>
    <div className="grid gap-4 sm:grid-cols-3"><Field label="Hours per day"><input type="number" min="1" max="24" step="0.25" className={inputClass} value={form.standardDayHours} onChange={(e) => setForm({ ...form, standardDayHours: Number(e.target.value) })} /></Field><Field label="Workdays per year"><input type="number" min="1" max="366" className={inputClass} value={form.workingDaysPerYear} onChange={(e) => setForm({ ...form, workingDaysPerYear: Number(e.target.value) })} /></Field><Field label="Ordinary OT multiplier"><input type="number" min="1" max="5" step="0.01" className={inputClass} value={form.overtimeMultiplier} onChange={(e) => setForm({ ...form, overtimeMultiplier: Number(e.target.value) })} /></Field></div>
    <label className="flex items-center gap-3 rounded-2xl border border-slate-200 p-4"><input type="checkbox" checked={form.deductLateUndertime} onChange={(e) => setForm({ ...form, deductLateUndertime: e.target.checked })} /><div><p className="text-sm font-bold">Deduct late and undertime</p><p className="text-xs text-slate-500">Applied to daily and monthly salary types.</p></div></label>
    <Field label="Payslip delivery"><select className={inputClass} value={form.payslipDelivery} onChange={(e) => setForm({ ...form, payslipDelivery: e.target.value as Settings["payslipDelivery"] })}><option value="PRINT">Print / Save PDF only</option><option value="EMAIL">Email by default; print when needed</option><option value="BOTH">Email and print</option></select></Field>
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4"><div><p className="font-black">Company Gmail sender</p><p className="mt-1 text-xs leading-5 text-slate-500">Saved separately for this tenant. The App Password is encrypted and is never shown again.</p></div>
      {!emailState.keyConfigured && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">Server setup required: add EMAIL_CREDENTIALS_KEY to .env.local, then restart VisionTime.</div>}
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Company Gmail"><input type="email" autoComplete="email" className={inputClass} placeholder="payroll.company@gmail.com" value={emailForm.senderEmail} onChange={(e) => setEmailForm({ ...emailForm, senderEmail: e.target.value })} /></Field><Field label="Sender name"><input className={inputClass} maxLength={120} placeholder="Company Payroll" value={emailForm.senderName} onChange={(e) => setEmailForm({ ...emailForm, senderName: e.target.value })} /></Field></div>
      <Field label={emailState.hasCredential ? "New Gmail App Password (leave blank to keep saved password)" : "Gmail App Password"}><input type="password" autoComplete="new-password" className={inputClass} placeholder={emailState.hasCredential ? "Saved securely" : "16-character App Password"} value={emailForm.appPassword} onChange={(e) => setEmailForm({ ...emailForm, appPassword: e.target.value })} /></Field>
      <div className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${statusClass}`}>{emailState.status === "VERIFIED" ? <MailCheck className="mt-0.5 size-5 shrink-0" /> : <Mail className="mt-0.5 size-5 shrink-0" />}<div><p className="font-bold">{emailState.status === "VERIFIED" ? "Verified for this company" : emailState.status === "FAILED" ? "Connection test failed" : emailState.status === "UNVERIFIED" ? "Saved but not verified" : "Not configured"}</p>{emailState.lastError && <p className="mt-1 text-xs">{emailState.lastError}</p>}</div></div>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={testing || saving || !emailState.keyConfigured} onClick={() => void testConnection()} className="inline-flex h-10 items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 text-xs font-bold text-blue-700 disabled:opacity-50">{testing ? <LoaderCircle className="size-4 animate-spin" /> : <MailCheck className="size-4" />}Save & test connection</button>{emailState.hasCredential && <button type="button" disabled={testing || saving} onClick={() => void disconnect()} className="h-10 rounded-xl border border-rose-200 bg-white px-3 text-xs font-bold text-rose-600 disabled:opacity-50">Disconnect Gmail</button>}</div>
    </section>
    <button disabled={saving || testing} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 font-bold text-white disabled:opacity-50">{saving ? <LoaderCircle className="size-5 animate-spin" /> : <Check className="size-5" />}Save payroll and email settings</button>
  </form></Modal>;
}

function ItemModal({ record, onClose, onSaved }: { record: PayrollRecord; onClose: () => void; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState({ type: "DEDUCTION", code: "", description: "", amount: "" }); const [saving, setSaving] = useState(false); const [error, setError] = useState("");
  async function submit(event: FormEvent) { event.preventDefault(); setSaving(true); setError(""); try { const response = await fetch(`/api/payroll/records/${record.id}/items`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, amount: Number(form.amount) }) }); const payload = await response.json() as { message?: string }; if (!response.ok) throw new Error(payload.message ?? "Unable to add item."); await onSaved(); } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to add item."); } finally { setSaving(false); } }
  return <Modal title={`Adjustment · ${record.employeeName}`} description="Add a verified earning or deduction to this draft payslip." onClose={onClose}><form onSubmit={submit} className="space-y-4">{error && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}<div className="grid gap-4 sm:grid-cols-2"><Field label="Type"><select className={inputClass} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}><option value="DEDUCTION">Deduction</option><option value="EARNING">Earning</option></select></Field><Field label="Code"><input className={inputClass} required placeholder="SSS, TAX, BONUS…" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></Field></div><Field label="Description"><input className={inputClass} required placeholder="Verified contribution or adjustment" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field><Field label="Amount"><input type="number" min="0.01" step="0.01" className={inputClass} required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></Field><button disabled={saving} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 font-bold text-white">{saving ? <LoaderCircle className="size-5 animate-spin" /> : <Plus className="size-5" />}Add payroll item</button></form></Modal>;
}
