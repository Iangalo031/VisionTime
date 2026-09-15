"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ElementType, type ReactNode } from "react";
import {
  ArrowDownToLine, ArrowLeft, BarChart3, Building2, Camera, ChevronLeft, ChevronRight,
  CircleAlert, CircleDollarSign, Clock3, FileBarChart, Filter, LoaderCircle, RefreshCw,
  Printer, Search, TrendingUp, UserCheck, Users,
} from "lucide-react";

type ReportTab = "overview" | "attendance" | "payroll";
type Metadata = {
  branches: Array<{ id: string; name: string; code: string }>;
  employees: Array<{ id: string; employeeNumber: string; name: string; branchId: string }>;
  departments: string[];
  employmentStatuses: string[];
};
type ReportResponse = {
  ok: true;
  report: ReportTab;
  metadata: Metadata;
  organization: { name: string; timezone: string; currency: string };
  generatedAt: string;
  data: Record<string, unknown>;
};
type Filters = {
  from: string; to: string; branchId: string; employeeId: string;
  department: string; employmentStatus: string; status: string; search: string;
};
type AttendanceRow = {
  id: string; workDate: string; status: string; employeeNumber: string; employeeName: string;
  branchName: string; department: string; employmentStatus: string; firstTimeIn: string | null;
  lastTimeOut: string | null; regularMinutes: number; overtimeMinutes: number;
  lateMinutes: number; undertimeMinutes: number; breakMinutes: number;
};
type PayrollRow = {
  id: string; payDate: string; periodName: string; periodStart: string; periodEnd: string;
  status: string; employeeNumber: string; employeeName: string; branchName: string;
  department: string; employmentStatus: string; salaryType: string; daysWorked: number;
  overtimeHours: number; basicPay: number; grossPay: number; totalDeductions: number; netPay: number;
};
type OverviewData = {
  metrics: {
    totalEmployees: number; totalBranches: number; onlineCameras: number; offlineCameras: number;
    presentToday: number; lateToday: number; absentToday: number; overtimeTodayMinutes: number;
    currentPayroll: null | { id: string; name: string; status: string; payDate: string; netPay: number };
  };
  charts: {
    attendanceTrend: Array<{ date: string; present: number; late: number; absent: number; overtimeMinutes: number; undertimeMinutes: number }>;
    branchAttendance: Array<{ branchId: string; branchName: string; present: number; late: number; absent: number }>;
    payrollCosts: Array<{ periodId: string; name: string; payDate: string; gross: number; deductions: number; net: number }>;
    employeeDistribution: Array<{ department: string; count: number }>;
  };
};
type TabularData<Row> = {
  rows: Row[];
  totals: Record<string, number>;
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
};

const inputClass = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5";
const statusColors: Record<string, string> = {
  PRESENT: "bg-emerald-50 text-emerald-700", LATE: "bg-amber-50 text-amber-700",
  ABSENT: "bg-rose-50 text-rose-700", LEAVE: "bg-violet-50 text-violet-700",
  HOLIDAY: "bg-cyan-50 text-cyan-700", REST_DAY: "bg-slate-100 text-slate-600",
  INCOMPLETE: "bg-orange-50 text-orange-700", PAID: "bg-emerald-50 text-emerald-700",
  LOCKED: "bg-violet-50 text-violet-700", APPROVED: "bg-blue-50 text-blue-700",
  FOR_REVIEW: "bg-amber-50 text-amber-700", DRAFT: "bg-slate-100 text-slate-600",
  CALCULATING: "bg-cyan-50 text-cyan-700",
};

function localDate(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function daysBefore(value: string, days: number) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function friendlyDate(value: string) {
  return new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", year: "numeric" }).format(new Date(`${value}T12:00:00Z`));
}

function formatClock(value: string | null, timeZone: string) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-PH", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function formatMinutes(value: number) {
  const hours = Math.floor(value / 60);
  const minutes = value % 60;
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-3xl border border-slate-200 bg-white shadow-[0_18px_50px_-42px_rgba(15,23,42,.55)] dark:border-white/10 dark:bg-slate-900/70 ${className}`}>{children}</div>;
}

function Metric({ label, value, detail, icon: Icon, color }: { label: string; value: ReactNode; detail: string; icon: ElementType; color: string }) {
  return <Card className="p-4"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold text-slate-500">{label}</p><p className="mt-2 text-2xl font-black tracking-tight">{value}</p><p className="mt-1 text-[10px] text-slate-400">{detail}</p></div><div className={`grid size-10 place-items-center rounded-2xl ${color}`}><Icon className="size-4" /></div></div></Card>;
}

function StatusBadge({ value }: { value: string }) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[9px] font-black tracking-wide ${statusColors[value] ?? "bg-slate-100 text-slate-600"}`}>{value.replaceAll("_", " ")}</span>;
}

