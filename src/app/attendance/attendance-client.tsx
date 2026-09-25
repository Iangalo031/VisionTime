"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import AttendanceStationStatus, { type AttendanceStation } from "./attendance-station-status";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  CircleAlert,
  Clock3,
  Coffee,
  FilePenLine,
  LoaderCircle,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Timer,
  Trash2,
  UserRoundCheck,
  Users,
  X,
  XCircle,
} from "lucide-react";

type Scope = { companyWide: boolean; branchIds: string[] } | null;
type Branch = { id: string; name: string; code: string };
type EmployeeOption = {
  id: string;
  employeeNumber: string;
  name: string;
  branchId: string;
  branchName: string;
};

type AttendanceStatus =
  | "NO_RECORD"
  | "PRESENT"
  | "ABSENT"
  | "LATE"
  | "LEAVE"
  | "HOLIDAY"
  | "REST_DAY"
  | "INCOMPLETE";

type AttendanceRow = {
  attendanceDayId: string | null;
  employeeId: string;
  employeeNumber: string;
  employeeName: string;
  position: string;
  branchId: string;
  branchName: string;
  branchCode: string;
  status: AttendanceStatus;
  regularMinutes: number | null;
  overtimeMinutes: number | null;
  lateMinutes: number | null;
  undertimeMinutes: number | null;
  breakMinutes: number | null;
  firstTimeIn: string | null;
  lastTimeOut: string | null;
  approvedAt: string | null;
  eventCount: number;
  hasPendingCorrection: boolean;
};

type Correction = {
  id: string;
  attendanceDayId: string;
  employeeId: string;
  employeeName: string;
  employeeNumber: string;
  branchName: string;
  workDate: string;
  reason: string;
  proposedStatus: Exclude<AttendanceStatus, "NO_RECORD">;
  proposedFirstTimeIn: string | null;
  proposedLastTimeOut: string | null;
  proposedRegularMinutes: number;
  proposedOvertimeMinutes: number;
  proposedLateMinutes: number;
  proposedUndertimeMinutes: number;
  proposedBreakMinutes: number;
  createdAt: string;
};

type AttendanceResponse = {
  ok: true;
  generatedAt: string;
  date: string;
  attendance: AttendanceRow[];
  branches: Branch[];
  stations: AttendanceStation[];
  employees: EmployeeOption[];
  pendingCorrections: Correction[];
  summary: {
    roster: number;
    present: number;
    late: number;
    incomplete: number;
    noRecord: number;
    overtimeMinutes: number;
  };
  capabilities: { edit: boolean; approve: boolean; void: boolean };
  scopes: { view: Scope; edit: Scope; approve: Scope; void: Scope };
};

const statusLabels: Record<AttendanceStatus, string> = {
  NO_RECORD: "No record",
  PRESENT: "Present",
  ABSENT: "Absent",
  LATE: "Late",
  LEAVE: "Leave",
  HOLIDAY: "Holiday",
  REST_DAY: "Rest day",
  INCOMPLETE: "Incomplete",
};

const statusStyles: Record<AttendanceStatus, string> = {
  NO_RECORD: "bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300",
  PRESENT: "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300",
  ABSENT: "bg-rose-50 text-rose-700 dark:bg-rose-400/10 dark:text-rose-300",
  LATE: "bg-amber-50 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300",
  LEAVE: "bg-blue-50 text-blue-700 dark:bg-blue-400/10 dark:text-blue-300",
  HOLIDAY: "bg-violet-50 text-violet-700 dark:bg-violet-400/10 dark:text-violet-300",
  REST_DAY: "bg-cyan-50 text-cyan-700 dark:bg-cyan-400/10 dark:text-cyan-300",
  INCOMPLETE: "bg-orange-50 text-orange-700 dark:bg-orange-400/10 dark:text-orange-300",
};

function today(timezone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function localDateTimeValue(date = new Date()) {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16);
}

function fromIso(value: string | null) {
  return value ? localDateTimeValue(new Date(value)) : "";
}

