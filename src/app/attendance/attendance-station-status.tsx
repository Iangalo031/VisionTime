"use client";

import { ChevronDown, Trash2, Wifi, WifiOff } from "lucide-react";

export type AttendanceStation = {
  id: string;
  branchId: string;
  branchName: string;
  status: "ONLINE" | "OFFLINE" | "ERROR" | "DISABLED";
  lastHeartbeatAt: string | null;
  lastAttendanceAt: string | null;
  lastError: string | null;
  isCurrent: boolean;
  canRemove: boolean;
  serviceHealth: {
    recognition?: string;
    mediaMtx?: string;
    usbCamera?: string;
    employeesSynced?: number;
    lastAttendance?: string | null;
  } | null;
};

function timeLabel(value: string | null, timezone: string) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function stateLabel(value: string) {
  return value === "ONLINE" || value === "READY" ? "ONLINE" : "OFFLINE";
}

function Signal({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  const online = stateLabel(value) === "ONLINE";
  return (
    <div className="apple-glass-subtle rounded-xl px-3 py-2.5">
      <p className="text-[9px] font-black uppercase tracking-[.12em] text-slate-400 dark:text-slate-500">
        {label}
      </p>
      <p
        className={
          "mt-1 text-xs font-black tracking-[.1em] " +
          (online
            ? "text-emerald-600 dark:text-emerald-300"
            : "text-slate-500 dark:text-slate-400")
        }
      >
        {online ? "ONLINE" : "OFFLINE"}
      </p>
    </div>
  );
}

function StationBadge({ status }: { status: AttendanceStation["status"] }) {
  const online = status === "ONLINE";
  const error = status === "ERROR";
  return (
    <span
      className={
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[9px] font-black uppercase tracking-[.1em] " +
        (online
          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300"
          : error
            ? "bg-rose-50 text-rose-700 dark:bg-rose-400/10 dark:text-rose-300"
            : "bg-slate-100 text-slate-600 dark:bg-white/[.06] dark:text-slate-300")
      }
    >
      {online ? <Wifi className="size-3" /> : <WifiOff className="size-3" />}
      {status}
    </span>
  );
}

export default function AttendanceStationStatus({
  stations,
  loading,
  timezone,
  removingId,
  onRemove,
}: {
  stations: AttendanceStation[];
  loading: boolean;
  timezone: string;
  removingId: string | null;
  onRemove: (station: AttendanceStation) => void;
}) {
  if (!stations.length) {
    return loading ? null : (
      <section className="mt-6 rounded-3xl border border-dashed border-slate-300 px-5 py-4 text-sm text-slate-500 dark:border-white/15 dark:text-slate-400">
        No USB attendance workstation is connected for this branch yet.
      </section>
    );
  }

  const currentStations = stations.filter((station) => station.isCurrent);
  const previousStations = stations.filter((station) => !station.isCurrent);

  return (
    <section className="mt-6 overflow-hidden rounded-3xl border border-slate-200/80 bg-white dark:border-white/10 dark:bg-slate-900/70">
      <div className="flex flex-col gap-3 border-b border-slate-200/80 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-white/10">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[.14em] text-blue-600 dark:text-cyan-300">
            Attendance workstation
          </p>
          <h2 className="mt-0.5 text-sm font-black text-slate-950 dark:text-white">
            USB attendance station
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            The current workstation appears here after the employee attendance list.
          </p>
        </div>
        <span className="apple-glass-subtle inline-flex w-fit items-center gap-2 rounded-full px-3 py-1.5 text-[10px] font-black uppercase tracking-[.1em] text-slate-600 dark:text-slate-300">
          <span className="size-1.5 rounded-full bg-emerald-500" />
          {currentStations.length} current
        </span>
      </div>

      {currentStations.length ? (
        <div className="divide-y divide-slate-100 dark:divide-white/[.06]">
          {currentStations.map((station) => {
            const health = station.serviceHealth ?? {};
            return (
              <article key={station.id} className="p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black text-slate-950 dark:text-white">
                      {station.branchName}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      USB webcam · VisionTime Agent
                    </p>
                  </div>
                  <StationBadge status={station.status} />
                </div>
                <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                  <Signal label="USB webcam" value={health.usbCamera ?? "OFFLINE"} />
                  <Signal label="Recognition" value={health.recognition ?? "OFFLINE"} />
                  <div className="apple-glass-subtle rounded-xl px-3 py-2.5">
                    <p className="text-[9px] font-black uppercase tracking-[.12em] text-slate-400 dark:text-slate-500">
                      Employees
                    </p>
                    <p className="mt-1 text-xs font-black text-slate-900 dark:text-white">
                      {health.employeesSynced ?? 0} synced
                    </p>
                  </div>
                  <div className="apple-glass-subtle rounded-xl px-3 py-2.5">
                    <p className="text-[9px] font-black uppercase tracking-[.12em] text-slate-400 dark:text-slate-500">
                      Last attendance
                    </p>
                    <p className="mt-1 truncate text-xs font-black text-slate-900 dark:text-white">
                      {health.lastAttendance ?? timeLabel(station.lastAttendanceAt, timezone)}
                    </p>
                  </div>
                </div>
                {station.lastError ? (
                  <p className="mt-3 text-xs text-rose-600 dark:text-rose-300">
                    {station.lastError}
                  </p>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="px-5 py-4 text-sm text-slate-500 dark:text-slate-400">
          A previous workstation record remains, but no current USB attendance workstation is reporting.
        </div>
      )}

      {previousStations.length ? (
        <details className="group border-t border-slate-200/80 dark:border-white/10">
          <summary className="apple-press flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-left [&::-webkit-details-marker]:hidden sm:px-5">
            <div>
              <p className="text-xs font-black text-slate-800 dark:text-slate-100">
                Previous setup records
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Old reinstall/test workstations are kept out of the daily view.
              </p>
            </div>
            <span className="flex items-center gap-2 text-xs font-black text-slate-500 dark:text-slate-300">
              {previousStations.length}
              <ChevronDown className="size-4 transition group-open:rotate-180" />
            </span>
          </summary>
          <div className="divide-y divide-slate-100 bg-slate-50/60 dark:divide-white/[.06] dark:bg-white/[.02]">
            {previousStations.map((station) => (
              <div key={station.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-bold text-slate-800 dark:text-slate-100">
                      {station.branchName}
                    </p>
                    <StationBadge status={station.status} />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Last heartbeat: {timeLabel(station.lastHeartbeatAt, timezone)}
                  </p>
                </div>
                {station.canRemove ? (
                  <button
                    type="button"
                    disabled={removingId === station.id}
                    onClick={() => onRemove(station)}
                    className="apple-press inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 text-xs font-black text-rose-600 transition hover:bg-rose-50 disabled:cursor-wait disabled:opacity-60 dark:border-rose-400/20 dark:bg-white/[.04] dark:text-rose-300 dark:hover:bg-rose-400/10"
                  >
                    <Trash2 className="size-3.5" />
                    {removingId === station.id ? "Removing…" : "Remove record"}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}