function TrendChart({ rows }: { rows: OverviewData["charts"]["attendanceTrend"] }) {
  const width = 720; const height = 190; const padding = 26;
  const max = Math.max(1, ...rows.flatMap((row) => [row.present, row.late, row.absent]));
  const points = (key: "present" | "late" | "absent") => rows.map((row, index) => {
    const x = padding + (rows.length <= 1 ? 0 : index * (width - padding * 2) / (rows.length - 1));
    const y = height - padding - row[key] * (height - padding * 2) / max;
    return `${x},${y}`;
  }).join(" ");
  if (!rows.length) return <Empty text="No attendance data in this date range." />;
  return <div><div className="flex flex-wrap gap-4 text-[10px] font-bold"><span className="text-emerald-600">● Present</span><span className="text-amber-600">● Late</span><span className="text-rose-600">● Absent</span></div><svg viewBox={`0 0 ${width} ${height}`} className="mt-4 h-52 w-full" role="img" aria-label="Attendance trend"><defs><linearGradient id="report-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#10b981" stopOpacity=".24"/><stop offset="1" stopColor="#10b981" stopOpacity="0"/></linearGradient></defs>{[0, .25, .5, .75, 1].map((step) => <line key={step} x1={padding} x2={width-padding} y1={padding+(height-padding*2)*step} y2={padding+(height-padding*2)*step} stroke="currentColor" className="text-slate-100 dark:text-white/5" />)}<polyline points={points("present")} fill="none" stroke="#10b981" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/><polyline points={points("late")} fill="none" stroke="#f59e0b" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/><polyline points={points("absent")} fill="none" stroke="#f43f5e" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/></svg><div className="flex justify-between text-[9px] text-slate-400"><span>{friendlyDate(rows[0].date)}</span><span>{friendlyDate(rows.at(-1)?.date ?? rows[0].date)}</span></div></div>;
}

function Bars({ rows, valueKey, money, currency }: { rows: Array<Record<string, unknown>>; valueKey: string; money?: boolean; currency: string }) {
  const max = Math.max(1, ...rows.map((row) => Number(row[valueKey] ?? 0)));
  const formatter = new Intl.NumberFormat("en-PH", money ? { style: "currency", currency, maximumFractionDigits: 0 } : undefined);
  if (!rows.length) return <Empty text="No matching data yet." />;
  return <div className="mt-5 space-y-4">{rows.slice(0, 8).map((row, index) => { const value = Number(row[valueKey] ?? 0); const label = String(row.branchName ?? row.department ?? row.name ?? "Item"); return <div key={`${label}-${index}`}><div className="mb-1.5 flex items-center justify-between gap-3 text-xs"><span className="truncate font-semibold">{label}</span><span className="shrink-0 font-black">{formatter.format(value)}</span></div><div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-white/5"><div className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-400" style={{ width: `${Math.max(3, value / max * 100)}%` }} /></div></div>; })}</div>;
}

function Empty({ text }: { text: string }) {
  return <div className="grid min-h-40 place-items-center text-center"><div><BarChart3 className="mx-auto size-8 text-slate-300"/><p className="mt-3 text-sm text-slate-500">{text}</p></div></div>;
}

