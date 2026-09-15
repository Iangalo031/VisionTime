"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft, CalendarCheck2, CalendarDays, Check, ChevronLeft, ChevronRight,
  CircleAlert, Clock3, FileCheck2, Filter, Leaf, LoaderCircle, Pencil,
  Plus, RefreshCw, Search, Settings2, SlidersHorizontal, UserRound, X,
} from "lucide-react";

type Scope = { companyWide: boolean; branchIds: string[] } | null;
type Employee = { id: string; employeeNumber: string; name: string; branchId: string; branchName: string };
type Branch = { id: string; name: string; code: string };
type LeaveType = {
  id: string; code: string; name: string; color: string; isPaid: boolean;
  defaultAnnualBalance: number; tracksBalance: boolean; allowHalfDay: boolean; status: string;
};
type LeaveRequest = {
  id: string; employeeId: string; branchId: string; employeeNumber: string; employeeName: string;
  position: string; branchName: string; leaveTypeId: string; leaveTypeName: string; color: string;
  isPaid: boolean; startDate: string; endDate: string; requestedDays: number; portion: string;
  reason: string; status: string; reviewNote: string | null; createdAt: string;
  reviewedAt: string | null; reviewedBy: string | null;
};
type Balance = {
  leaveTypeId: string; leaveTypeName: string; color: string; tracksBalance: boolean;
  openingBalance: number; usedBalance: number; adjustedBalance: number; available: number;
};
type LeaveData = {
  ok: true; year: number; requests: LeaveRequest[]; types: LeaveType[]; employees: Employee[];
  branches: Branch[]; balances: Balance[]; selectedBalanceEmployeeId: string;
  summary: { pending: number; approved: number; approvedDays: number; onLeaveToday: number };
  capabilities: { request: boolean; approve: boolean; manageCompanySettings: boolean };
  scopes: { request: Scope; approve: Scope };
  pagination: { page: number; limit: number; total: number };
};

const inputClass = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5";
const statusStyle: Record<string, string> = {
  PENDING: "bg-amber-50 text-amber-700 ring-amber-200",
  APPROVED: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  REJECTED: "bg-rose-50 text-rose-700 ring-rose-200",
  CANCELLED: "bg-slate-100 text-slate-600 ring-slate-200",
};

function canUse(scope: Scope, branchId: string) {
  return Boolean(scope && (scope.companyWide || scope.branchIds.includes(branchId)));
}

function displayDate(value: string) {
  return new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", year: "numeric" })
    .format(new Date(`${value}T12:00:00Z`));
}

