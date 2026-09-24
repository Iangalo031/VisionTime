"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Hls from "hls.js";
import {
  ArrowLeft,
  Building2,
  Camera,
  CircleAlert,
  MonitorPlay,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Video,
  Wifi,
  WifiOff,
} from "lucide-react";

type Branch = { id: string; name: string; code: string };
type ServiceHealth = {
  recognition?: string;
  mediaMtx?: string;
  usbCamera?: string;
  cctvCloudSync?: string;
  websitePreview?: string;
  employeesSynced?: number;
  lastAttendance?: string | null;
};
type Agent = {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  softwareVersion: string | null;
  status: "ONLINE" | "OFFLINE" | "ERROR" | "DISABLED";
  lastHeartbeatAt: string | null;
  lastError: string | null;
  serviceHealth?: ServiceHealth | null;
  isCurrent: boolean;
  canRemove: boolean;
};
type CameraItem = {
  id: string;
  branchId: string;
  branchName: string;
  branchCode: string;
  edgeAgentId: string | null;
  edgeAgentName: string | null;
  name: string;
  location: string | null;
  deviceModel: string;
  previewUrl: string | null;
  status: "ONLINE" | "OFFLINE" | "CONNECTING" | "ERROR" | "DISABLED";
  lastConnectedAt: string | null;
  lastHealthAt: string | null;
  lastHealthDetail: string | null;
  lastResolution: string | null;
  lastBitrateKbps: number | null;
};
type ResponseData = {
  ok: true;
  generatedAt: string;
  cameras: CameraItem[];
  agents: Agent[];
  branches: Branch[];
};

const statusStyle: Record<string, string> = {
  ONLINE: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  OFFLINE: "bg-slate-200 text-slate-600 dark:bg-white/10 dark:text-slate-300",
  CONNECTING: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  ERROR: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  DISABLED: "bg-slate-200 text-slate-500 dark:bg-white/10 dark:text-slate-400",
};

function formatTime(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString([], {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

function StatusPill({ status }: { status: string }) {
  const online = status === "ONLINE";
  return (
    <span className={"inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-black tracking-[0.14em] " + (statusStyle[status] ?? statusStyle.OFFLINE)}>
      {online ? <Wifi className="size-3" /> : <WifiOff className="size-3" />}
      {status}
    </span>
  );
}

function HlsPreview({ url, name, status }: { url: string | null; name: string; status: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "failed">("idle");

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) {
      setState("idle");
      return;
    }
    let player: Hls | null = null;
    let disposed = false;
    const fail = () => !disposed && setState("failed");
    setState("loading");
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = url;
      void video.play().catch(() => undefined);
    } else if (Hls.isSupported()) {
      player = new Hls({ lowLatencyMode: true, maxLiveSyncPlaybackRate: 1.25 });
      player.loadSource(url);
      player.attachMedia(video);
      player.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!disposed) void video.play().catch(() => undefined);
      });
      player.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) player?.recoverMediaError();
        else fail();
      });
    } else {
      fail();
    }
    const ready = () => !disposed && setState("ready");
    video.addEventListener("playing", ready);
    video.addEventListener("loadeddata", ready);
    video.addEventListener("error", fail);
    return () => {
      disposed = true;
      video.pause();
      video.removeAttribute("src");
      video.load();
      player?.destroy();
      video.removeEventListener("playing", ready);
      video.removeEventListener("loadeddata", ready);
      video.removeEventListener("error", fail);
    };
  }, [url]);

  return (
    <div className="relative aspect-video overflow-hidden rounded-2xl bg-slate-950">
      {url ? <video ref={videoRef} muted playsInline autoPlay className="h-full w-full object-cover" /> : null}
      <div className="pointer-events-none absolute inset-0 grid place-items-center bg-slate-950/20">
        {(state === "idle" || state === "failed" || status !== "ONLINE") && (
          <div className="rounded-xl bg-slate-950/80 px-3 py-2 text-center text-xs font-semibold text-slate-200 backdrop-blur">
            <Video className="mx-auto mb-1 size-4 text-slate-400" />
            {status === "ONLINE" && !url ? "Preparing website preview" : status === "ONLINE" ? "Preparing live preview" : "Camera is offline"}
          </div>
        )}
      </div>
      <p className="absolute bottom-2 left-2 rounded-lg bg-slate-950/75 px-2 py-1 text-[10px] font-bold text-white">{name}</p>
    </div>
  );
}