export default function ReportsClient({ organization }: { organization: { name: string; timezone: string; currency: string } }) {
  const today = useMemo(() => localDate(organization.timezone), [organization.timezone]);
  const initialFilters = useMemo<Filters>(() => ({ from: daysBefore(today, 29), to: today, branchId: "", employeeId: "", department: "", employmentStatus: "", status: "", search: "" }), [today]);
  const [tab, setTab] = useState<ReportTab>("overview");
  const [draft, setDraft] = useState<Filters>(initialFilters);
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const query = new URLSearchParams({ report: tab, ...filters, page: String(page), pageSize: "25" });
      Object.entries(Object.fromEntries(query)).forEach(([key, value]) => { if (!value) query.delete(key); });
      const response = await fetch(`/api/reports?${query}`, { cache: "no-store", signal });
      const result = await response.json() as ReportResponse | { message?: string };
      if (!response.ok || !("ok" in result) || !result.ok) throw new Error("message" in result ? result.message : "Unable to load reports.");
      if (signal?.aborted) return;
      setData(result); setError("");
    } catch (caught) {
      if (!(caught instanceof DOMException && caught.name === "AbortError")) {
        setError(caught instanceof Error ? caught.message : "Unable to load reports.");
      }
    }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [filters, page, tab]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  function selectTab(value: ReportTab) { setTab(value); setPage(1); setDraft((current) => ({ ...current, status: "" })); setFilters((current) => ({ ...current, status: "" })); }
  function apply() { setPage(1); setFilters(draft); }
  function exportUrl() {
    const query = new URLSearchParams({ report: tab, ...filters });
    [...query.entries()].forEach(([key, value]) => { if (!value) query.delete(key); });
    return `/api/reports/export?${query}`;
  }
  const currentData = data?.report === tab ? data.data : undefined;
  const overview = tab === "overview" ? currentData as unknown as OverviewData | undefined : undefined;
  const attendance = tab === "attendance" ? currentData as unknown as TabularData<AttendanceRow> | undefined : undefined;
  const payroll = tab === "payroll" ? currentData as unknown as TabularData<PayrollRow> | undefined : undefined;
  const metadata = data?.metadata;
  const money = useMemo(() => new Intl.NumberFormat("en-PH", { style: "currency", currency: organization.currency, maximumFractionDigits: 2 }), [organization.currency]);

  return <main className="min-h-screen bg-[#f6f8fc] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-[#f6f8fc]/90 backdrop-blur-xl print:hidden dark:border-white/10 dark:bg-[#070b14]/85"><div className="mx-auto flex h-20 max-w-[1560px] items-center gap-3 px-4 sm:px-6 lg:px-8"><Link href="/dashboard" className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5"><ArrowLeft className="size-5" /></Link><div className="grid size-11 place-items-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-500/20"><FileBarChart className="size-5" /></div><div className="min-w-0 flex-1"><p className="font-black">Reports & Analytics</p><p className="truncate text-xs text-slate-500">{organization.name}</p></div><button onClick={() => void load()} className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5" aria-label="Refresh"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /></button><button onClick={() => window.print()} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold dark:border-white/10 dark:bg-white/5" title="Print or save as PDF"><Printer className="size-4"/><span className="hidden lg:inline">Print / PDF</span></button>{tab !== "overview" && <a href={exportUrl()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white"><ArrowDownToLine className="size-4"/><span className="hidden sm:inline">Export CSV</span></a>}</div></header>
    <div className="mx-auto max-w-[1560px] px-4 py-7 sm:px-6 lg:px-8">
      <section className="relative overflow-hidden rounded-[2rem] bg-slate-950 p-6 text-white sm:p-8"><div className="absolute -right-20 -top-28 size-80 rounded-full bg-blue-500/30 blur-3xl"/><div className="absolute bottom-[-7rem] left-1/3 size-64 rounded-full bg-cyan-400/15 blur-3xl"/><div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-cyan-300">Phase 9 · Decision-ready reporting</p><h1 className="mt-3 text-3xl font-semibold tracking-[-.045em] sm:text-4xl">See the workforce story, clearly.</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">Attendance, payroll cost, branch performance, and export-ready records—always limited to your company and access scope.</p></div><div className="rounded-2xl border border-white/10 bg-white/[.07] px-5 py-4"><p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">Report range</p><p className="mt-1 text-sm font-bold">{friendlyDate(filters.from)} – {friendlyDate(filters.to)}</p><p className="mt-1 text-[10px] text-slate-400">Timezone: {organization.timezone}</p></div></div></section>
      <div className="mt-5 grid grid-cols-3 gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 print:hidden dark:border-white/10 dark:bg-slate-900/70">{(["overview","attendance","payroll"] as ReportTab[]).map((value) => <button key={value} onClick={() => selectTab(value)} className={`h-11 rounded-xl text-xs font-black capitalize transition ${tab === value ? "bg-slate-950 text-white shadow-lg dark:bg-white dark:text-slate-950" : "text-slate-500 hover:bg-slate-50 dark:hover:bg-white/5"}`}>{value}</button>)}</div>
      <Card className="mt-5 p-4 print:hidden"><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-8"><label><span className="mb-1 block text-[10px] font-bold text-slate-500">FROM</span><input type="date" value={draft.from} max={draft.to} onChange={(event) => setDraft({ ...draft, from: event.target.value })} className={inputClass}/></label><label><span className="mb-1 block text-[10px] font-bold text-slate-500">TO</span><input type="date" value={draft.to} min={draft.from} onChange={(event) => setDraft({ ...draft, to: event.target.value })} className={inputClass}/></label><label><span className="mb-1 block text-[10px] font-bold text-slate-500">BRANCH</span><select value={draft.branchId} onChange={(event) => setDraft({ ...draft, branchId: event.target.value, employeeId: "" })} className={inputClass}><option value="">All branches</option>{metadata?.branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label><span className="mb-1 block text-[10px] font-bold text-slate-500">EMPLOYEE</span><select value={draft.employeeId} onChange={(event) => setDraft({ ...draft, employeeId: event.target.value })} className={inputClass}><option value="">All employees</option>{metadata?.employees.filter((item) => !draft.branchId || item.branchId === draft.branchId).map((item) => <option key={item.id} value={item.id}>{item.employeeNumber} · {item.name}</option>)}</select></label><label><span className="mb-1 block text-[10px] font-bold text-slate-500">DEPARTMENT</span><select value={draft.department} onChange={(event) => setDraft({ ...draft, department: event.target.value })} className={inputClass}><option value="">All departments</option>{metadata?.departments.map((item) => <option key={item}>{item}</option>)}</select></label><label><span className="mb-1 block text-[10px] font-bold text-slate-500">EMPLOYMENT</span><select value={draft.employmentStatus} onChange={(event) => setDraft({ ...draft, employmentStatus: event.target.value })} className={inputClass}><option value="">All statuses</option>{metadata?.employmentStatuses.map((item) => <option key={item}>{item}</option>)}</select></label><label><span className="mb-1 block text-[10px] font-bold text-slate-500">{tab === "payroll" ? "PAYROLL STATUS" : "ATTENDANCE STATUS"}</span><select disabled={tab === "overview"} value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} className={`${inputClass} disabled:opacity-45`}><option value="">All statuses</option>{(tab === "payroll" ? ["DRAFT","CALCULATING","FOR_REVIEW","APPROVED","PAID","LOCKED"] : ["PRESENT","LATE","ABSENT","LEAVE","HOLIDAY","REST_DAY","INCOMPLETE"]).map((item) => <option key={item}>{item}</option>)}</select></label><button onClick={apply} className="mt-auto inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white"><Filter className="size-4"/>Apply</button></div>{tab !== "overview" && <div className="relative mt-3"><Search className="absolute left-3 top-3.5 size-4 text-slate-400"/><input value={draft.search} onChange={(event) => setDraft({ ...draft, search: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter") apply(); }} placeholder="Search employee number or name, then press Enter" className={`${inputClass} pl-10`}/></div>}</Card>
      {error && <div className="mt-4 flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"><CircleAlert className="size-5 shrink-0"/>{error}</div>}
      {loading && !data ? <div className="grid min-h-[420px] place-items-center"><LoaderCircle className="size-8 animate-spin text-blue-600"/></div> : <>
        {tab === "overview" && overview && <Overview data={overview} currency={organization.currency} money={money}/>} 
        {tab === "attendance" && attendance && <AttendanceTable data={attendance} timezone={organization.timezone} page={page} onPage={setPage}/>} 
        {tab === "payroll" && payroll && <PayrollTable data={payroll} money={money} page={page} onPage={setPage}/>} 
      </>}
      {loading && data && <div className="fixed bottom-5 right-5 inline-flex items-center gap-2 rounded-full bg-slate-950 px-4 py-2 text-xs font-bold text-white shadow-xl"><LoaderCircle className="size-4 animate-spin"/>Updating report</div>}
    </div>
  </main>;
}

