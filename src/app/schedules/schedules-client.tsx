"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft, BriefcaseBusiness, Building2, CalendarCheck2, CalendarDays, Check,
  ChevronRight, CircleAlert, Clock3, LoaderCircle, Pencil, Plus, RefreshCw,
  Search, Trash2, UserCheck, UsersRound, X,
} from "lucide-react";

type DayRule = { enabled: boolean; isWorkDay: boolean; startTime: string; endTime: string; breakMinutes: number };
type WeeklyRules = Record<string, DayRule>;
type Schedule = {
  id: string; branchId: string | null; branchName: string | null; name: string;
  scheduleType: "FIXED" | "FLEXIBLE" | "SHIFT" | "OVERNIGHT"; weeklyRules: WeeklyRules;
  graceMinutes: number; lateThresholdMinutes: number; overtimeThresholdMinutes: number;
  status: "ACTIVE" | "INACTIVE"; assignmentCount: number; activeAssignmentCount: number;
};
type Branch = { id: string; code: string; name: string };
type Employee = {
  id: string; employeeNumber: string; name: string; branchId: string; branchName: string;
  position: string; currentScheduleId: string | null; currentScheduleName: string | null;
};
type Assignment = {
  id: string; employeeId: string; employeeNumber: string; employeeName: string; branchName: string;
  scheduleId: string; scheduleName: string; effectiveFrom: string; effectiveTo: string | null;
};
type SchedulesData = {
  ok: true; schedules: Schedule[]; branches: Branch[]; employees: Employee[];
  assignments: Assignment[]; localDate: string; organization: { name: string; timezone: string };
};
type ScheduleDraft = Omit<Schedule, "id" | "branchName" | "assignmentCount" | "activeAssignmentCount"> & { id?: string };

const dayKeys = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const dayLabels = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const inputClass = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5 dark:text-slate-100";

function defaultRules(): WeeklyRules {
  return Object.fromEntries(dayKeys.map((key, index) => [key, {
    enabled: index >= 1 && index <= 5,
    isWorkDay: index >= 1 && index <= 5,
    startTime: "08:00",
    endTime: "17:00",
    breakMinutes: 60,
  }]));
}

function emptyDraft(): ScheduleDraft {
  return {
    name: "", branchId: null, scheduleType: "FIXED", weeklyRules: defaultRules(),
    graceMinutes: 10, lateThresholdMinutes: 0, overtimeThresholdMinutes: 30, status: "ACTIVE",
  };
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="block"><span className="text-[10px] font-black uppercase tracking-wider text-slate-500">{label}</span><div className="mt-1.5">{children}</div>{hint && <span className="mt-1.5 block text-[10px] leading-4 text-slate-400">{hint}</span>}</label>;
}

function Modal({ title, description, onClose, children }: { title: string; description: string; onClose: () => void; children: ReactNode }) {
  return <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 p-4 backdrop-blur-sm"><div className="mx-auto my-6 max-w-4xl overflow-hidden rounded-3xl bg-white shadow-2xl dark:bg-slate-900"><div className="flex items-start gap-3 border-b border-slate-100 p-5 dark:border-white/10"><div className="min-w-0 flex-1"><h2 className="text-xl font-black">{title}</h2><p className="mt-1 text-xs leading-5 text-slate-500">{description}</p></div><button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-xl border border-slate-200 dark:border-white/10" aria-label="Close"><X className="size-4"/></button></div><div className="p-5">{children}</div></div></div>;
}