function timeLabel(value: string | null, timezone: string) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: timezone,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function duration(minutes: number | null | undefined) {
  const value = Number(minutes ?? 0);
  if (!value) return "0m";
  const hours = Math.floor(value / 60);
  const remainder = value % 60;
  return hours ? `${hours}h ${remainder}m` : `${remainder}m`;
}

function canUse(scope: Scope, branchId: string) {
  return Boolean(scope && (scope.companyWide || scope.branchIds.includes(branchId)));
}

function ModalFrame({
  title,
  subtitle,
  saving,
  onClose,
  children,
}: {
  title: string;
  subtitle: string;
  saving: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/60 p-3 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}
    >
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.98 }}
        className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-[1.75rem] border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-950"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4 dark:border-white/10 dark:bg-slate-950">
          <div><p className="text-lg font-bold">{title}</p><p className="mt-0.5 text-xs text-slate-500">{subtitle}</p></div>
          <button type="button" disabled={saving} onClick={onClose} className="grid size-10 place-items-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5"><X className="size-5" /></button>
        </div>
        {children}
      </motion.div>
    </motion.div>
  );
}

function EventModal({
  employees,
  initialEmployeeId,
  saving,
  onClose,
  onSubmit,
}: {
  employees: EmployeeOption[];
  initialEmployeeId?: string;
  saving: boolean;
  onClose: () => void;
  onSubmit: (value: { employeeId: string; eventType: string; capturedAt: string }) => Promise<void>;
}) {
  const [employeeId, setEmployeeId] = useState(initialEmployeeId ?? employees[0]?.id ?? "");
  const [eventType, setEventType] = useState("TIME_IN");
  const [capturedAt, setCapturedAt] = useState(localDateTimeValue());
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!employeeId || !capturedAt) return setError("Select an employee and event time.");
    try {
      await onSubmit({ employeeId, eventType, capturedAt: new Date(capturedAt).toISOString() });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to record event.");
    }
  }

  const input = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5";
  return (
    <ModalFrame title="Record attendance event" subtitle="Manual source · saved with an audit record" saving={saving} onClose={onClose}>
      <form onSubmit={submit} className="p-5 sm:p-7">
        <div className="space-y-4">
          <label className="block"><span className="mb-1.5 block text-xs font-bold">Employee</span><select required value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className={input}>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeNumber} · {employee.name} · {employee.branchName}</option>)}</select></label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label><span className="mb-1.5 block text-xs font-bold">Event</span><select value={eventType} onChange={(event) => setEventType(event.target.value)} className={input}><option value="TIME_IN">Time in</option><option value="TIME_OUT">Time out</option><option value="BREAK_OUT">Break out</option><option value="BREAK_IN">Break in</option><option value="OVERTIME_START">Overtime start</option><option value="OVERTIME_END">Overtime end</option></select></label>
            <label><span className="mb-1.5 block text-xs font-bold">Date and time</span><input required type="datetime-local" value={capturedAt} onChange={(event) => setCapturedAt(event.target.value)} className={input} /></label>
          </div>
          {error && <div className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"><CircleAlert className="mt-0.5 size-4 shrink-0" />{error}</div>}
        </div>
        <div className="mt-6 flex justify-end gap-3"><button type="button" disabled={saving} onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold dark:border-white/10">Cancel</button><button disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white disabled:opacity-60">{saving ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}{saving ? "Recording…" : "Record event"}</button></div>
      </form>
    </ModalFrame>
  );
}