function ServiceLine({ label, value }: { label: string; value: string | undefined }) {
  const state = value || "WAITING";
  const displayState = state === "READY" || state === "CONNECTED" ? "ONLINE" : state;
  return (
    <div className="flex items-center justify-between gap-3 text-xs">
      <span className="text-slate-500 dark:text-slate-400">{label}</span>
      <StatusPill status={displayState} />
    </div>
  );
}

export default function CamerasClient({ organization }: { organization: { name: string } }) {
  const [data, setData] = useState<ResponseData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [branchId, setBranchId] = useState("");
  const [removingAgentId, setRemovingAgentId] = useState("");
  const [removingAllPrevious, setRemovingAllPrevious] = useState(false);

  const load = useCallback(async (force = false, quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const response = await fetch("/api/cameras", {
        cache: force ? "no-store" : "default",
      });
      const result = await response.json() as ResponseData | { message?: string };
      if (!response.ok || !("ok" in result) || !result.ok) {
        throw new Error("message" in result ? result.message || "Unable to load cameras." : "Unable to load cameras.");
      }
      setData(result);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load camera monitoring.");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const refreshTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(true, true);
    }, 30_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(refreshTimer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [load]);

  const agents = useMemo(
    () => (data?.agents ?? []).filter((agent) => !branchId || agent.branchId === branchId),
    [branchId, data?.agents],
  );
  const currentAgents = useMemo(() => agents.filter((agent) => agent.isCurrent), [agents]);
  const previousAgents = useMemo(() => agents.filter((agent) => !agent.isCurrent), [agents]);
  const currentAgentIds = useMemo(() => new Set(currentAgents.map((agent) => agent.id)), [currentAgents]);
  const cameras = useMemo(
    () => (data?.cameras ?? []).filter(
      (camera) => (!branchId || camera.branchId === branchId) && (!camera.edgeAgentId || currentAgentIds.has(camera.edgeAgentId)),
    ),
    [branchId, currentAgentIds, data?.cameras],
  );
  const online = cameras.filter((camera) => camera.status === "ONLINE").length;
  const remotePreviewPending = cameras.some((camera) => camera.status === "ONLINE" && !camera.previewUrl);

  const removePreviousWorkstation = useCallback(async (agent: Agent) => {
    const confirmed = window.confirm(
      `Remove the previous setup record “${agent.name}”? Its old CCTV entries will be removed too. The current branch workstation stays connected.`,
    );
    if (!confirmed) return;
    setRemovingAgentId(agent.id);
    try {
      const response = await fetch(`/api/edge-agents/${agent.id}`, { method: "DELETE" });
      const result = await response.json() as { ok?: boolean; message?: string };
      if (!response.ok || !result.ok) throw new Error(result.message || "Unable to remove the previous workstation.");
      await load(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to remove the previous workstation.");
    } finally {
      setRemovingAgentId("");
    }
  }, [load]);

  const removeAllPreviousWorkstations = useCallback(async () => {
    const removable = previousAgents.filter((agent) => agent.canRemove);
    if (!removable.length) return;
    const confirmed = window.confirm(
      `Remove all ${removable.length} previous setup record${removable.length === 1 ? "" : "s"}? Their old CCTV entries will be removed too. Current branch workstations stay connected.`,
    );
    if (!confirmed) return;
    setRemovingAllPrevious(true);
    try {
      for (const agent of removable) {
        const response = await fetch(`/api/edge-agents/${agent.id}`, { method: "DELETE" });
        const result = await response.json() as { ok?: boolean; message?: string };
        if (!response.ok || !result.ok) throw new Error(result.message || "Unable to remove a previous workstation.");
      }
      await load(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to remove the previous workstations.");
    } finally {
      setRemovingAllPrevious(false);
    }
  }, [load, previousAgents]);

  return (
    <div className="min-h-screen bg-[#f6f8fc] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-[#f6f8fc]/90 backdrop-blur-xl dark:border-white/10 dark:bg-[#070b14]/85">
        <div className="mx-auto flex h-20 max-w-[1540px] items-center gap-3 px-4 sm:px-6 lg:px-8">
          <Link href="/dashboard" className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
            <ArrowLeft className="size-5" />
          </Link>
          <div className="grid size-11 place-items-center rounded-2xl bg-violet-600 text-white shadow-lg shadow-violet-600/20"><MonitorPlay className="size-5" /></div>
          <div className="min-w-0 flex-1">
            <p className="font-black tracking-[-0.025em]">CCTV Monitoring</p>
            <p className="truncate text-xs text-slate-500">{organization.name} · monitoring only</p>
          </div>
          <button onClick={() => void load(true)} disabled={loading} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold disabled:opacity-60 dark:border-white/10 dark:bg-white/5">
            <RefreshCw className={"size-4 " + (loading ? "animate-spin" : "")} /> Refresh
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1540px] px-4 py-6 sm:px-6 lg:px-8">
        <section className="overflow-hidden rounded-[2rem] bg-slate-950 p-6 text-white shadow-[0_30px_80px_-38px_rgba(15,23,42,0.75)] sm:p-8">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-300">VisionTime Agent v3</p>
              <h1 className="mt-3 text-3xl font-semibold tracking-[-0.045em] sm:text-4xl">Your branch cameras, without technical setup.</h1>
              <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-300">CCTV is for secure live monitoring only. USB webcam attendance runs separately in the local VisionTime Agent.</p>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Cameras online</p><p className="mt-1 text-2xl font-bold">{online}/{cameras.length}</p></div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Workstations</p><p className="mt-1 text-2xl font-bold">{currentAgents.filter((agent) => agent.status === "ONLINE").length}/{currentAgents.length}</p></div>
              <div className="hidden rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 sm:block"><p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Mode</p><p className="mt-1 text-sm font-bold text-emerald-300">Monitoring only</p></div>
            </div>
          </div>
        </section>

        <section className="mt-5 flex flex-col gap-3 rounded-3xl border border-slate-200/80 bg-white p-4 dark:border-white/10 dark:bg-slate-900/70 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3"><Building2 className="size-4 text-slate-400" /><select value={branchId} onChange={(event) => setBranchId(event.target.value)} className="min-w-0 flex-1 bg-transparent text-sm font-bold outline-none"><option value="">All branches</option>{data?.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></div>
          <p className="text-xs text-slate-500">To add or remove a CCTV, open the VisionTime Agent at that branch.</p>
        </section>

        {error && <section className="mt-5 flex items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/20 dark:bg-rose-500/10 dark:text-rose-300"><CircleAlert className="size-5 shrink-0" />{error}</section>}

        <section className="mt-6 grid gap-5 xl:grid-cols-3">
          {currentAgents.map((agent) => {
            const health = agent.serviceHealth ?? {};
            return <article key={agent.id} className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-slate-900/70">
              <div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-black uppercase tracking-[0.16em] text-violet-600 dark:text-violet-300">{agent.branchName}</p><h2 className="mt-1 font-bold">Branch workstation</h2><p className="mt-1 text-xs text-slate-500">{agent.softwareVersion ? "Agent v" + agent.softwareVersion : "VisionTime Agent"}</p></div><StatusPill status={agent.status} /></div>
              <div className="mt-5 space-y-2.5 border-t border-slate-100 pt-4 dark:border-white/10"><ServiceLine label="Recognition" value={health.recognition} /><ServiceLine label="MediaMTX" value={health.mediaMtx} /><ServiceLine label="USB Camera" value={health.usbCamera} /><ServiceLine label="CCTV sync" value={health.cctvCloudSync} /><ServiceLine label="Website preview" value={health.websitePreview} /></div>
              <div className="mt-4 rounded-2xl bg-slate-50 px-3 py-2.5 text-xs dark:bg-white/5"><span className="font-bold">{health.employeesSynced ?? 0}</span><span className="text-slate-500"> employees synced</span>{health.lastAttendance ? <p className="mt-1 truncate text-slate-500">{health.lastAttendance}</p> : null}</div>
              {agent.lastError ? <p className="mt-3 text-xs text-rose-600 dark:text-rose-300">{agent.lastError}</p> : <p className="mt-3 text-[11px] text-slate-400">Heartbeat: {formatTime(agent.lastHeartbeatAt)}</p>}
            </article>;
          })}
          {!loading && !currentAgents.length && <article className="rounded-3xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-white/15">Install VisionTime Agent, sign in, and select a branch to connect it here.</article>}
        </section>

        {previousAgents.length > 0 && <section className="mt-6 rounded-3xl border border-amber-200 bg-amber-50/70 p-5 dark:border-amber-400/20 dark:bg-amber-400/5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div><h2 className="font-bold">Previous setup records</h2><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">These are old test or reinstall records. They are not needed for the current branch workstation.</p></div><div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-amber-100 px-3 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-amber-800 dark:bg-amber-400/10 dark:text-amber-200">{previousAgents.length} to review</span>{previousAgents.some((agent) => agent.canRemove) && <button type="button" disabled={removingAllPrevious} onClick={() => void removeAllPreviousWorkstations()} className="inline-flex h-9 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white px-3 text-xs font-bold text-rose-700 transition hover:bg-rose-50 disabled:cursor-wait disabled:opacity-60 dark:border-rose-400/20 dark:bg-slate-950/40 dark:text-rose-200 dark:hover:bg-rose-500/10"><Trash2 className="size-3.5" />{removingAllPrevious ? "Removing…" : "Remove all"}</button>}</div></div>
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {previousAgents.map((agent) => <div key={agent.id} className="flex flex-col gap-3 rounded-2xl border border-amber-200/80 bg-white p-4 dark:border-amber-400/15 dark:bg-slate-950/40 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="truncate text-sm font-bold">{agent.branchName} · Previous workstation</p><p className="mt-1 text-xs text-slate-500">{agent.softwareVersion ? "Agent v" + agent.softwareVersion : "Older workstation"} · {formatTime(agent.lastHeartbeatAt)}</p></div>{agent.canRemove && <button type="button" disabled={removingAgentId === agent.id} onClick={() => void removePreviousWorkstation(agent)} className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-rose-600 px-3 text-xs font-bold text-white transition hover:bg-rose-700 disabled:cursor-wait disabled:opacity-60"><Trash2 className="size-4" />{removingAgentId === agent.id ? "Removing…" : "Remove"}</button>}</div>)}
          </div>
        </section>}

        {remotePreviewPending && <section className="mt-6 flex items-start gap-3 rounded-3xl border border-blue-200 bg-blue-50/70 p-5 text-sm text-blue-900 dark:border-blue-400/20 dark:bg-blue-400/5 dark:text-blue-100"><CircleAlert className="mt-0.5 size-5 shrink-0 text-blue-600 dark:text-blue-300" /><div><p className="font-bold">VisionTime is preparing this CCTV’s website preview automatically.</p><p className="mt-1 leading-6 text-blue-800/80 dark:text-blue-100/75">This normally finishes shortly after the local Agent starts or restarts. Attendance and local CCTV monitoring continue normally.</p></div></section>}

        <section className="mt-6">
          <div className="mb-4 flex items-end justify-between gap-4"><div><h2 className="text-xl font-bold tracking-[-0.02em]">Live cameras</h2><p className="mt-1 text-sm text-slate-500">Stream health is reported automatically every 30 seconds.</p></div><span className="hidden items-center gap-2 text-xs text-slate-500 sm:inline-flex"><ShieldCheck className="size-4 text-emerald-500" />No RTSP URLs or camera passwords are shown here.</span></div>
          <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
            {cameras.map((camera) => <article key={camera.id} className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/70">
              <HlsPreview url={camera.previewUrl} name={camera.name} status={camera.status} />
              <div className="p-5"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><h3 className="truncate font-bold">{camera.name}</h3><p className="mt-1 truncate text-xs text-slate-500">{camera.branchName} · {camera.deviceModel || "IP Camera"}</p></div><StatusPill status={camera.status} /></div>
                <div className="mt-4 grid grid-cols-3 gap-2 text-center"><div className="rounded-xl bg-slate-50 px-2 py-2 dark:bg-white/5"><p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Resolution</p><p className="mt-1 text-xs font-bold">{camera.lastResolution ?? "—"}</p></div><div className="rounded-xl bg-slate-50 px-2 py-2 dark:bg-white/5"><p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Bitrate</p><p className="mt-1 text-xs font-bold">{camera.lastBitrateKbps ? String(camera.lastBitrateKbps) + " kbps" : "—"}</p></div><div className="rounded-xl bg-slate-50 px-2 py-2 dark:bg-white/5"><p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Last check</p><p className="mt-1 truncate text-xs font-bold">{formatTime(camera.lastHealthAt)}</p></div></div>
                <p className="mt-4 min-h-5 text-xs text-slate-500">{camera.lastHealthDetail || (camera.status === "ONLINE" ? "Live stream available." : "Waiting for the local VisionTime Agent.")}</p>
              </div>
            </article>)}
            {!loading && !cameras.length && <article className="col-span-full rounded-3xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center dark:border-white/15 dark:bg-slate-900/70"><Camera className="mx-auto size-8 text-slate-300" /><h3 className="mt-3 font-bold">No CCTV cameras yet</h3><p className="mx-auto mt-1 max-w-md text-sm text-slate-500">In the branch agent, click Add CCTV, enter its name, IP, username, and password, then let VisionTime detect the stream automatically.</p></article>}
          </div>
        </section>
      </main>
    </div>
  );
}