function Modal({ title, children, onClose, busy = false }: { title: string; children: ReactNode; onClose: () => void; busy?: boolean }) {
  return <motion.div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/65 p-3 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
    <motion.div initial={{ y: 18, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="max-h-[94vh] w-full max-w-xl overflow-y-auto rounded-[1.75rem] bg-white shadow-2xl dark:bg-slate-950">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4 dark:border-white/10 dark:bg-slate-950"><p className="font-black">{title}</p><button disabled={busy} onClick={onClose} className="grid size-9 place-items-center rounded-xl hover:bg-slate-100 dark:hover:bg-white/5"><X className="size-4" /></button></div>
      {children}
    </motion.div>
  </motion.div>;
}

function RequestModal({ data, busy, onClose, onSave }: { data: LeaveData; busy: boolean; onClose: () => void; onSave: (payload: Record<string, unknown>) => Promise<void> }) {
  const availableEmployees = data.employees.filter((employee) => canUse(data.scopes.request, employee.branchId));
  const availableTypes = data.types.filter((type) => type.status === "ACTIVE");
  const [employeeId, setEmployeeId] = useState(availableEmployees[0]?.id ?? "");
  const [leaveTypeId, setLeaveTypeId] = useState(availableTypes[0]?.id ?? "");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [portion, setPortion] = useState("FULL_DAY");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const selectedType = availableTypes.find((type) => type.id === leaveTypeId);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError("");
    if (!employeeId || !leaveTypeId || !startDate || !endDate || reason.trim().length < 3) return setError("Complete all required fields and include a short reason.");
    if (portion !== "FULL_DAY" && startDate !== endDate) return setError("Half-day leave must start and end on the same date.");
    try { await onSave({ employeeId, leaveTypeId, startDate, endDate, portion, reason }); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to submit leave."); }
  }
  return <Modal title="New leave request" busy={busy} onClose={onClose}><form onSubmit={(event) => void submit(event)} className="space-y-4 p-5">
    <label className="block"><span className="mb-1.5 block text-xs font-bold">Employee *</span><select required value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className={inputClass}>{availableEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeNumber} · {employee.name} · {employee.branchName}</option>)}</select></label>
    <label className="block"><span className="mb-1.5 block text-xs font-bold">Leave type *</span><select required value={leaveTypeId} onChange={(event) => { setLeaveTypeId(event.target.value); setPortion("FULL_DAY"); }} className={inputClass}>{availableTypes.map((type) => <option key={type.id} value={type.id}>{type.name}{type.isPaid ? " · Paid" : " · Unpaid"}</option>)}</select></label>
    <div className="grid gap-4 sm:grid-cols-2"><label><span className="mb-1.5 block text-xs font-bold">Start date *</span><input required type="date" value={startDate} onChange={(event) => { setStartDate(event.target.value); if (!endDate || event.target.value > endDate) setEndDate(event.target.value); }} className={inputClass} /></label><label><span className="mb-1.5 block text-xs font-bold">End date *</span><input required type="date" min={startDate} value={endDate} onChange={(event) => setEndDate(event.target.value)} className={inputClass} /></label></div>
    {selectedType?.allowHalfDay && startDate && startDate === endDate && <label className="block"><span className="mb-1.5 block text-xs font-bold">Day portion</span><select value={portion} onChange={(event) => setPortion(event.target.value)} className={inputClass}><option value="FULL_DAY">Full day</option><option value="FIRST_HALF">First half</option><option value="SECOND_HALF">Second half</option></select></label>}
    <label className="block"><span className="mb-1.5 block text-xs font-bold">Reason *</span><textarea required maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} rows={4} className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5" placeholder="Reason for leave request" /></label>
    <div className="rounded-2xl bg-blue-50 p-4 text-xs leading-5 text-blue-800 dark:bg-blue-500/10 dark:text-blue-200">Weekends, configured rest days, and company/branch holidays are excluded automatically. Requests must stay within one calendar year.</div>
    {error && <div className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700"><CircleAlert className="size-4 shrink-0" />{error}</div>}
    <button disabled={busy || !availableEmployees.length || !availableTypes.length} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-bold text-white disabled:opacity-40">{busy ? <LoaderCircle className="size-4 animate-spin" /> : <CalendarCheck2 className="size-4" />}Submit request</button>
  </form></Modal>;
}

