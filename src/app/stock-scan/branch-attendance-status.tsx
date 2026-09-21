"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, Camera, CheckCircle2, CloudOff, EyeOff, LoaderCircle, Settings2, ShieldCheck, Volume2, WifiOff } from "lucide-react";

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

export default function BranchAttendanceStatus({ canManage }: Props) {
  const [status, setStatus] = useState<BranchStationStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [settings, setSettings] = useState<BranchStationSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (document.visibilityState === "hidden") return;
    try {
      const response = await fetch(`${LOCAL_STATION_API}/status`, { cache: "no-store" });
      const next = await localPayload(response);
      setStatus(next);
      setUnavailable(false);
      setSettings((current) => current ?? next.settings);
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

  return <section className="mt-5 overflow-hidden rounded-[2rem] border border-sky-300/20 bg-gradient-to-br from-sky-500/15 to-violet-500/5 p-5 sm:p-6" aria-live="polite">
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 gap-3">
        <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-sky-300 text-slate-950"><ShieldCheck className="size-5" /></div>
        <div className="min-w-0"><p className="text-xs font-black uppercase tracking-[.16em] text-sky-200">Branch attendance station</p><h2 className="mt-1 text-lg font-black">USB webcam attendance</h2><p className="mt-1 text-xs leading-5 text-slate-300">Runs locally on this Pi. CCTV, RTSP, MediaMTX, and live video preview are not used for attendance.</p></div>
      </div>
      <div className="flex items-center gap-2 self-start rounded-full border border-white/10 bg-black/20 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-slate-200"><EyeOff className="size-3.5 text-sky-200" />No camera preview</div>
    </div>

    {unavailable && <div className="mt-4 flex gap-3 rounded-2xl border border-amber-300/30 bg-amber-300/10 p-4 text-sm text-amber-100"><WifiOff className="mt-0.5 size-5 shrink-0" /><div><p className="font-black">Local attendance worker is unavailable</p><p className="mt-1 text-xs leading-5 text-amber-100/80">Open Stock Scanner on the branch Pi and make sure the USB-only attendance service is running. No CCTV fallback will be used.</p></div></div>}

    {!status && !unavailable && <div className="mt-4 flex items-center gap-3 rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-slate-300"><LoaderCircle className="size-5 animate-spin text-sky-200" />Checking the local attendance station…</div>}

    {status && <>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <div className={`rounded-2xl border p-4 ${inputTone(status.usbState)}`}><div className="flex items-center gap-2 font-black"><Camera className="size-4" />USB attendance camera</div><p className="mt-2 text-xs leading-5 opacity-85">{status.input}</p></div>
        <div className="rounded-2xl border border-white/10 bg-black/20 p-4 text-slate-100"><div className="flex items-center gap-2 font-black"><Activity className="size-4 text-sky-200" />Attendance gate</div><p className="mt-2 text-xs leading-5 text-slate-300">{status.motion}</p><p className="mt-2 text-[10px] font-bold uppercase tracking-wider text-sky-200">{status.confirmationFrames} matching frames required</p></div>
        <div className={`rounded-2xl border p-4 ${syncTone(status.syncState)}`}><div className="flex items-center gap-2 font-black">{status.syncState === "SYNCED" ? <CheckCircle2 className="size-4" /> : <CloudOff className="size-4" />}Attendance delivery</div><p className="mt-2 text-xs leading-5 opacity-85">{status.lastAttendance ?? "No confirmed attendance event yet."}</p>{status.pendingSync > 0 && <p className="mt-2 text-[10px] font-bold uppercase tracking-wider">{status.pendingSync} event{status.pendingSync === 1 ? "" : "s"} waiting to sync</p>}</div>
      </div>
      <p className="mt-3 inline-flex items-center gap-2 text-xs text-slate-300"><Volume2 className="size-3.5 text-sky-200" />{status.voice}</p>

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
