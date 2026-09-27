"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, Camera, CheckCircle2, CloudOff, LoaderCircle, ScanFace, Settings2, Volume2, WifiOff } from "lucide-react";

const LOCAL_STATION_API = "http://127.0.0.1:8787/api/branch-station";

type BranchStationSettings = {
  motionEnabled: boolean;
  motionSensitivity: number;
  motionActiveSeconds: number;
  minimumFacePixels: number;
  attendanceZoneWidthPercent: number;
  motionThresholdPercent: number;
};

type BranchStationStatus = {
  mode: "USB_ONLY" | string;
  stationVersion: string;
  camera: string;
  input: string;
  usbState: "READY" | "CHECKING" | "RECONNECTING" | "UNAVAILABLE" | "WAITING_FOR_CONFIG" | string;
  motion: string;
  confirmationFrames: number;
  lastAttendance: string | null;
  syncState: "WAITING" | "SENDING" | "SYNCED" | "QUEUED" | "SERVER_RESPONSE" | string;
  pendingSync: number;
  voice: string;
  settings: BranchStationSettings;
};

type Props = { canManage: boolean };

async function localPayload(response: Response) {
  const body = await response.json() as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof body.detail === "string" ? body.detail : "The branch station did not respond.");
  return body as unknown as BranchStationStatus;
}

function inputTone(state: string) {
  return state === "READY" ? "border-emerald-300/30 bg-emerald-300/10 text-emerald-100" : "border-amber-300/30 bg-amber-300/10 text-amber-100";
}

function syncTone(state: string) {
  if (state === "SYNCED") return "border-emerald-300/30 bg-emerald-300/10 text-emerald-100";
  if (state === "QUEUED" || state === "SENDING") return "border-amber-300/30 bg-amber-300/10 text-amber-100";
  if (state === "SERVER_RESPONSE") return "border-rose-300/30 bg-rose-300/10 text-rose-100";
  return "border-white/10 bg-black/20 text-slate-200";
}

function recognitionIsActive(motion: string) {
  const value = motion.toLowerCase();
  return ["face detected", "motion detected", "checking", "matching", "confirming"].some((signal) => value.includes(signal));
}