function Overview({ data, currency, money }: { data: OverviewData; currency: string; money: Intl.NumberFormat }) {
  const metric = data.metrics;
  return <div className="mt-5 space-y-5"><section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8"><Metric label="Employees" value={metric.totalEmployees} detail="Visible roster" icon={Users} color="bg-blue-50 text-blue-600"/><Metric label="Branches" value={metric.totalBranches} detail="In access scope" icon={Building2} color="bg-violet-50 text-violet-600"/><Metric label="Online cameras" value={metric.onlineCameras} detail={`${metric.offlineCameras} need attention`} icon={Camera} color="bg-emerald-50 text-emerald-600"/><Metric label="Present today" value={metric.presentToday} detail="Present + late" icon={UserCheck} color="bg-cyan-50 text-cyan-600"/><Metric label="Late today" value={metric.lateToday} detail="Explicit late records" icon={Clock3} color="bg-amber-50 text-amber-600"/><Metric label="Absent today" value={metric.absentToday} detail="Explicit absence records" icon={CircleAlert} color="bg-rose-50 text-rose-600"/><Metric label="OT today" value={formatMinutes(metric.overtimeTodayMinutes)} detail="Approved daily total" icon={TrendingUp} color="bg-orange-50 text-orange-600"/><Metric label="Current payroll" value={metric.currentPayroll ? money.format(metric.currentPayroll.netPay) : "—"} detail={metric.currentPayroll ? `${metric.currentPayroll.name} · ${metric.currentPayroll.status}` : "No payroll period"} icon={CircleDollarSign} color="bg-indigo-50 text-indigo-600"/></section><section className="grid gap-5 xl:grid-cols-[1.6fr_1fr]"><Card className="p-5"><div><p className="font-black">Attendance trend</p><p className="mt-1 text-xs text-slate-500">Present, late, and explicit absence records by work date</p></div><TrendChart rows={data.charts.attendanceTrend}/></Card><Card className="p-5"><p className="font-black">Branch attendance</p><p className="mt-1 text-xs text-slate-500">Present records in the selected range</p><Bars rows={data.charts.branchAttendance as unknown as Array<Record<string, unknown>>} valueKey="present" currency={currency}/></Card></section><section className="grid gap-5 lg:grid-cols-2"><Card className="p-5"><p className="font-black">Payroll cost trend</p><p className="mt-1 text-xs text-slate-500">Gross payroll by pay date</p><Bars rows={data.charts.payrollCosts as unknown as Array<Record<string, unknown>>} valueKey="gross" money currency={currency}/></Card><Card className="p-5"><p className="font-black">Employee distribution</p><p className="mt-1 text-xs text-slate-500">Roster by department</p><Bars rows={data.charts.employeeDistribution as unknown as Array<Record<string, unknown>>} valueKey="count" currency={currency}/></Card></section></div>;
}

