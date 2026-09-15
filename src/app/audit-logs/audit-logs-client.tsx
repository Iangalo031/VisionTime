"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity, ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleAlert,
  Download, Fingerprint, LockKeyhole, RefreshCw, Search, ShieldCheck, UserRoundCheck,
} from "lucide-react";

type AuditLog = {
  id: string; action: string; entityType: string; entityId: string | null;
  actorName: string | null; actorEmail: string | null; createdAt: string;
  requestId: string | null; ipHash: string | null; metadata: unknown;
};
type AuditData = {
  ok: true;
  logs: AuditLog[];
  summary: { total: number; today: number; actors: number; exports: number };
  actions: string[];
  entityTypes: string[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  scope: { companyWide: boolean; branchCount: number };
  organization: { name: string; timezone: string };
};
type Filters = { from: string; to: string; action: string; entityType: string; search: string };

const inputClass = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10 dark:border-white/10 dark:bg-white/5";

function localDate(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function daysBefore(value: string, days: number) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function displayTimestamp(value: string, timeZone: string) {
  return new Intl.DateTimeFormat("en-PH", {
    timeZone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
  }).format(new Date(value));
}

function humanize(value: string) {
  return value.replaceAll(".", " · ").replaceAll("_", " ");
}

function actionStyle(action: string) {
  if (/(deleted|removed|rejected|failed|disabled)/i.test(action)) return "bg-rose-50 text-rose-700 ring-rose-200";
  if (/(approved|created|accepted|verified|completed|sent)/i.test(action)) return "bg-emerald-50 text-emerald-700 ring-emerald-200";
  if (/(exported|viewed|generated)/i.test(action)) return "bg-blue-50 text-blue-700 ring-blue-200";
  if (/(updated|adjusted|corrected|locked)/i.test(action)) return "bg-amber-50 text-amber-700 ring-amber-200";
  return "bg-slate-100 text-slate-700 ring-slate-200";
}

function Metric({ label, value, detail, icon: Icon, color }: { label: string; value: number; detail: string; icon: typeof Activity; color: string }) {
  return <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-[0_18px_50px_-42px_rgba(15,23,42,.55)] dark:border-white/10 dark:bg-slate-900/70"><div className="flex items-start justify-between"><div><p className="text-xs font-semibold text-slate-500">{label}</p><p className="mt-2 text-3xl font-black">{value.toLocaleString("en-PH")}</p><p className="mt-1 text-[10px] text-slate-400">{detail}</p></div><div className={`grid size-10 place-items-center rounded-2xl ${color}`}><Icon className="size-4"/></div></div></div>;
}

export default function AuditLogsClient({ organization }: { organization: { name: string; timezone: string } }) {
  const today = useMemo(() => localDate(organization.timezone), [organization.timezone]);
  const initial = useMemo<Filters>(() => ({ from: daysBefore(today, 29), to: today, action: "", entityType: "", search: "" }), [today]);
  const [draft, setDraft] = useState(initial);
  const [filters, setFilters] = useState(initial);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditData | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ ...filters, page: String(page), pageSize: "30" });
      [...query.entries()].forEach(([key, value]) => { if (!value) query.delete(key); });
      const response = await fetch(`/api/audit-logs?${query}`, { cache: "no-store", signal });
      const result = await response.json() as AuditData | { message?: string };
      if (!response.ok || !("ok" in result) || !result.ok) throw new Error("message" in result ? result.message : "Unable to load audit logs.");
      if (signal?.aborted) return;
      setData(result); setError("");
    } catch (caught) {
      if (!(caught instanceof DOMException && caught.name === "AbortError")) setError(caught instanceof Error ? caught.message : "Unable to load audit logs.");
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [filters, page]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  function applyFilters() { setPage(1); setExpanded(null); setFilters(draft); }

  return <main className="min-h-screen bg-[#f6f8fc] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-[#f6f8fc]/90 backdrop-blur-xl dark:border-white/10 dark:bg-[#070b14]/85"><div className="mx-auto flex h-20 max-w-[1500px] items-center gap-3 px-4 sm:px-6 lg:px-8"><Link href="/dashboard" className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5"><ArrowLeft className="size-5"/></Link><div className="grid size-11 place-items-center rounded-2xl bg-indigo-600 text-white shadow-lg shadow-indigo-500/20"><ShieldCheck className="size-5"/></div><div className="min-w-0 flex-1"><p className="font-black">Audit Logs</p><p className="truncate text-xs text-slate-500">{organization.name}</p></div><button onClick={() => void load()} className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5" aria-label="Refresh"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`}/></button></div></header>
    <div className="mx-auto max-w-[1500px] px-4 py-7 sm:px-6 lg:px-8">
      <section className="relative overflow-hidden rounded-[2rem] bg-slate-950 p-6 text-white sm:p-8"><div className="absolute -right-20 -top-24 size-72 rounded-full bg-indigo-500/30 blur-3xl"/><div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-indigo-300">Phase 10 · Append-only accountability</p><h1 className="mt-3 text-3xl font-semibold tracking-[-.045em] sm:text-4xl">Every sensitive action leaves a trail.</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">Audit entries are tenant-isolated, permission-protected, metadata-redacted, and protected from ordinary update or deletion.</p></div><div className="grid grid-cols-2 gap-2"><div className="rounded-2xl border border-white/10 bg-white/[.07] px-4 py-3"><p className="text-[9px] uppercase tracking-widest text-slate-400">Scope</p><p className="mt-1 text-xs font-bold">{data?.scope.companyWide ? "Company-wide" : `${data?.scope.branchCount ?? 0} branch(es)`}</p></div><div className="rounded-2xl border border-white/10 bg-white/[.07] px-4 py-3"><p className="text-[9px] uppercase tracking-widest text-slate-400">Protection</p><p className="mt-1 text-xs font-bold text-emerald-300">Append-only</p></div></div></div></section>
      {error && <div className="mt-4 flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"><CircleAlert className="size-5 shrink-0"/>{error}</div>}
      <section className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Matching events" value={data?.summary.total ?? 0} detail="Selected filter range" icon={Activity} color="bg-indigo-50 text-indigo-600"/><Metric label="Today" value={data?.summary.today ?? 0} detail={organization.timezone} icon={Fingerprint} color="bg-cyan-50 text-cyan-600"/><Metric label="Actors" value={data?.summary.actors ?? 0} detail="Distinct internal users" icon={UserRoundCheck} color="bg-emerald-50 text-emerald-600"/><Metric label="Report exports" value={data?.summary.exports ?? 0} detail="Tracked downloads" icon={Download} color="bg-blue-50 text-blue-600"/></section>
      <section className="mt-5 rounded-3xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900/70"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6"><label><span className="mb-1 block text-[10px] font-bold text-slate-500">FROM</span><input type="date" max={draft.to} value={draft.from} onChange={(event) => setDraft({ ...draft, from: event.target.value })} className={inputClass}/></label><label><span className="mb-1 block text-[10px] font-bold text-slate-500">TO</span><input type="date" min={draft.from} value={draft.to} onChange={(event) => setDraft({ ...draft, to: event.target.value })} className={inputClass}/></label><label><span className="mb-1 block text-[10px] font-bold text-slate-500">ACTION</span><select value={draft.action} onChange={(event) => setDraft({ ...draft, action: event.target.value })} className={inputClass}><option value="">All actions</option>{data?.actions.map((item) => <option key={item} value={item}>{humanize(item)}</option>)}</select></label><label><span className="mb-1 block text-[10px] font-bold text-slate-500">ENTITY</span><select value={draft.entityType} onChange={(event) => setDraft({ ...draft, entityType: event.target.value })} className={inputClass}><option value="">All entities</option>{data?.entityTypes.map((item) => <option key={item} value={item}>{humanize(item)}</option>)}</select></label><label className="lg:col-span-2"><span className="mb-1 block text-[10px] font-bold text-slate-500">SEARCH</span><div className="relative"><Search className="absolute left-3 top-3.5 size-4 text-slate-400"/><input value={draft.search} onChange={(event) => setDraft({ ...draft, search: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") applyFilters(); }} placeholder="Actor, action, entity, or ID" className={`${inputClass} pl-10`}/></div></label></div><button onClick={applyFilters} className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 text-xs font-bold text-white sm:w-auto sm:px-7"><Search className="size-4"/>Apply filters</button></section>
      <section className="mt-5 overflow-hidden rounded-3xl border border-slate-200 bg-white dark:border-white/10 dark:bg-slate-900/70"><div className="overflow-x-auto"><table className="w-full min-w-[1080px] text-left text-xs"><thead className="border-b border-slate-200 bg-slate-50 text-[9px] font-black uppercase tracking-widest text-slate-500 dark:border-white/10 dark:bg-white/5"><tr><th className="p-4">Timestamp</th><th className="p-4">Actor</th><th className="p-4">Action</th><th className="p-4">Entity</th><th className="p-4">Trace</th><th className="p-4 text-right">Details</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-white/5">{data?.logs.map((item) => <AuditRow key={item.id} item={item} timezone={organization.timezone} open={expanded === item.id} onToggle={() => setExpanded(expanded === item.id ? null : item.id)}/>)}</tbody></table>{!loading && !data?.logs.length && <div className="grid min-h-52 place-items-center text-center"><div><LockKeyhole className="mx-auto size-8 text-slate-300"/><p className="mt-3 font-bold">No matching audit events</p><p className="mt-1 text-sm text-slate-500">Try another date or filter.</p></div></div>}</div><div className="flex items-center justify-between border-t border-slate-200 px-4 py-4 text-xs dark:border-white/10"><span className="text-slate-500">{data?.pagination.total ?? 0} event(s)</span><div className="flex items-center gap-2"><button disabled={page <= 1} onClick={() => setPage(page - 1)} className="grid size-9 place-items-center rounded-xl border border-slate-200 disabled:opacity-30 dark:border-white/10"><ChevronLeft className="size-4"/></button><span className="min-w-20 text-center font-bold">{page} / {data?.pagination.totalPages ?? 1}</span><button disabled={page >= (data?.pagination.totalPages ?? 1)} onClick={() => setPage(page + 1)} className="grid size-9 place-items-center rounded-xl border border-slate-200 disabled:opacity-30 dark:border-white/10"><ChevronRight className="size-4"/></button></div></div></section>
      <div className="mt-4 rounded-2xl border border-indigo-200 bg-indigo-50 p-4 text-xs leading-5 text-indigo-800"><strong>Security note:</strong> IP addresses are stored only as keyed hashes, and secret-like metadata fields are redacted before display. Normal application users cannot edit or delete audit records.</div>
      {loading && <div className="fixed bottom-5 right-5 inline-flex items-center gap-2 rounded-full bg-slate-950 px-4 py-2 text-xs font-bold text-white shadow-xl"><RefreshCw className="size-4 animate-spin"/>Loading audit trail</div>}
    </div>
  </main>;
}

function AuditRow({ item, timezone, open, onToggle }: { item: AuditLog; timezone: string; open: boolean; onToggle: () => void }) {
  return <><tr className="hover:bg-slate-50/60 dark:hover:bg-white/[.02]"><td className="p-4 font-semibold">{displayTimestamp(item.createdAt, timezone)}</td><td className="p-4"><p className="font-bold">{item.actorName ?? "System / edge agent"}</p><p className="mt-1 text-[10px] text-slate-400">{item.actorEmail ?? "No user account"}</p></td><td className="p-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-[9px] font-black ring-1 ${actionStyle(item.action)}`}>{humanize(item.action)}</span></td><td className="p-4"><p className="font-semibold">{humanize(item.entityType)}</p><p className="mt-1 max-w-48 truncate font-mono text-[9px] text-slate-400">{item.entityId ?? "—"}</p></td><td className="p-4"><p className="font-mono text-[9px] text-slate-500">REQ {item.requestId?.slice(0, 14) ?? "—"}</p><p className="mt-1 font-mono text-[9px] text-slate-400">IP {item.ipHash ?? "—"}</p></td><td className="p-4 text-right"><button onClick={onToggle} className="inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200 px-3 text-[10px] font-bold dark:border-white/10">Metadata {open ? <ChevronUp className="size-3"/> : <ChevronDown className="size-3"/>}</button></td></tr>{open && <tr><td colSpan={6} className="bg-slate-50 p-4 dark:bg-white/[.025]"><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-2xl border border-slate-200 bg-white p-4 font-mono text-[11px] leading-5 text-slate-900 shadow-inner dark:border-white/10 dark:bg-slate-950 dark:text-slate-100">{JSON.stringify(item.metadata ?? {}, null, 2)}</pre></td></tr>}</>;
}
