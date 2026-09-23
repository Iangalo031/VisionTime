"use client";

export type AttendanceStation = {
  id: string;
  branchId: string;
  branchName: string;
  status: "ONLINE" | "OFFLINE" | "ERROR" | "DISABLED";
  lastHeartbeatAt: string | null;
  lastAttendanceAt: string | null;
  lastError: string | null;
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
    timeZone: timezone, hour: "numeric", minute: "2-digit",
  }).format(date);
}

function State({ value }: { value: string }) {
  const online = value === "ONLINE" || value === "READY";
  return <span className={"mt-1 block text-xs font-black " + (online ? "text-emerald-600 dark:text-emerald-300" : "text-slate-500")}>{online ? "ONLINE" : "OFFLINE"}</span>;
}

export default function AttendanceStationStatus({
  stations,
  loading,
  timezone,
}: {
  stations: AttendanceStation[];
  loading: boolean;
  timezone: string;
}) {
  if (!stations.length) {
    return loading ? null : <section className="mt-5 rounded-3xl border border-dashed border-slate-300 p-5 text-sm text-slate-500 dark:border-white/15">No USB attendance station is connected for this branch yet.</section>;
  }
  return (
    <section className="mt-5 grid gap-4 lg:grid-cols-2">
      {stations.map((station) => {
        const health = station.serviceHealth ?? {};
        const webcam = health.usbCamera ?? "OFFLINE";
        const recognition = health.recognition ?? "OFFLINE";
        const stationOnline = station.status === "ONLINE";
        return (
          <article key={station.id} className="rounded-3xl border border-slate-200/80 bg-white p-5 dark:border-white/10 dark:bg-slate-900/70">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.16em] text-blue-600">Attendance station</p>
                <h2 className="mt-1 font-bold">{station.branchName}</h2>
                <p className="mt-1 text-xs text-slate-500">USB Webcam · VisionTime Agent</p>
              </div>
              <span className={"rounded-full px-2.5 py-1 text-[10px] font-black tracking-[0.12em] " + (stationOnline ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300" : "bg-slate-100 text-slate-600 dark:bg-white/5")}>{station.status}</span>
            </div>
            <div className="mt-5 grid grid-cols-3 gap-3 text-center">
              <div className="rounded-2xl bg-slate-50 p-3 dark:bg-white/5"><p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">USB webcam</p><State value={webcam} /></div>
              <div className="rounded-2xl bg-slate-50 p-3 dark:bg-white/5"><p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Recognition</p><State value={recognition} /></div>
              <div className="rounded-2xl bg-slate-50 p-3 dark:bg-white/5"><p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Employees</p><p className="mt-1 text-xs font-black">{health.employeesSynced ?? 0} synced</p></div>
            </div>
            <p className="mt-4 text-xs text-slate-500">Last attendance: <span className="font-bold text-slate-700 dark:text-slate-200">{health.lastAttendance || timeLabel(station.lastAttendanceAt, timezone)}</span></p>
            {station.lastError ? <p className="mt-2 text-xs text-rose-600">{station.lastError}</p> : null}
          </article>
        );
      })}
    </section>
  );
}