function AttendanceTable({ data, timezone, page, onPage }: { data: TabularData<AttendanceRow>; timezone: string; page: number; onPage: (page: number) => void }) {
  return <div className="mt-5 space-y-5"><section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Records" value={data.totals.total ?? 0} detail={`${data.totals.present ?? 0} present`} icon={FileBarChart} color="bg-blue-50 text-blue-600"/><Metric label="Late" value={data.totals.late ?? 0} detail={formatMinutes(data.totals.lateMinutes ?? 0)} icon={Clock3} color="bg-amber-50 text-amber-600"/><Metric label="Overtime" value={formatMinutes(data.totals.overtimeMinutes ?? 0)} detail="Selected range" icon={TrendingUp} color="bg-emerald-50 text-emerald-600"/><Metric label="Undertime" value={formatMinutes(data.totals.undertimeMinutes ?? 0)} detail={`${data.totals.absent ?? 0} absent records`} icon={CircleAlert} color="bg-rose-50 text-rose-600"/></section><Card className="overflow-hidden"><div className="overflow-x-auto"><table className="min-w-[1180px] w-full text-left text-xs"><thead className="border-b border-slate-200 bg-slate-50 text-[9px] font-black uppercase tracking-widest text-slate-500 dark:border-white/10 dark:bg-white/5"><tr><th className="p-4">Date</th><th className="p-4">Employee</th><th className="p-4">Branch</th><th className="p-4">Status</th><th className="p-4">Time in</th><th className="p-4">Time out</th><th className="p-4">Regular</th><th className="p-4">Late / Under</th><th className="p-4">OT / Break</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-white/5">{data.rows.map((row) => <tr key={row.id} className="hover:bg-slate-50/60 dark:hover:bg-white/[.02]"><td className="p-4 font-semibold">{friendlyDate(row.workDate)}</td><td className="p-4"><p className="font-bold">{row.employeeName}</p><p className="mt-1 text-[10px] text-slate-400">{row.employeeNumber} · {row.department || "No department"}</p></td><td className="p-4">{row.branchName}</td><td className="p-4"><StatusBadge value={row.status}/></td><td className="p-4">{formatClock(row.firstTimeIn, timezone)}</td><td className="p-4">{formatClock(row.lastTimeOut, timezone)}</td><td className="p-4 font-semibold">{formatMinutes(row.regularMinutes)}</td><td className="p-4"><p>{formatMinutes(row.lateMinutes)} late</p><p className="mt-1 text-slate-400">{formatMinutes(row.undertimeMinutes)} under</p></td><td className="p-4"><p>{formatMinutes(row.overtimeMinutes)} OT</p><p className="mt-1 text-slate-400">{formatMinutes(row.breakMinutes)} break</p></td></tr>)}</tbody></table>{!data.rows.length && <Empty text="No attendance records match these filters."/>}</div><Pager pagination={data.pagination} page={page} onPage={onPage}/></Card></div>;
}