function TypeModal({ item, busy, onClose, onSave }: { item: LeaveType | null; busy: boolean; onClose: () => void; onSave: (payload: Record<string, unknown>) => Promise<void> }) {
  const [name, setName] = useState(item?.name ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [color, setColor] = useState(item?.color ?? "#2563eb");
  const [defaultBalance, setDefaultBalance] = useState(String(item?.defaultAnnualBalance ?? 0));
  const [isPaid, setIsPaid] = useState(item?.isPaid ?? true);
  const [tracksBalance, setTracksBalance] = useState(item?.tracksBalance ?? true);
  const [allowHalfDay, setAllowHalfDay] = useState(item?.allowHalfDay ?? true);
  const [status, setStatus] = useState(item?.status ?? "ACTIVE");
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError("");
    try { await onSave({ id: item?.id, name, code, color, defaultAnnualBalance: Number(defaultBalance), isPaid, tracksBalance, allowHalfDay, status }); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to save leave type."); }
  }
  return <Modal title={item ? "Edit leave type" : "Add leave type"} busy={busy} onClose={onClose}><form onSubmit={(event) => void submit(event)} className="space-y-4 p-5">
    <div className="grid gap-4 sm:grid-cols-2"><label><span className="mb-1.5 block text-xs font-bold">Name *</span><input required value={name} onChange={(event) => setName(event.target.value)} className={inputClass} /></label><label><span className="mb-1.5 block text-xs font-bold">Code</span><input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} className={inputClass} placeholder="Auto from name" /></label></div>
    <div className="grid gap-4 sm:grid-cols-2"><label><span className="mb-1.5 block text-xs font-bold">Default annual days</span><input required type="number" min="0" max="365" step="0.5" value={defaultBalance} onChange={(event) => setDefaultBalance(event.target.value)} className={inputClass} /></label><label><span className="mb-1.5 block text-xs font-bold">Color</span><input type="color" value={color} onChange={(event) => setColor(event.target.value)} className={`${inputClass} p-1.5`} /></label></div>
    <div className="grid gap-2 sm:grid-cols-2"><label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10"><input type="checkbox" checked={isPaid} onChange={(event) => setIsPaid(event.target.checked)} className="size-4 accent-blue-600" />Paid leave</label><label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10"><input type="checkbox" checked={tracksBalance} onChange={(event) => setTracksBalance(event.target.checked)} className="size-4 accent-blue-600" />Track balance</label><label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10"><input type="checkbox" checked={allowHalfDay} onChange={(event) => setAllowHalfDay(event.target.checked)} className="size-4 accent-blue-600" />Allow half-day</label><label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10"><input type="checkbox" checked={status === "ACTIVE"} onChange={(event) => setStatus(event.target.checked ? "ACTIVE" : "INACTIVE")} className="size-4 accent-blue-600" />Active</label></div>
    {error && <div className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700"><CircleAlert className="size-4 shrink-0" />{error}</div>}
    <button disabled={busy} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-slate-950 text-sm font-bold text-white dark:bg-white dark:text-slate-950">{busy && <LoaderCircle className="size-4 animate-spin" />}Save leave type</button>
  </form></Modal>;
}

export default function LeavesClient({ organization }: { organization: { name: string; timezone: string } }) {
  const nowYear = Number(new Intl.DateTimeFormat("en", { timeZone: organization.timezone, year: "numeric" }).format(new Date()));
  const [data, setData] = useState<LeaveData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [year, setYear] = useState(nowYear);
  const [status, setStatus] = useState("");
  const [branchId, setBranchId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [balanceEmployeeId, setBalanceEmployeeId] = useState("");
  const [requestOpen, setRequestOpen] = useState(false);
  const [decision, setDecision] = useState<{ item: LeaveRequest; action: "APPROVE" | "REJECT" | "CANCEL" } | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [typeEdit, setTypeEdit] = useState<LeaveType | null | undefined>(undefined);
  const [adjustment, setAdjustment] = useState<Balance | null>(null);
  const [adjustmentDelta, setAdjustmentDelta] = useState("");
  const [adjustmentReason, setAdjustmentReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ year: String(year), page: String(page) });
      if (status) query.set("status", status);
      if (branchId) query.set("branchId", branchId);
      if (search.trim()) query.set("search", search.trim());
      if (balanceEmployeeId) query.set("balanceEmployeeId", balanceEmployeeId);
      const response = await fetch(`/api/leaves?${query}`, { cache: "no-store" });
      const result = await response.json() as LeaveData | { message?: string };
      if (!response.ok || !("ok" in result) || !result.ok) throw new Error("message" in result ? result.message : "Unable to load leave management.");
      setData(result); setBalanceEmployeeId(result.selectedBalanceEmployeeId); setError("");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to load leave management."); }
    finally { setLoading(false); }
  }, [year, page, status, branchId, search, balanceEmployeeId]);
  useEffect(() => { void load(); }, [load]);

  async function api(url: string, method: string, payload: Record<string, unknown>) {
    setBusy(true);
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json().catch(() => ({})) as { message?: string };
      if (!response.ok) throw new Error(result.message ?? "The request could not be completed.");
      await load();
    } finally { setBusy(false); }
  }
  async function submitRequest(payload: Record<string, unknown>) { await api("/api/leaves", "POST", payload); setRequestOpen(false); }
  async function decide() {
    if (!decision) return;
    try { await api(`/api/leaves/${decision.item.id}`, "PATCH", { action: decision.action, note: decisionNote }); setDecision(null); setDecisionNote(""); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to update leave request."); }
  }
  async function saveType(payload: Record<string, unknown>) { await api("/api/leaves/types", "POST", payload); setTypeEdit(undefined); }
  async function adjustBalance() {
    if (!adjustment || !balanceEmployeeId) return;
    try { await api("/api/leaves/balances", "PATCH", { employeeId: balanceEmployeeId, leaveTypeId: adjustment.leaveTypeId, balanceYear: year, adjustmentDelta: Number(adjustmentDelta), reason: adjustmentReason }); setAdjustment(null); setAdjustmentDelta(""); setAdjustmentReason(""); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Unable to adjust balance."); }
  }
  const selectedEmployee = data?.employees.find((employee) => employee.id === balanceEmployeeId);
  const totalPages = Math.max(1, Math.ceil((data?.pagination.total ?? 0) / (data?.pagination.limit ?? 20)));
  const years = useMemo(() => [nowYear - 1, nowYear, nowYear + 1], [nowYear]);

  return <main className="min-h-screen bg-[#f6f8fc] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-[#f6f8fc]/90 backdrop-blur-xl dark:border-white/10 dark:bg-[#070b14]/85"><div className="mx-auto flex h-20 max-w-[1500px] items-center gap-3 px-4 sm:px-6 lg:px-8"><Link href="/dashboard" className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5"><ArrowLeft className="size-5" /></Link><div className="grid size-11 place-items-center rounded-2xl bg-emerald-600 text-white"><Leaf className="size-5" /></div><div className="min-w-0 flex-1"><p className="font-black">Leave Management</p><p className="truncate text-xs text-slate-500">{organization.name}</p></div><button onClick={() => void load()} className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /></button>{data?.capabilities.manageCompanySettings && <button onClick={() => setTypeEdit(null)} className="hidden h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold sm:inline-flex dark:border-white/10 dark:bg-white/5"><Settings2 className="size-4" />Leave types</button>}{data?.capabilities.request && <button onClick={() => setRequestOpen(true)} className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white"><Plus className="size-4" />Request leave</button>}</div></header>
    <div className="mx-auto max-w-[1500px] px-4 py-7 sm:px-6 lg:px-8">
      <section className="relative overflow-hidden rounded-[2rem] bg-slate-950 p-6 text-white sm:p-8"><div className="absolute -right-20 -top-24 size-72 rounded-full bg-emerald-500/25 blur-3xl" /><div className="relative"><p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-300">Phase 7 · Request to attendance workflow</p><div className="mt-3 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between"><div><h1 className="text-3xl font-semibold tracking-[-0.045em] sm:text-4xl">Leave, without spreadsheet drift.</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">Balances, approvals, holidays, workdays, attendance updates, and audit history stay connected.</p></div><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Pending", data?.summary.pending ?? 0],["Approved", data?.summary.approved ?? 0],["Approved days", data?.summary.approvedDays ?? 0],["On leave today", data?.summary.onLeaveToday ?? 0]].map(([label,value]) => <div key={String(label)} className="min-w-28 rounded-2xl border border-white/10 bg-white/[0.07] px-3 py-3"><p className="text-[9px] uppercase text-slate-400">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p></div>)}</div></div></div></section>
      {error && <div className="mt-4 flex gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"><CircleAlert className="size-5 shrink-0" />{error}</div>}
      <section className="mt-6 grid gap-6 xl:grid-cols-[1.65fr_1fr]">
        <div className="rounded-3xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900/70 sm:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center"><div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-3.5 size-4 text-slate-400" /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search employee" className={`${inputClass} pl-10`} /></div><select value={year} onChange={(event) => { setYear(Number(event.target.value)); setPage(1); }} className={`${inputClass} lg:w-28`}>{years.map((item) => <option key={item}>{item}</option>)}</select><select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className={`${inputClass} lg:w-36`}><option value="">All statuses</option><option>PENDING</option><option>APPROVED</option><option>REJECTED</option><option>CANCELLED</option></select><select value={branchId} onChange={(event) => { setBranchId(event.target.value); setPage(1); }} className={`${inputClass} lg:w-44`}><option value="">All branches</option>{data?.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></div>
          <div className="mt-4 space-y-3">{loading && !data ? <div className="grid min-h-64 place-items-center"><LoaderCircle className="size-7 animate-spin text-emerald-600" /></div> : data?.requests.map((item) => <article key={item.id} className="rounded-2xl border border-slate-200 p-4 dark:border-white/10"><div className="flex flex-col gap-4 sm:flex-row sm:items-center"><div className="grid size-11 shrink-0 place-items-center rounded-2xl" style={{ backgroundColor: `${item.color}18`, color: item.color }}><CalendarDays className="size-5" /></div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="font-bold">{item.employeeName}</p><span className={`rounded-full px-2.5 py-1 text-[9px] font-bold ring-1 ${statusStyle[item.status]}`}>{item.status}</span><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[9px] font-bold text-slate-600 dark:bg-white/5 dark:text-slate-300">{item.leaveTypeName}</span></div><p className="mt-1 text-xs text-slate-500">{item.employeeNumber} · {item.position} · {item.branchName}</p><p className="mt-2 text-sm font-semibold">{displayDate(item.startDate)}{item.startDate !== item.endDate ? ` – ${displayDate(item.endDate)}` : ""} · {item.requestedDays} day{item.requestedDays === 1 ? "" : "s"}</p><p className="mt-1 line-clamp-2 text-xs text-slate-500">{item.reason}</p>{item.reviewNote && <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-[10px] text-slate-500 dark:bg-white/5">Review: {item.reviewNote}</p>}</div><div className="flex shrink-0 gap-2">{item.status === "PENDING" && canUse(data.scopes.approve, item.branchId) && <><button onClick={() => { setDecision({ item, action: "REJECT" }); setDecisionNote(""); }} className="h-9 rounded-xl border border-rose-200 px-3 text-[10px] font-bold text-rose-600">Reject</button><button onClick={() => { setDecision({ item, action: "APPROVE" }); setDecisionNote(""); }} className="h-9 rounded-xl bg-emerald-600 px-3 text-[10px] font-bold text-white">Approve</button></>}{(item.status === "PENDING" && (canUse(data.scopes.request, item.branchId) || canUse(data.scopes.approve, item.branchId)) || item.status === "APPROVED" && canUse(data.scopes.approve, item.branchId)) && <button onClick={() => { setDecision({ item, action: "CANCEL" }); setDecisionNote(""); }} className="h-9 rounded-xl border border-slate-200 px-3 text-[10px] font-bold">Cancel</button>}</div></div></article>)}</div>
          {!loading && !data?.requests.length && <div className="grid min-h-56 place-items-center text-center"><div><FileCheck2 className="mx-auto size-8 text-slate-300" /><p className="mt-3 font-bold">No leave requests found</p><p className="mt-1 text-sm text-slate-500">Try another filter or submit the first request.</p></div></div>}
          <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4 text-xs dark:border-white/5"><span className="text-slate-500">{data?.pagination.total ?? 0} request(s)</span><div className="flex items-center gap-2"><button disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="grid size-9 place-items-center rounded-xl border border-slate-200 disabled:opacity-30 dark:border-white/10"><ChevronLeft className="size-4" /></button><span className="min-w-16 text-center font-bold">{page}/{totalPages}</span><button disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)} className="grid size-9 place-items-center rounded-xl border border-slate-200 disabled:opacity-30 dark:border-white/10"><ChevronRight className="size-4" /></button></div></div>
        </div>
        <div className="space-y-6">
          <section className="rounded-3xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-slate-900/70"><div className="flex items-center justify-between"><div><p className="font-black">Leave balances</p><p className="mt-1 text-xs text-slate-500">Opening + adjustments − approved usage</p></div><SlidersHorizontal className="size-5 text-emerald-600" /></div><select value={balanceEmployeeId} onChange={(event) => setBalanceEmployeeId(event.target.value)} className={`${inputClass} mt-4`}><option value="">Select employee</option>{data?.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeNumber} · {employee.name}</option>)}</select><div className="mt-4 space-y-3">{data?.balances.map((balance) => <div key={balance.leaveTypeId} className="rounded-2xl border border-slate-200 p-4 dark:border-white/10"><div className="flex items-center gap-3"><span className="size-3 rounded-full" style={{ backgroundColor: balance.color }} /><p className="flex-1 text-sm font-bold">{balance.leaveTypeName}</p><p className="text-xl font-black">{balance.tracksBalance ? balance.available : "∞"}</p></div><div className="mt-3 grid grid-cols-3 gap-2 text-center text-[10px]"><div className="rounded-lg bg-slate-50 p-2 dark:bg-white/5"><p className="text-slate-400">Opening</p><p className="font-bold">{balance.openingBalance}</p></div><div className="rounded-lg bg-slate-50 p-2 dark:bg-white/5"><p className="text-slate-400">Adjustment</p><p className="font-bold">{balance.adjustedBalance}</p></div><div className="rounded-lg bg-slate-50 p-2 dark:bg-white/5"><p className="text-slate-400">Used</p><p className="font-bold">{balance.usedBalance}</p></div></div>{data.capabilities.approve && balance.tracksBalance && selectedEmployee && canUse(data.scopes.approve, selectedEmployee.branchId) && <button onClick={() => setAdjustment(balance)} className="mt-3 inline-flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 text-[10px] font-bold dark:border-white/10"><Pencil className="size-3" />Adjust balance</button>}</div>)}</div></section>
          <section className="rounded-3xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-slate-900/70"><div className="flex items-center justify-between"><div><p className="font-black">Leave types</p><p className="mt-1 text-xs text-slate-500">Company policy defaults</p></div>{data?.capabilities.manageCompanySettings && <button onClick={() => setTypeEdit(null)} className="grid size-9 place-items-center rounded-xl bg-slate-950 text-white dark:bg-white dark:text-slate-950"><Plus className="size-4" /></button>}</div><div className="mt-4 space-y-2">{data?.types.map((type) => <button key={type.id} disabled={!data.capabilities.manageCompanySettings} onClick={() => setTypeEdit(type)} className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-3 text-left disabled:cursor-default dark:border-white/10"><span className="size-3 rounded-full" style={{ backgroundColor: type.color }} /><span className="min-w-0 flex-1"><span className="block text-xs font-bold">{type.name}</span><span className="block text-[10px] text-slate-500">{type.tracksBalance ? `${type.defaultAnnualBalance} default days` : "Untracked"} · {type.isPaid ? "Paid" : "Unpaid"}</span></span><span className={`text-[9px] font-bold ${type.status === "ACTIVE" ? "text-emerald-600" : "text-slate-400"}`}>{type.status}</span></button>)}</div></section>
        </div>
      </section>
    </div>
    <AnimatePresence>{requestOpen && data && <RequestModal data={data} busy={busy} onClose={() => !busy && setRequestOpen(false)} onSave={submitRequest} />}</AnimatePresence>
    <AnimatePresence>{decision && <Modal title={`${decision.action[0]}${decision.action.slice(1).toLowerCase()} leave request`} busy={busy} onClose={() => !busy && setDecision(null)}><div className="space-y-4 p-5"><div className="rounded-2xl bg-slate-50 p-4 text-sm dark:bg-white/5"><p className="font-bold">{decision.item.employeeName}</p><p className="mt-1 text-xs text-slate-500">{decision.item.leaveTypeName} · {displayDate(decision.item.startDate)} · {decision.item.requestedDays} day(s)</p></div><label className="block"><span className="mb-1.5 block text-xs font-bold">Review note {decision.action === "APPROVE" ? "(optional)" : "*"}</span><textarea rows={4} value={decisionNote} onChange={(event) => setDecisionNote(event.target.value)} className="w-full rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10 dark:bg-white/5" /></label><button disabled={busy || (decision.action !== "APPROVE" && decisionNote.trim().length < 3)} onClick={() => void decide()} className={`inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold text-white disabled:opacity-40 ${decision.action === "APPROVE" ? "bg-emerald-600" : decision.action === "REJECT" ? "bg-rose-600" : "bg-slate-700"}`}>{busy ? <LoaderCircle className="size-4 animate-spin" /> : <Check className="size-4" />}Confirm {decision.action.toLowerCase()}</button></div></Modal>}</AnimatePresence>
    <AnimatePresence>{typeEdit !== undefined && <TypeModal key={typeEdit?.id ?? "new"} item={typeEdit} busy={busy} onClose={() => !busy && setTypeEdit(undefined)} onSave={saveType} />}</AnimatePresence>
    <AnimatePresence>{adjustment && <Modal title={`Adjust ${adjustment.leaveTypeName}`} busy={busy} onClose={() => !busy && setAdjustment(null)}><div className="space-y-4 p-5"><div className="rounded-2xl bg-slate-50 p-4 text-sm dark:bg-white/5"><p className="font-bold">{selectedEmployee?.name}</p><p className="mt-1 text-xs text-slate-500">Current available: {adjustment.available} day(s) · {year}</p></div><label className="block"><span className="mb-1.5 block text-xs font-bold">Add or subtract days *</span><input type="number" step="0.5" min="-365" max="365" value={adjustmentDelta} onChange={(event) => setAdjustmentDelta(event.target.value)} placeholder="Example: 2 or -1" className={inputClass} /></label><label className="block"><span className="mb-1.5 block text-xs font-bold">Adjustment reason *</span><textarea rows={3} value={adjustmentReason} onChange={(event) => setAdjustmentReason(event.target.value)} className="w-full rounded-xl border border-slate-200 p-3 text-sm dark:border-white/10 dark:bg-white/5" /></label><button disabled={busy || !Number(adjustmentDelta) || adjustmentReason.trim().length < 3} onClick={() => void adjustBalance()} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-bold text-white disabled:opacity-40">{busy && <LoaderCircle className="size-4 animate-spin" />}Save adjustment</button></div></Modal>}</AnimatePresence>
  </main>;
}