export default function SchedulesClient({ organization }: { organization: { name: string; timezone: string } }) {
  const [data, setData] = useState<SchedulesData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"templates" | "assignments">("templates");
  const [scheduleDraft, setScheduleDraft] = useState<ScheduleDraft | null>(null);
  const [assignmentOpen, setAssignmentOpen] = useState(false);
  const [assignment, setAssignment] = useState({ scheduleId: "", employeeIds: [] as string[], effectiveFrom: "", effectiveTo: "" });
  const [search, setSearch] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const response = await fetch("/api/schedules", { cache: "no-store", signal });
      const result = await response.json() as SchedulesData | { message?: string };
      if (!response.ok || !("ok" in result) || !result.ok) throw new Error("message" in result ? result.message : "Unable to load schedules.");
      if (signal?.aborted) return;
      setData(result);
      setAssignment((current) => ({ ...current, scheduleId: current.scheduleId || result.schedules.find((item) => item.status === "ACTIVE")?.id || "", effectiveFrom: current.effectiveFrom || result.localDate }));
      setError("");
    } catch (caught) {
      if (!(caught instanceof DOMException && caught.name === "AbortError")) setError(caught instanceof Error ? caught.message : "Unable to load schedules.");
    } finally { if (!signal?.aborted) setLoading(false); }
  }, []);

  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);

  async function request(url: string, options: RequestInit, busy: string) {
    setSaving(busy); setError(""); setNotice("");
    try {
      const response = await fetch(url, options);
      const result = await response.json() as { ok?: boolean; message?: string };
      if (!response.ok || !result.ok) throw new Error(result.message ?? "Unable to save schedule.");
      setNotice(result.message ?? "Schedule saved.");
      await load();
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save schedule.");
      return false;
    } finally { setSaving(""); }
  }

  async function saveSchedule() {
    if (!scheduleDraft) return;
    const editing = Boolean(scheduleDraft.id);
    const ok = await request("/api/schedules", {
      method: editing ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(editing ? { values: scheduleDraft } : { action: "CREATE_SCHEDULE", values: scheduleDraft }),
    }, "schedule");
    if (ok) setScheduleDraft(null);
  }

  async function assignEmployees() {
    const ok = await request("/api/schedules", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ASSIGN", values: { ...assignment, effectiveTo: assignment.effectiveTo || null } }),
    }, "assignment");
    if (ok) { setAssignmentOpen(false); setAssignment((current) => ({ ...current, employeeIds: [], effectiveTo: "" })); }
  }

  async function remove(target: "schedule" | "assignment", id: string, label: string) {
    if (!window.confirm(`Remove ${label}?`)) return;
    await request(`/api/schedules?target=${target}&id=${encodeURIComponent(id)}`, { method: "DELETE" }, `delete-${id}`);
  }

  const selectedSchedule = data?.schedules.find((item) => item.id === assignment.scheduleId);
  const eligibleEmployees = useMemo(() => {
    if (!data) return [];
    const needle = search.trim().toLowerCase();
    return data.employees.filter((employee) => (!selectedSchedule?.branchId || employee.branchId === selectedSchedule.branchId) &&
      (!needle || `${employee.name} ${employee.employeeNumber} ${employee.branchName}`.toLowerCase().includes(needle)));
  }, [data, search, selectedSchedule?.branchId]);
  const activeAssignments = data?.assignments.filter((item) => item.effectiveFrom <= data.localDate && (!item.effectiveTo || item.effectiveTo >= data.localDate)).length ?? 0;
  const futureAssignments = data?.assignments.filter((item) => item.effectiveFrom > data.localDate).length ?? 0;
  const scheduledEmployees = new Set(data?.assignments.filter((item) => item.effectiveFrom <= (data?.localDate ?? "") && (!item.effectiveTo || item.effectiveTo >= (data?.localDate ?? ""))).map((item) => item.employeeId)).size;
  const unscheduled = Math.max(0, (data?.employees.length ?? 0) - scheduledEmployees);

  return <main className="min-h-screen bg-[#f5f7fb] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-[#f5f7fb]/90 backdrop-blur-xl dark:border-white/10 dark:bg-[#070b14]/85"><div className="mx-auto flex h-20 max-w-[1500px] items-center gap-3 px-4 sm:px-6 lg:px-8"><Link href="/dashboard" className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5"><ArrowLeft className="size-5"/></Link><div className="grid size-11 place-items-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-500/20"><CalendarDays className="size-5"/></div><div className="min-w-0 flex-1"><p className="font-black">Schedules</p><p className="truncate text-xs text-slate-500">{organization.name}</p></div><button onClick={() => void load()} className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5" aria-label="Refresh"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`}/></button></div></header>

    <div className="mx-auto max-w-[1500px] px-4 py-7 sm:px-6 lg:px-8">
      <section className="relative overflow-hidden rounded-[2rem] bg-slate-950 p-6 text-white sm:p-8"><div className="absolute -right-24 -top-24 size-80 rounded-full bg-blue-500/30 blur-3xl"/><div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between"><div><p className="text-xs font-black uppercase tracking-[.18em] text-cyan-300">Phase 10.6 · Workforce scheduling</p><h1 className="mt-3 text-3xl font-semibold tracking-[-.045em] sm:text-4xl">Put every employee on the right clock.</h1><p className="mt-3 max-w-3xl text-sm leading-6 text-slate-300">Schedule dates and weekly rules feed attendance, leave, and payroll calculations for {organization.name}.</p></div><div className="flex flex-wrap gap-2"><button onClick={() => setAssignmentOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 text-xs font-black"><UserCheck className="size-4"/>Assign employees</button><button onClick={() => setScheduleDraft(emptyDraft())} className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-black shadow-lg shadow-blue-600/20"><Plus className="size-4"/>New schedule</button></div></div></section>

      {error && <div className="mt-4 flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"><CircleAlert className="size-5 shrink-0"/>{error}</div>}
      {notice && <div className="mt-4 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700"><Check className="size-5 shrink-0"/>{notice}</div>}

      <section className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat icon={CalendarCheck2} label="Templates" value={data?.schedules.length ?? 0} color="blue"/>
        <Stat icon={UserCheck} label="Active assignments" value={activeAssignments} color="emerald"/>
        <Stat icon={UsersRound} label="Without schedule" value={unscheduled} color={unscheduled ? "amber" : "emerald"}/>
        <Stat icon={Clock3} label="Upcoming changes" value={futureAssignments} color="violet"/>
      </section>

      <div className="mt-5 flex gap-2 rounded-2xl border border-slate-200 bg-white p-2 dark:border-white/10 dark:bg-slate-900/70"><button onClick={() => setTab("templates")} className={`h-11 rounded-xl px-4 text-xs font-black ${tab === "templates" ? "bg-blue-600 text-white" : "text-slate-500"}`}>Schedule templates</button><button onClick={() => setTab("assignments")} className={`h-11 rounded-xl px-4 text-xs font-black ${tab === "assignments" ? "bg-blue-600 text-white" : "text-slate-500"}`}>Employee assignments</button></div>

      {loading && !data ? <div className="mt-5 grid min-h-72 place-items-center rounded-3xl border border-slate-200 bg-white dark:border-white/10 dark:bg-slate-900/70"><LoaderCircle className="size-7 animate-spin text-blue-600"/></div> : null}

      {tab === "templates" && data && <section className="mt-5 grid gap-4 xl:grid-cols-2">{data.schedules.map((schedule) => <article key={schedule.id} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-[0_18px_55px_-45px_rgba(15,23,42,.55)] dark:border-white/10 dark:bg-slate-900/70"><div className="flex items-start gap-3"><span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-400/10"><CalendarCheck2 className="size-5"/></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="font-black">{schedule.name}</h2><span className={`rounded-full px-2 py-1 text-[9px] font-black ${schedule.status === "ACTIVE" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{schedule.status}</span></div><p className="mt-1 text-xs text-slate-500">{schedule.branchName || "All branches"} · {schedule.scheduleType.toLowerCase()}</p></div><button onClick={() => setScheduleDraft({ ...schedule })} className="grid size-9 place-items-center rounded-xl border border-slate-200 dark:border-white/10" aria-label="Edit"><Pencil className="size-4"/></button><button disabled={saving === `delete-${schedule.id}`} onClick={() => void remove("schedule", schedule.id, schedule.name)} className="grid size-9 place-items-center rounded-xl border border-rose-200 text-rose-600 disabled:opacity-50" aria-label="Delete">{saving === `delete-${schedule.id}` ? <LoaderCircle className="size-4 animate-spin"/> : <Trash2 className="size-4"/>}</button></div><div className="mt-4 flex flex-wrap gap-2">{dayKeys.map((key, index) => schedule.weeklyRules[key]?.enabled && <span key={key} className="rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-black text-slate-600 dark:bg-white/5 dark:text-slate-300">{dayLabels[index].slice(0, 3)} {schedule.weeklyRules[key].startTime}–{schedule.weeklyRules[key].endTime}</span>)}</div><div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-100 pt-4 text-center dark:border-white/10"><Mini label="Assigned" value={schedule.assignmentCount}/><Mini label="Current" value={schedule.activeAssignmentCount}/><Mini label="Grace" value={`${schedule.graceMinutes}m`}/></div></article>)}{!data.schedules.length && <Empty title="No schedule templates" detail="Create your first schedule template to begin assigning employees." onClick={() => setScheduleDraft(emptyDraft())}/>}</section>}

      {tab === "assignments" && data && <section className="mt-5 overflow-hidden rounded-3xl border border-slate-200 bg-white dark:border-white/10 dark:bg-slate-900/70"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5 dark:border-white/10"><div><h2 className="font-black">Schedule timeline</h2><p className="mt-1 text-xs text-slate-500">Current, upcoming, and historical employee assignments.</p></div><button onClick={() => setAssignmentOpen(true)} className="inline-flex h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-black text-white"><Plus className="size-4"/>Assign</button></div><div className="overflow-x-auto"><table className="min-w-full text-left"><thead className="bg-slate-50 text-[9px] font-black uppercase tracking-wider text-slate-500 dark:bg-white/[.03]"><tr><th className="px-5 py-3">Employee</th><th className="px-5 py-3">Schedule</th><th className="px-5 py-3">Effective dates</th><th className="px-5 py-3">State</th><th className="px-5 py-3 text-right">Action</th></tr></thead><tbody>{data.assignments.map((item) => { const state = item.effectiveFrom > data.localDate ? "UPCOMING" : item.effectiveTo && item.effectiveTo < data.localDate ? "ENDED" : "CURRENT"; return <tr key={item.id} className="border-t border-slate-100 dark:border-white/10"><td className="px-5 py-4"><p className="text-sm font-black">{item.employeeName}</p><p className="mt-1 text-[10px] text-slate-500">{item.employeeNumber} · {item.branchName}</p></td><td className="px-5 py-4 text-sm font-bold">{item.scheduleName}</td><td className="px-5 py-4 text-xs text-slate-500">{item.effectiveFrom} → {item.effectiveTo || "No end date"}</td><td className="px-5 py-4"><span className={`rounded-full px-2 py-1 text-[9px] font-black ${state === "CURRENT" ? "bg-emerald-50 text-emerald-700" : state === "UPCOMING" ? "bg-violet-50 text-violet-700" : "bg-slate-100 text-slate-500"}`}>{state}</span></td><td className="px-5 py-4 text-right"><button disabled={saving === `delete-${item.id}`} onClick={() => void remove("assignment", item.id, `${item.employeeName}'s assignment`)} className="grid size-9 place-items-center rounded-xl border border-rose-200 text-rose-600 disabled:opacity-50">{saving === `delete-${item.id}` ? <LoaderCircle className="size-4 animate-spin"/> : <Trash2 className="size-4"/>}</button></td></tr>; })}</tbody></table></div>{!data.assignments.length && <div className="p-8 text-center text-sm text-slate-500">No employee assignments yet.</div>}</section>}
    </div>

    {scheduleDraft && <Modal title={scheduleDraft.id ? "Edit schedule" : "New schedule"} description="Weekly rules are used directly by attendance, leave, and payroll calculations." onClose={() => setScheduleDraft(null)}><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Field label="Schedule name"><input className={inputClass} value={scheduleDraft.name} onChange={(e) => setScheduleDraft({ ...scheduleDraft, name: e.target.value })}/></Field><Field label="Branch scope"><select className={inputClass} value={scheduleDraft.branchId ?? ""} onChange={(e) => setScheduleDraft({ ...scheduleDraft, branchId: e.target.value || null })}><option value="">All branches</option>{data?.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.code} · {branch.name}</option>)}</select></Field><Field label="Schedule type"><select className={inputClass} value={scheduleDraft.scheduleType} onChange={(e) => setScheduleDraft({ ...scheduleDraft, scheduleType: e.target.value as ScheduleDraft["scheduleType"] })}><option value="FIXED">Fixed</option><option value="FLEXIBLE">Flexible</option><option value="SHIFT">Shift</option><option value="OVERNIGHT">Overnight</option></select></Field><Field label="Status"><select className={inputClass} value={scheduleDraft.status} onChange={(e) => setScheduleDraft({ ...scheduleDraft, status: e.target.value as ScheduleDraft["status"] })}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></Field></div><div className="mt-5 overflow-hidden rounded-2xl border border-slate-200 dark:border-white/10"><div className="hidden grid-cols-[1.2fr_1fr_1fr_1fr] bg-slate-50 px-4 py-3 text-[9px] font-black uppercase tracking-wider text-slate-500 sm:grid dark:bg-white/[.03]"><span>Workday</span><span>Start</span><span>End</span><span>Break</span></div>{dayKeys.map((key, index) => { const rule = scheduleDraft.weeklyRules[key]; return <div key={key} className="grid gap-3 border-t border-slate-100 p-4 sm:grid-cols-[1.2fr_1fr_1fr_1fr] sm:items-center dark:border-white/10"><label className="flex items-center gap-3 text-sm font-bold"><input type="checkbox" checked={rule.enabled} onChange={(e) => setScheduleDraft({ ...scheduleDraft, weeklyRules: { ...scheduleDraft.weeklyRules, [key]: { ...rule, enabled: e.target.checked, isWorkDay: e.target.checked } } })}/>{dayLabels[index]}</label><input aria-label={`${dayLabels[index]} start`} className={inputClass} type="time" disabled={!rule.enabled} value={rule.startTime} onChange={(e) => setScheduleDraft({ ...scheduleDraft, weeklyRules: { ...scheduleDraft.weeklyRules, [key]: { ...rule, startTime: e.target.value } } })}/><input aria-label={`${dayLabels[index]} end`} className={inputClass} type="time" disabled={!rule.enabled} value={rule.endTime} onChange={(e) => setScheduleDraft({ ...scheduleDraft, weeklyRules: { ...scheduleDraft.weeklyRules, [key]: { ...rule, endTime: e.target.value } } })}/><input aria-label={`${dayLabels[index]} break`} className={inputClass} type="number" min={0} max={240} disabled={!rule.enabled} value={rule.breakMinutes} onChange={(e) => setScheduleDraft({ ...scheduleDraft, weeklyRules: { ...scheduleDraft.weeklyRules, [key]: { ...rule, breakMinutes: Number(e.target.value) } } })}/></div>; })}</div><div className="mt-5 grid gap-4 sm:grid-cols-3"><Field label="Grace minutes"><input className={inputClass} type="number" min={0} max={180} value={scheduleDraft.graceMinutes} onChange={(e) => setScheduleDraft({ ...scheduleDraft, graceMinutes: Number(e.target.value) })}/></Field><Field label="Late threshold"><input className={inputClass} type="number" min={0} max={180} value={scheduleDraft.lateThresholdMinutes} onChange={(e) => setScheduleDraft({ ...scheduleDraft, lateThresholdMinutes: Number(e.target.value) })}/></Field><Field label="Overtime threshold"><input className={inputClass} type="number" min={0} max={480} value={scheduleDraft.overtimeThresholdMinutes} onChange={(e) => setScheduleDraft({ ...scheduleDraft, overtimeThresholdMinutes: Number(e.target.value) })}/></Field></div><div className="mt-6 flex justify-end gap-2"><button onClick={() => setScheduleDraft(null)} className="h-11 rounded-xl border border-slate-200 px-4 text-xs font-black dark:border-white/10">Cancel</button><button disabled={Boolean(saving)} onClick={() => void saveSchedule()} className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-5 text-xs font-black text-white disabled:opacity-50">{saving === "schedule" ? <LoaderCircle className="size-4 animate-spin"/> : <CalendarCheck2 className="size-4"/>}Save schedule</button></div></Modal>}

    {assignmentOpen && data && <Modal title="Assign employees" description="A new effective date automatically closes an older active assignment on the preceding day. Overlapping future schedules are blocked." onClose={() => setAssignmentOpen(false)}><div className="grid gap-4 sm:grid-cols-3"><Field label="Schedule"><select className={inputClass} value={assignment.scheduleId} onChange={(e) => setAssignment({ ...assignment, scheduleId: e.target.value, employeeIds: [] })}><option value="">Choose schedule</option>{data.schedules.filter((item) => item.status === "ACTIVE").map((item) => <option key={item.id} value={item.id}>{item.name} · {item.branchName || "All branches"}</option>)}</select></Field><Field label="Effective from"><input className={inputClass} type="date" value={assignment.effectiveFrom} onChange={(e) => setAssignment({ ...assignment, effectiveFrom: e.target.value })}/></Field><Field label="Effective to" hint="Optional"><input className={inputClass} type="date" min={assignment.effectiveFrom} value={assignment.effectiveTo} onChange={(e) => setAssignment({ ...assignment, effectiveTo: e.target.value })}/></Field></div><div className="mt-5 rounded-2xl border border-slate-200 dark:border-white/10"><div className="flex items-center gap-2 border-b border-slate-100 p-3 dark:border-white/10"><Search className="size-4 text-slate-400"/><input className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder="Search employee..." value={search} onChange={(e) => setSearch(e.target.value)}/><span className="text-[10px] font-black text-blue-600">{assignment.employeeIds.length} selected</span></div><div className="max-h-80 overflow-y-auto p-2">{eligibleEmployees.map((employee) => { const checked = assignment.employeeIds.includes(employee.id); return <label key={employee.id} className={`flex cursor-pointer items-center gap-3 rounded-xl p-3 ${checked ? "bg-blue-50 dark:bg-blue-400/10" : "hover:bg-slate-50 dark:hover:bg-white/5"}`}><input type="checkbox" checked={checked} onChange={(e) => setAssignment({ ...assignment, employeeIds: e.target.checked ? [...assignment.employeeIds, employee.id] : assignment.employeeIds.filter((id) => id !== employee.id) })}/><div className="min-w-0 flex-1"><p className="truncate text-sm font-black">{employee.name}</p><p className="mt-1 truncate text-[10px] text-slate-500">{employee.employeeNumber} · {employee.branchName} · {employee.position}</p></div>{employee.currentScheduleName && <span className="hidden rounded-lg bg-slate-100 px-2 py-1 text-[9px] font-bold text-slate-500 sm:block dark:bg-white/5">Current: {employee.currentScheduleName}</span>}</label>; })}{!eligibleEmployees.length && <div className="p-8 text-center text-sm text-slate-500">No eligible employees for this schedule scope.</div>}</div></div><div className="mt-6 flex justify-end gap-2"><button onClick={() => setAssignmentOpen(false)} className="h-11 rounded-xl border border-slate-200 px-4 text-xs font-black dark:border-white/10">Cancel</button><button disabled={Boolean(saving) || !assignment.scheduleId || !assignment.employeeIds.length} onClick={() => void assignEmployees()} className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-5 text-xs font-black text-white disabled:opacity-50">{saving === "assignment" ? <LoaderCircle className="size-4 animate-spin"/> : <UserCheck className="size-4"/>}Assign {assignment.employeeIds.length || ""}</button></div></Modal>}
  </main>;
}

function Stat({ icon: Icon, label, value, color }: { icon: typeof CalendarDays; label: string; value: number; color: "blue" | "emerald" | "amber" | "violet" }) {
  const colors = { blue: "bg-blue-50 text-blue-600", emerald: "bg-emerald-50 text-emerald-600", amber: "bg-amber-50 text-amber-600", violet: "bg-violet-50 text-violet-600" };
  return <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900/70"><span className={`grid size-10 place-items-center rounded-xl ${colors[color]}`}><Icon className="size-4"/></span><div><p className="text-[10px] font-bold text-slate-500">{label}</p><p className="text-xl font-black">{value}</p></div></div>;
}

function Mini({ label, value }: { label: string; value: string | number }) {
  return <div><p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">{label}</p><p className="mt-1 text-sm font-black">{value}</p></div>;
}

function Empty({ title, detail, onClick }: { title: string; detail: string; onClick: () => void }) {
  return <div className="grid min-h-72 place-items-center rounded-3xl border border-slate-200 bg-white p-6 text-center xl:col-span-2 dark:border-white/10 dark:bg-slate-900/70"><div><BriefcaseBusiness className="mx-auto size-9 text-slate-300"/><p className="mt-3 font-black">{title}</p><p className="mt-1 text-sm text-slate-500">{detail}</p><button onClick={onClick} className="mt-4 inline-flex items-center gap-1 text-xs font-black text-blue-600">Create schedule <ChevronRight className="size-3"/></button></div></div>;
}