function PayrollTable({ data, money, page, onPage }: { data: TabularData<PayrollRow>; money: Intl.NumberFormat; page: number; onPage: (page: number) => void }) {
  return <div className="mt-5 space-y-5"><section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Gross pay" value={money.format(data.totals.grossPay ?? 0)} detail={`${data.totals.periods ?? 0} payroll period(s)`} icon={CircleDollarSign} color="bg-blue-50 text-blue-600"/><Metric label="Deductions" value={money.format(data.totals.totalDeductions ?? 0)} detail={`${data.totals.employees ?? 0} employee(s)`} icon={ArrowDownToLine} color="bg-orange-50 text-orange-600"/><Metric label="Net pay" value={money.format(data.totals.netPay ?? 0)} detail="Selected range" icon={TrendingUp} color="bg-emerald-50 text-emerald-600"/><Metric label="OT + allowances" value={money.format((data.totals.overtimeExpense ?? 0) + (data.totals.allowanceExpense ?? 0))} detail={`${money.format(data.totals.overtimeExpense ?? 0)} overtime`} icon={Clock3} color="bg-violet-50 text-violet-600"/></section><Card className="overflow-hidden"><div className="overflow-x-auto"><table className="min-w-[1220px] w-full text-left text-xs"><thead className="border-b border-slate-200 bg-slate-50 text-[9px] font-black uppercase tracking-widest text-slate-500 dark:border-white/10 dark:bg-white/5"><tr><th className="p-4">Pay date / period</th><th className="p-4">Employee</th><th className="p-4">Branch</th><th className="p-4">Status</th><th className="p-4">Days / OT</th><th className="p-4 text-right">Basic</th><th className="p-4 text-right">Gross</th><th className="p-4 text-right">Deductions</th><th className="p-4 text-right">Net</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-white/5">{data.rows.map((row) => <tr key={row.id} className="hover:bg-slate-50/60 dark:hover:bg-white/[.02]"><td className="p-4"><p className="font-bold">{friendlyDate(row.payDate)}</p><p className="mt-1 text-[10px] text-slate-400">{row.periodName}</p></td><td className="p-4"><p className="font-bold">{row.employeeName}</p><p className="mt-1 text-[10px] text-slate-400">{row.employeeNumber} · {row.salaryType}</p></td><td className="p-4">{row.branchName}</td><td className="p-4"><StatusBadge value={row.status}/></td><td className="p-4"><p>{row.daysWorked} worked</p><p className="mt-1 text-slate-400">{row.overtimeHours}h OT</p></td><td className="p-4 text-right">{money.format(row.basicPay)}</td><td className="p-4 text-right font-semibold">{money.format(row.grossPay)}</td><td className="p-4 text-right text-orange-600">{money.format(row.totalDeductions)}</td><td className="p-4 text-right font-black text-emerald-700">{money.format(row.netPay)}</td></tr>)}</tbody></table>{!data.rows.length && <Empty text="No payroll records match these filters."/>}</div><Pager pagination={data.pagination} page={page} onPage={onPage}/></Card></div>;
}

function Pager({ pagination, page, onPage }: { pagination: { total: number; totalPages: number; pageSize: number }; page: number; onPage: (page: number) => void }) {
  return <div className="flex items-center justify-between border-t border-slate-200 px-4 py-4 text-xs dark:border-white/10"><span className="text-slate-500">{pagination.total.toLocaleString("en-PH")} record(s)</span><div className="flex items-center gap-2"><button disabled={page <= 1} onClick={() => onPage(page - 1)} className="grid size-9 place-items-center rounded-xl border border-slate-200 disabled:opacity-30 dark:border-white/10"><ChevronLeft className="size-4"/></button><span className="min-w-20 text-center font-bold">{page} / {pagination.totalPages}</span><button disabled={page >= pagination.totalPages} onClick={() => onPage(page + 1)} className="grid size-9 place-items-center rounded-xl border border-slate-200 disabled:opacity-30 dark:border-white/10"><ChevronRight className="size-4"/></button></div></div>;
}