export default function BranchAttendanceStatus({ canManage }: Props) {
  const [status, setStatus] = useState<BranchStationStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [settings, setSettings] = useState<BranchStationSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [lastAttendanceNotice, setLastAttendanceNotice] = useState<string | null>(null);
  const latestAttendanceRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (document.visibilityState === "hidden") return;
    try {
      const response = await fetch(`${LOCAL_STATION_API}/status`, { cache: "no-store" });
      const next = await localPayload(response);
      setStatus(next);
      setUnavailable(false);
      setSettings((current) => current ?? next.settings);
      const nextAttendance = next.lastAttendance?.trim() || null;
      if (nextAttendance !== latestAttendanceRef.current) {
        latestAttendanceRef.current = nextAttendance;
        setLastAttendanceNotice(nextAttendance);
      }
    } catch {
      setUnavailable(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 5_000);
    const onVisibility = () => { if (document.visibilityState === "visible") void load(); };
    window.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("visibilitychange", onVisibility);
    };
  }, [load]);

  // A recognition result is useful only while the employee is in front of
  // the camera. Do not re-show the same result on the next status poll.
  useEffect(() => {
    if (!lastAttendanceNotice) return;
    const timer = window.setTimeout(() => setLastAttendanceNotice(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [lastAttendanceNotice]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  async function save(next: Partial<BranchStationSettings>) {
    if (!settings || saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch(`${LOCAL_STATION_API}/settings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          motionEnabled: settings.motionEnabled,
          motionSensitivity: settings.motionSensitivity,
          motionActiveSeconds: settings.motionActiveSeconds,
          minimumFacePixels: settings.minimumFacePixels,
          attendanceZoneWidthPercent: settings.attendanceZoneWidthPercent,
          ...next,
        }),
      });
      const body = await response.json() as { settings?: BranchStationSettings; detail?: string };
      const nextSettings = body.settings;
      if (!response.ok || !nextSettings) throw new Error(body.detail ?? "Unable to save station controls.");
      setSettings(nextSettings);
      setStatus((current) => current ? { ...current, settings: nextSettings } : current);
      setMessage("Station controls saved to this Pi.");
      void load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to save station controls.");
    } finally {
      setSaving(false);
    }
  }

  async function restore() {
    if (saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch(`${LOCAL_STATION_API}/settings/defaults`, { method: "POST" });
      const body = await response.json() as { settings?: BranchStationSettings; detail?: string };
      const nextSettings = body.settings;
      if (!response.ok || !nextSettings) throw new Error(body.detail ?? "Unable to restore station controls.");
      setSettings(nextSettings);
      setStatus((current) => current ? { ...current, settings: nextSettings } : current);
      setMessage("Recommended station controls restored.");
      void load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to restore station controls.");
    } finally {
      setSaving(false);
    }
  }

  async function testVoice() {
    if (saving) return;
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch(`${LOCAL_STATION_API}/voice-test`, { method: "POST" });
      const body = await response.json() as { message?: string; detail?: string };
      if (!response.ok) throw new Error(body.detail ?? "Unable to request the speaker test.");
      setMessage(body.message ?? "Speaker test requested.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to request the speaker test.");
    } finally {
      setSaving(false);
    }
  }

  const recognitionActive = Boolean(status && recognitionIsActive(status.motion));

  return <section className="h-full overflow-hidden rounded-2xl border border-sky-300/20 bg-gradient-to-br from-sky-500/15 to-violet-500/5 p-4 sm:p-5" aria-live="polite">
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-300 text-slate-950"><ScanFace className="size-5" /></div>
        <div className="min-w-0"><p className="text-[10px] font-black uppercase tracking-[.16em] text-sky-200">Live attendance recognition</p><h2 className="mt-0.5 text-base font-black">USB webcam face gate</h2><p className="mt-1 text-[11px] leading-4 text-slate-300">No camera preview is shown here. Live status comes from this Pi; camera video stays local and is not sent to the browser.</p></div>
      </div>
      <div className={`flex items-center gap-2 self-start rounded-full border px-3 py-2 text-[10px] font-black uppercase tracking-wider ${recognitionActive ? "border-sky-200/40 bg-sky-200/15 text-sky-100" : unavailable ? "border-amber-300/30 bg-amber-300/10 text-amber-100" : "border-white/10 bg-black/20 text-slate-200"}`}><span className={`relative size-2 rounded-full ${recognitionActive ? "status-pulse bg-sky-200 text-sky-200" : unavailable ? "bg-amber-300" : "bg-slate-400"}`} />{recognitionActive ? "Checking face" : unavailable ? "Station unavailable" : "Recognition ready"}</div>
    </div>

    {unavailable && <div className="mt-4 flex gap-3 rounded-2xl border border-amber-300/30 bg-amber-300/10 p-4 text-sm text-amber-100"><WifiOff className="mt-0.5 size-5 shrink-0" /><div><p className="font-black">Local attendance worker is unavailable</p><p className="mt-1 text-xs leading-5 text-amber-100/80">Open Stock Scanner on the branch Pi and make sure the USB-only attendance service is running. No CCTV fallback will be used.</p></div></div>}

    {!status && !unavailable && <div className="mt-4 flex items-center gap-3 rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-slate-300"><LoaderCircle className="size-5 animate-spin text-sky-200" />Checking the local attendance station…</div>}

    {status && <>
      <div className="mt-4 grid gap-3 sm:grid-cols-[148px_1fr]">
        <div className={`relative min-h-36 overflow-hidden rounded-2xl border bg-[#071721] ${recognitionActive ? "border-sky-200/45" : "border-white/10"}`}>
          <div className={`absolute left-1/2 top-1/2 size-24 -translate-x-1/2 -translate-y-1/2 rounded-full border ${recognitionActive ? "border-sky-200/80 recognition-orbit" : "border-sky-200/25"}`} />
          <div className={`absolute left-1/2 top-1/2 grid size-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-2xl ${recognitionActive ? "bg-sky-200 text-slate-950" : "bg-sky-200/10 text-sky-200"}`}><Camera className="size-6" /></div>
          {recognitionActive && <span className="absolute inset-x-3 recognition-sweep h-px bg-sky-200 shadow-[0_0_14px_2px_rgba(186,230,253,.75)]" />}
          <p className="absolute inset-x-3 bottom-3 text-center text-[10px] font-black uppercase tracking-[.11em] text-sky-100">{recognitionActive ? "Face check active" : "Camera standing by"}</p>
        </div>
        <div className="min-w-0 rounded-2xl border border-white/10 bg-black/20 p-3.5"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-black">{recognitionActive ? "Stand still briefly" : "Walk into the centre zone"}</p><p className="mt-1 text-[11px] leading-4 text-slate-300">{recognitionActive ? "The Pi is checking live frames. An attendance event is recorded only after the required frames match." : "The camera is ready. Recognition starts after the attendance gate detects movement."}</p><p className="mt-1.5 text-[10px] text-sky-200/80">Gate: {status.motion}</p></div><Activity className={`mt-0.5 size-4 shrink-0 ${recognitionActive ? "animate-pulse text-sky-200" : "text-slate-500"}`} /></div><div className="mt-3 grid gap-2 sm:grid-cols-3"><div className={`rounded-xl border px-2.5 py-2 ${inputTone(status.usbState)}`}><p className="text-[9px] font-black uppercase tracking-wide opacity-75">USB camera</p><p className="mt-1 truncate text-[11px] font-bold">{status.usbState}</p><p title={status.input} className="mt-0.5 truncate text-[9px] opacity-70">{status.input}</p></div><div className="rounded-xl border border-white/10 bg-white/[.04] px-2.5 py-2"><p className="text-[9px] font-black uppercase tracking-wide text-slate-400">Face frames</p><p className="mt-1 text-[11px] font-bold text-sky-100">{status.confirmationFrames} required</p></div><div className={`rounded-xl border px-2.5 py-2 ${syncTone(status.syncState)}`}><p className="text-[9px] font-black uppercase tracking-wide opacity-75">Cloud sync</p><p className="mt-1 text-[11px] font-bold">{status.syncState}</p></div></div></div>
      </div>
      {lastAttendanceNotice && <div className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2.5 ${syncTone(status.syncState)}`}>{status.syncState === "SYNCED" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <CloudOff className="mt-0.5 size-4 shrink-0" />}<div className="min-w-0"><p className="text-[10px] font-black uppercase tracking-[.11em] opacity-75">Last confirmed match</p><p className="mt-0.5 truncate text-xs font-bold">{lastAttendanceNotice}</p>{status.pendingSync > 0 && <p className="mt-1 text-[10px] font-bold">{status.pendingSync} event{status.pendingSync === 1 ? "" : "s"} waiting to sync</p>}</div></div>}
      <p className="mt-3 inline-flex items-center gap-2 text-[11px] text-slate-300"><Volume2 className="size-3.5 text-sky-200" />{status.voice}</p>

      {canManage && <div className="mt-4 border-t border-white/10 pt-4">
        <button type="button" onClick={() => setShowControls((value) => !value)} className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 text-xs font-black text-white"><Settings2 className="size-4" />{showControls ? "Hide" : "Adjust"} local attendance gate</button>
        {showControls && settings && <div className="mt-4 rounded-2xl border border-white/10 bg-black/20 p-4 sm:p-5">
          <p className="text-xs font-black uppercase tracking-[.14em] text-sky-200">Manager-only station controls</p><p className="mt-1 text-xs leading-5 text-slate-400">These controls decide when the Pi checks a face. They never lower the VisionTime identity-match threshold or the three-frame confirmation.</p>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <label className="block"><span className="flex justify-between gap-3 text-xs font-black"><span>Motion sensitivity</span><span className="text-sky-200">{settings.motionSensitivity}/100</span></span><input className="mt-2 w-full accent-sky-300" type="range" min="1" max="100" value={settings.motionSensitivity} onChange={(event) => setSettings({ ...settings, motionSensitivity: Number(event.target.value) })} /><span className="text-[10px] text-slate-400">Higher reacts to less movement. Current trigger: {settings.motionThresholdPercent}%.</span></label>
            <label className="block"><span className="flex justify-between gap-3 text-xs font-black"><span>Minimum face size</span><span className="text-sky-200">{settings.minimumFacePixels} px</span></span><input className="mt-2 w-full accent-sky-300" type="range" min="70" max="280" step="5" value={settings.minimumFacePixels} onChange={(event) => setSettings({ ...settings, minimumFacePixels: Number(event.target.value) })} /><span className="text-[10px] text-slate-400">Higher means the employee must stand closer.</span></label>
            <label className="block"><span className="flex justify-between gap-3 text-xs font-black"><span>Attendance area width</span><span className="text-sky-200">Center {settings.attendanceZoneWidthPercent}%</span></span><input className="mt-2 w-full accent-sky-300" type="range" min="35" max="95" value={settings.attendanceZoneWidthPercent} onChange={(event) => setSettings({ ...settings, attendanceZoneWidthPercent: Number(event.target.value) })} /><span className="text-[10px] text-slate-400">A narrower centre area ignores people passing at the sides.</span></label>
            <label className="block"><span className="flex justify-between gap-3 text-xs font-black"><span>Checking window</span><span className="text-sky-200">{settings.motionActiveSeconds}s</span></span><input className="mt-2 w-full accent-sky-300" type="range" min="12" max="45" value={settings.motionActiveSeconds} onChange={(event) => setSettings({ ...settings, motionActiveSeconds: Number(event.target.value) })} /><span className="text-[10px] text-slate-400">Keeps the gate open long enough for the Pi’s secure multi-frame check.</span></label>
          </div>
          <label className="mt-4 flex items-center gap-3 text-xs font-bold text-slate-200"><input type="checkbox" checked={settings.motionEnabled} onChange={(event) => setSettings({ ...settings, motionEnabled: event.target.checked })} className="size-4 accent-sky-300" />Require motion before face recognition</label>
          <div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={saving} onClick={() => void save({})} className="inline-flex h-10 items-center gap-2 rounded-xl bg-sky-300 px-4 text-xs font-black text-slate-950 disabled:opacity-50">{saving && <LoaderCircle className="size-4 animate-spin" />}Save to Pi</button><button type="button" disabled={saving} onClick={() => void restore()} className="h-10 rounded-xl border border-white/10 bg-white/5 px-4 text-xs font-black text-white disabled:opacity-50">Restore recommended</button><button type="button" disabled={saving} onClick={() => void testVoice()} className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 text-xs font-black text-white disabled:opacity-50"><Volume2 className="size-4" />Test Bluetooth speaker</button></div>
          {message && <p className="mt-3 text-xs font-semibold text-sky-100">{message}</p>}
        </div>}
      </div>}
    </>}
  </section>;
}