function CorrectionModal({
  row,
  timezone,
  saving,
  onClose,
  onSubmit,
}: {
  row: AttendanceRow;
  timezone: string;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: Record<string, unknown>) => Promise<void>;
}) {
  const [status, setStatus] = useState<Exclude<AttendanceStatus, "NO_RECORD">>(row.status === "NO_RECORD" ? "INCOMPLETE" : row.status);
  const [firstTimeIn, setFirstTimeIn] = useState(fromIso(row.firstTimeIn));
  const [lastTimeOut, setLastTimeOut] = useState(fromIso(row.lastTimeOut));
  const [regular, setRegular] = useState(String(row.regularMinutes ?? 0));
  const [overtime, setOvertime] = useState(String(row.overtimeMinutes ?? 0));
  const [late, setLate] = useState(String(row.lateMinutes ?? 0));
  const [undertime, setUndertime] = useState(String(row.undertimeMinutes ?? 0));
  const [breakMinutes, setBreakMinutes] = useState(String(row.breakMinutes ?? 0));
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const input = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (reason.trim().length < 5) return setError("Enter a clear correction reason.");
    try {
      await onSubmit({
        attendanceDayId: row.attendanceDayId,
        reason,
        proposedStatus: status,
        proposedFirstTimeIn: firstTimeIn ? new Date(firstTimeIn).toISOString() : null,
        proposedLastTimeOut: lastTimeOut ? new Date(lastTimeOut).toISOString() : null,
        proposedRegularMinutes: Number(regular),
        proposedOvertimeMinutes: Number(overtime),
        proposedLateMinutes: Number(late),
        proposedUndertimeMinutes: Number(undertime),
        proposedBreakMinutes: Number(breakMinutes),
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to request correction.");
    }
  }

  return (
    <ModalFrame title="Request attendance correction" subtitle={`${row.employeeNumber} · ${row.employeeName} · ${timezone}`} saving={saving} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5 p-5 sm:p-7">
        <div className="grid gap-4 sm:grid-cols-2"><label><span className="mb-1.5 block text-xs font-bold">Proposed time in</span><input type="datetime-local" value={firstTimeIn} onChange={(event) => setFirstTimeIn(event.target.value)} className={input} /></label><label><span className="mb-1.5 block text-xs font-bold">Proposed time out</span><input type="datetime-local" value={lastTimeOut} onChange={(event) => setLastTimeOut(event.target.value)} className={input} /></label></div>
        <label className="block"><span className="mb-1.5 block text-xs font-bold">Proposed status</span><select value={status} onChange={(event) => setStatus(event.target.value as Exclude<AttendanceStatus, "NO_RECORD">)} className={input}>{Object.entries(statusLabels).filter(([value]) => value !== "NO_RECORD").map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">{[["Regular", regular, setRegular],["Overtime", overtime, setOvertime],["Late", late, setLate],["Undertime", undertime, setUndertime],["Break", breakMinutes, setBreakMinutes]].map(([label, value, setter]) => <label key={label as string}><span className="mb-1.5 block text-[10px] font-bold">{label as string} min</span><input required type="number" min="0" max="10080" value={value as string} onChange={(event) => (setter as (value: string) => void)(event.target.value)} className={input} /></label>)}</div>
        <label className="block"><span className="mb-1.5 block text-xs font-bold">Reason *</span><textarea required minLength={5} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explain what needs to be corrected…" className="min-h-24 w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5" /></label>
        {error && <div className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"><CircleAlert className="mt-0.5 size-4 shrink-0" />{error}</div>}
        <div className="flex justify-end gap-3"><button type="button" disabled={saving} onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold dark:border-white/10">Cancel</button><button disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white disabled:opacity-60">{saving ? <LoaderCircle className="size-4 animate-spin" /> : <FilePenLine className="size-4" />}Submit request</button></div>
      </form>
    </ModalFrame>
  );
}

function DeleteAttendanceModal({
  row,
  saving,
  onClose,
  onSubmit,
}: {
  row: AttendanceRow;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: { reason: string; confirmation: string }) => Promise<void>;
}) {
  const [reason, setReason] = useState("Reset for a face-recognition test");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const input = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-rose-500 focus:ring-4 focus:ring-rose-500/10 dark:border-white/10 dark:bg-white/5";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (reason.trim().length < 5) return setError("Enter a clear reason for deleting this attendance.");
    if (confirmation !== "DELETE") return setError("Type DELETE exactly to confirm.");
    try {
      await onSubmit({ reason: reason.trim(), confirmation });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to delete attendance.");
    }
  }

  return (
    <ModalFrame title="Delete attendance" subtitle={`${row.employeeNumber} · ${row.employeeName}`} saving={saving} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5 p-5 sm:p-7">
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm leading-6 text-rose-800 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200">
          This removes the active attendance events for this date so the next accepted face scan can create a fresh Time In. VisionTime keeps a protected audit snapshot.
        </div>
        <label className="block"><span className="mb-1.5 block text-xs font-bold">Reason *</span><textarea required minLength={5} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} className="min-h-24 w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-rose-500 focus:ring-4 focus:ring-rose-500/10 dark:border-white/10 dark:bg-white/5" /></label>
        <label className="block"><span className="mb-1.5 block text-xs font-bold">Type <span className="font-mono text-rose-600">DELETE</span> to confirm *</span><input required value={confirmation} onChange={(event) => setConfirmation(event.target.value.toUpperCase())} placeholder="DELETE" className={input} /></label>
        {error && <div className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"><CircleAlert className="mt-0.5 size-4 shrink-0" />{error}</div>}
        <div className="flex justify-end gap-3"><button type="button" disabled={saving} onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold dark:border-white/10">Cancel</button><button disabled={saving || confirmation !== "DELETE"} className="inline-flex h-11 items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-bold text-white disabled:opacity-60">{saving ? <LoaderCircle className="size-4 animate-spin" /> : <Trash2 className="size-4" />}{saving ? "Deleting…" : "Delete attendance"}</button></div>
      </form>
    </ModalFrame>
  );
}

export default function AttendanceClient({
  organization,
}: {
  organization: { name: string; timezone: string };
}) {
  const [date, setDate] = useState(today(organization.timezone));
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [branchId, setBranchId] = useState("");
  const [data, setData] = useState<AttendanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [eventEmployeeId, setEventEmployeeId] = useState<string | null>(null);
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [correctionRow, setCorrectionRow] = useState<AttendanceRow | null>(null);
  const [deleteRow, setDeleteRow] = useState<AttendanceRow | null>(null);
  const [removingStationId, setRemovingStationId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadAttendance = useCallback(async (force = false) => {
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ date });
    if (branchId) params.set("branchId", branchId);
    if (debouncedSearch) params.set("search", debouncedSearch);
    try {
      const response = await fetch(`/api/attendance?${params}`, {
        // Browser cache is private and varies by credentials. Mutations and
        // the refresh button intentionally bypass it.
        cache: force ? "no-store" : "default",
      });
      const result = (await response.json()) as AttendanceResponse | { message?: string };
      if (!response.ok || !("ok" in result) || !result.ok) throw new Error("message" in result ? result.message : "Unable to load attendance.");
      setData(result);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load attendance.");
    } finally {
      setLoading(false);
    }
  }, [branchId, date, debouncedSearch]);

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void loadAttendance();
    };
    const onVisibilityChange = () => refreshWhenVisible();

    refreshWhenVisible();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [loadAttendance]);

  const visibleBranches = useMemo(() => data?.branches.filter((branch) => canUse(data.scopes.view, branch.id)) ?? [], [data]);

  async function recordEvent(value: { employeeId: string; eventType: string; capturedAt: string }) {
    setSaving(true);
    try {
      const response = await fetch("/api/attendance/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
      const result = (await response.json()) as { message?: string };
      if (!response.ok) throw new Error(result.message ?? "Unable to record event.");
      setEventModalOpen(false);
      setEventEmployeeId(null);
      await loadAttendance(true);
    } finally { setSaving(false); }
  }

  async function requestCorrection(payload: Record<string, unknown>) {
    setSaving(true);
    try {
      const response = await fetch("/api/attendance/corrections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = (await response.json()) as { message?: string };
      if (!response.ok) throw new Error(result.message ?? "Unable to request correction.");
      setCorrectionRow(null);
      await loadAttendance(true);
    } finally { setSaving(false); }
  }

  async function deleteAttendance(
    row: AttendanceRow,
    payload: { reason: string; confirmation: string },
  ) {
    if (!row.attendanceDayId) throw new Error("This employee has no attendance record to delete.");
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/attendance/${row.attendanceDayId}/void`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = (await response.json()) as { message?: string };
      if (!response.ok) throw new Error(result.message ?? "Unable to delete attendance.");
      setDeleteRow(null);
      await loadAttendance(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to delete attendance.");
      throw caught;
    } finally { setSaving(false); }
  }

  async function removePreviousStation(station: AttendanceStation) {
    if (!station.canRemove) return;
    const confirmed = window.confirm(
      `Remove the previous ${station.branchName} workstation record? Its old cameras will also be retired. The current branch workstation is protected.`,
    );
    if (!confirmed) return;

    setRemovingStationId(station.id);
    setError("");
    try {
      const response = await fetch(`/api/edge-agents/${station.id}`, {
        method: "DELETE",
      });
      const result = (await response.json()) as { message?: string };
      if (!response.ok) {
        throw new Error(result.message ?? "Unable to remove the previous workstation.");
      }
      await loadAttendance(true);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to remove the previous workstation.",
      );
    } finally {
      setRemovingStationId(null);
    }
  }

  async function reviewCorrection(correction: Correction, action: "APPROVE" | "REJECT") {
    const reviewNote = action === "REJECT" ? window.prompt("Reason for rejection:") : "";
    if (action === "REJECT" && reviewNote === null) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/attendance/corrections/${correction.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, reviewNote }) });
      const result = (await response.json()) as { message?: string };
      if (!response.ok) throw new Error(result.message ?? "Unable to review correction.");
      await loadAttendance(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to review correction.");
    } finally { setSaving(false); }
  }

  function openEvent(employeeId?: string) {
    setEventEmployeeId(employeeId ?? null);
    setEventModalOpen(true);
  }

  const summary = data?.summary ?? { roster: 0, present: 0, late: 0, incomplete: 0, noRecord: 0, overtimeMinutes: 0 };
  const cards = [
    ["Roster", summary.roster, Users, "text-blue-600 bg-blue-50 dark:bg-blue-400/10"],
    ["Present", summary.present, UserRoundCheck, "text-emerald-600 bg-emerald-50 dark:bg-emerald-400/10"],
    ["Late", summary.late, Clock3, "text-amber-600 bg-amber-50 dark:bg-amber-400/10"],
    ["No record", summary.noRecord, AlertCircle, "text-slate-600 bg-slate-100 dark:bg-white/5"],
  ] as const;

  return (
    <main className="min-h-screen bg-[#f6f8fc] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-[#f6f8fc]/90 backdrop-blur-xl dark:border-white/10 dark:bg-[#070b14]/85"><div className="mx-auto flex h-20 max-w-[1500px] items-center gap-3 px-4 sm:px-6 lg:px-8"><Link href="/dashboard" className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 dark:border-white/10 dark:bg-white/5"><ArrowLeft className="size-5" /></Link><div className="grid size-11 place-items-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-600/20"><Clock3 className="size-5" /></div><div className="min-w-0 flex-1"><p className="font-black tracking-[-0.025em]">Attendance</p><p className="truncate text-xs text-slate-500">{organization.name}</p></div>{data?.capabilities.edit && <button onClick={() => openEvent()} disabled={!data.employees.length} className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white disabled:opacity-40"><Plus className="size-4.5" /><span className="hidden sm:inline">Record event</span></button>}</div></header>

      <div className="mx-auto max-w-[1500px] px-4 py-7 sm:px-6 lg:px-8 lg:py-9">
        <section className="relative overflow-hidden rounded-[2rem] bg-slate-950 p-6 text-white shadow-[0_30px_80px_-38px_rgba(15,23,42,0.75)] sm:p-8"><div className="absolute -right-24 -top-28 size-80 rounded-full bg-blue-600/30 blur-3xl" /><div className="relative flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-300">VisionTime Agent v3 · USB attendance</p><h1 className="mt-3 text-3xl font-semibold tracking-[-0.045em] sm:text-4xl">Daily attendance, clearly accounted for.</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">Attendance uses the selected USB webcam only. CCTV streams stay separate for monitoring and never become an attendance fallback.</p></div><div className="rounded-2xl border border-white/10 bg-white/[0.06] px-5 py-4"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Overtime</p><p className="mt-1 text-2xl font-semibold">{duration(summary.overtimeMinutes)}</p></div></div></section>

        <section className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cards.map(([label, value, Icon, style]) => <div key={label} className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-white/10 dark:bg-slate-900/70"><div className="flex items-center gap-3"><div className={`grid size-10 place-items-center rounded-xl ${style}`}><Icon className="size-4.5" /></div><div><p className="text-xs text-slate-500">{label}</p><p className="text-2xl font-semibold">{value}</p></div></div></div>)}</section>

        <section className="mt-5 rounded-3xl border border-slate-200/80 bg-white p-4 dark:border-white/10 dark:bg-slate-900/70"><div className="grid gap-3 md:grid-cols-[180px_1fr_220px_auto]"><label className="relative"><CalendarDays className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm dark:border-white/10 dark:bg-white/5" /></label><label className="relative"><Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search employee…" className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm dark:border-white/10 dark:bg-white/5" /></label><label className="relative"><Building2 className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><select value={branchId} onChange={(event) => setBranchId(event.target.value)} className="h-11 w-full appearance-none rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm dark:border-white/10 dark:bg-white/5"><option value="">All branches</option>{visibleBranches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" /></label><button onClick={() => void loadAttendance(true)} disabled={loading} title="Refresh live attendance data" className="grid h-11 place-items-center rounded-xl border border-slate-200 dark:border-white/10"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} /></button></div><p className="mt-3 text-[11px] text-slate-500">Private cache is used only for this signed-in browser. Attendance updates immediately after an action or manual refresh.</p></section>

        <div className="mt-4 flex items-start gap-2 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs leading-5 text-blue-800 dark:border-blue-400/20 dark:bg-blue-400/10 dark:text-blue-200"><Timer className="mt-0.5 size-4 shrink-0" />Late, undertime, and overtime are calculated only when an active employee schedule exists. Without one, VisionTime records actual worked and break minutes without inventing schedule-based values.</div>
        {error && <div className="mt-4 flex gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"><CircleAlert className="mt-0.5 size-4 shrink-0" />{error}</div>}

        <section className="mt-5 overflow-hidden rounded-3xl border border-slate-200/80 bg-white dark:border-white/10 dark:bg-slate-900/70">
          {loading && !data ? (
            <div className="grid min-h-72 place-items-center"><LoaderCircle className="size-7 animate-spin text-blue-600" /></div>
          ) : !data?.attendance.length ? (
            <div className="grid min-h-72 place-items-center p-8 text-center"><div><div className="mx-auto grid size-14 place-items-center rounded-2xl bg-blue-50 text-blue-600"><Clock3 className="size-6" /></div><p className="mt-4 font-bold">No employees in this view</p></div></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-left">
                <thead><tr className="border-b border-slate-200 text-[10px] font-black uppercase tracking-[0.14em] text-slate-400 dark:border-white/10"><th className="px-5 py-4">Employee</th><th className="px-4 py-4">Status</th><th className="px-4 py-4">Time in</th><th className="px-4 py-4">Time out</th><th className="px-4 py-4">Regular</th><th className="px-4 py-4">Late / Under</th><th className="px-4 py-4">OT / Break</th><th className="px-5 py-4 text-right">Actions</th></tr></thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {data.attendance.map((row) => (
                    <tr key={row.employeeId} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.025]">
                      <td className="px-5 py-4"><p className="text-sm font-bold">{row.employeeName}</p><p className="mt-0.5 font-mono text-[10px] font-bold text-blue-600">{row.employeeNumber} · {row.branchCode}</p></td>
                      <td className="px-4 py-4"><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${statusStyles[row.status]}`}>{statusLabels[row.status]}</span>{row.hasPendingCorrection && <p className="mt-1.5 text-[9px] font-bold text-amber-600">Correction pending</p>}</td>
                      <td className="px-4 py-4 text-sm font-semibold">{timeLabel(row.firstTimeIn, organization.timezone)}</td>
                      <td className="px-4 py-4 text-sm font-semibold">{timeLabel(row.lastTimeOut, organization.timezone)}</td>
                      <td className="px-4 py-4 text-sm">{duration(row.regularMinutes)}</td>
                      <td className="px-4 py-4 text-xs"><p>{duration(row.lateMinutes)} late</p><p className="mt-1 text-slate-400">{duration(row.undertimeMinutes)} under</p></td>
                      <td className="px-4 py-4 text-xs"><p>{duration(row.overtimeMinutes)} OT</p><p className="mt-1 text-slate-400">{duration(row.breakMinutes)} break</p></td>
                      <td className="px-5 py-4"><div className="flex justify-end gap-2">
                        {canUse(data.scopes.edit, row.branchId) && <button type="button" onClick={() => openEvent(row.employeeId)} title="Record event" className="grid size-9 place-items-center rounded-xl border border-slate-200 text-blue-600 dark:border-white/10"><Clock3 className="size-4" /></button>}
                        {row.attendanceDayId && !row.hasPendingCorrection && canUse(data.scopes.edit, row.branchId) && <button type="button" onClick={() => setCorrectionRow(row)} title="Request correction" className="grid size-9 place-items-center rounded-xl border border-slate-200 text-amber-600 dark:border-white/10"><FilePenLine className="size-4" /></button>}
                        {row.attendanceDayId && canUse(data.scopes.void, row.branchId) && <button type="button" onClick={() => setDeleteRow(row)} title="Delete attendance" className="grid size-9 place-items-center rounded-xl border border-rose-200 text-rose-600 dark:border-rose-400/30"><Trash2 className="size-4" /></button>}
                        {row.approvedAt && <span title="Approved" className="grid size-9 place-items-center text-emerald-600"><BadgeCheck className="size-4.5" /></span>}
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <AttendanceStationStatus
          stations={data?.stations ?? []}
          loading={loading}
          timezone={organization.timezone}
          removingId={removingStationId}
          onRemove={removePreviousStation}
        />

        {data?.capabilities.approve && (
          <section className="mt-6 rounded-3xl border border-slate-200/80 bg-white p-5 sm:p-6 dark:border-white/10 dark:bg-slate-900/70"><div className="flex items-center justify-between"><div><p className="font-bold">Pending corrections</p><p className="mt-1 text-xs text-slate-500">Review proposed attendance changes</p></div><span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700 dark:bg-amber-400/10 dark:text-amber-300">{data.pendingCorrections.length} pending</span></div>{!data.pendingCorrections.length ? <p className="mt-5 rounded-2xl bg-slate-50 p-4 text-sm text-slate-500 dark:bg-white/[0.03]">No pending correction requests.</p> : <div className="mt-5 space-y-3">{data.pendingCorrections.map((correction) => <div key={correction.id} className="flex flex-col gap-4 rounded-2xl border border-slate-200 p-4 sm:flex-row sm:items-center dark:border-white/10"><div className="min-w-0 flex-1"><p className="text-sm font-bold">{correction.employeeName}</p><p className="mt-1 text-xs text-slate-500">{correction.workDate} · {correction.branchName} · Proposed {statusLabels[correction.proposedStatus]}</p><p className="mt-2 text-xs leading-5 text-slate-600 dark:text-slate-300">{correction.reason}</p></div><div className="flex gap-2"><button disabled={saving} onClick={() => void reviewCorrection(correction, "REJECT")} className="inline-flex h-10 items-center gap-2 rounded-xl border border-rose-200 px-3 text-xs font-bold text-rose-600"><XCircle className="size-4" />Reject</button><button disabled={saving} onClick={() => void reviewCorrection(correction, "APPROVE")} className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white"><Check className="size-4" />Approve</button></div></div>)}</div>}</section>
        )}
      </div>

      <AnimatePresence>{eventModalOpen && data && <EventModal employees={data.employees} initialEmployeeId={eventEmployeeId ?? undefined} saving={saving} onClose={() => !saving && setEventModalOpen(false)} onSubmit={recordEvent} />}</AnimatePresence>
      <AnimatePresence>{correctionRow && <CorrectionModal row={correctionRow} timezone={organization.timezone} saving={saving} onClose={() => !saving && setCorrectionRow(null)} onSubmit={requestCorrection} />}</AnimatePresence>
      <AnimatePresence>{deleteRow && <DeleteAttendanceModal row={deleteRow} saving={saving} onClose={() => !saving && setDeleteRow(null)} onSubmit={(payload) => deleteAttendance(deleteRow, payload)} />}</AnimatePresence>
    </main>
  );
}
