"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, Megaphone, Mic, MicOff } from "lucide-react";
import { Room, RoomEvent } from "livekit-client";

type Connection = { ok: true; url: string; token: string };

async function responsePayload(response: Response) {
  const value = await response.json() as Record<string, unknown>;
  if (!response.ok || value.ok !== true) throw new Error(typeof value.message === "string" ? value.message : "Broadcast connection failed.");
  return value;
}

export default function BranchBroadcastControl({ branchId, branchName, enabled }: { branchId: string; branchName: string; enabled: boolean }) {
  const roomRef = useRef<Room | null>(null);
  const startedAt = useRef(0);
  const [status, setStatus] = useState<"idle" | "connecting" | "ready" | "speaking" | "error">("idle");
  const [message, setMessage] = useState("");

  const disconnect = useCallback(() => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) { void room.localParticipant.setMicrophoneEnabled(false); room.disconnect(); }
    setStatus("idle");
  }, []);

  useEffect(() => disconnect, [disconnect]);
  useEffect(() => { disconnect(); setMessage(""); }, [branchId, disconnect]);

  async function connect() {
    if (!enabled || !branchId) return;
    if (roomRef.current?.state === "connected") { setStatus("ready"); return; }
    setStatus("connecting"); setMessage("");
    try {
      const response = await fetch("/api/branch-broadcast/token", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "broadcast", branchId }),
      });
      const credentials = await responsePayload(response) as unknown as Connection;
      const room = new Room({ adaptiveStream: true, dynacast: true });
      room.on(RoomEvent.Disconnected, () => { roomRef.current = null; setStatus("idle"); });
      // Let LiveKit Cloud select a reachable regional edge before the room joins.
      await room.prepareConnection(credentials.url, credentials.token);
      await room.connect(credentials.url, credentials.token);
      roomRef.current = room;
      setStatus("ready");
    } catch (error) {
      setStatus("error"); setMessage(error instanceof Error ? error.message : "Unable to prepare the microphone.");
    }
  }

  async function startTalking() {
    if (!roomRef.current || status !== "ready") return;
    try {
      await roomRef.current.localParticipant.setMicrophoneEnabled(true);
      startedAt.current = Date.now();
      setStatus("speaking");
      void fetch("/api/branch-broadcast/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branchId, event: "START" }) });
    } catch (error) {
      setStatus("error"); setMessage(error instanceof Error ? error.message : "Microphone permission was not granted.");
    }
  }

  async function stopTalking() {
    const room = roomRef.current;
    if (!room || status !== "speaking") return;
    await room.localParticipant.setMicrophoneEnabled(false);
    const durationSeconds = Math.max(0, Math.round((Date.now() - startedAt.current) / 1000));
    setStatus("ready");
    void fetch("/api/branch-broadcast/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branchId, event: "STOP", durationSeconds }) });
  }

  if (!enabled) return null;
  return <div className="relative">
    {status === "idle" || status === "error" ? <button type="button" onClick={() => void connect()} disabled={!branchId} className="inline-flex h-10 items-center gap-2 rounded-xl bg-amber-400 px-4 text-xs font-black text-slate-950 disabled:opacity-50" title={`Prepare broadcast to ${branchName}`}><Megaphone className="size-4" />Broadcast</button> :
      status === "connecting" ? <button type="button" disabled className="inline-flex h-10 items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 text-xs font-black text-amber-800"><LoaderCircle className="size-4 animate-spin" />Connecting</button> :
      <button type="button" onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); void startTalking(); }} onPointerUp={() => void stopTalking()} onPointerCancel={() => void stopTalking()} onKeyDown={(event) => { if ((event.key === " " || event.key === "Enter") && !event.repeat) { event.preventDefault(); void startTalking(); } }} onKeyUp={(event) => { if (event.key === " " || event.key === "Enter") { event.preventDefault(); void stopTalking(); } }} className={`inline-flex h-10 select-none items-center gap-2 rounded-xl px-4 text-xs font-black ${status === "speaking" ? "animate-pulse bg-rose-600 text-white" : "bg-amber-400 text-slate-950"}`} title={`Hold to speak to ${branchName}`}>{status === "speaking" ? <Mic className="size-4" /> : <MicOff className="size-4" />}{status === "speaking" ? "LIVE — release to stop" : "Hold to talk"}</button>}
    {message && <div className="absolute right-0 top-12 z-40 w-72 rounded-xl border border-rose-200 bg-white p-3 text-xs font-semibold text-rose-700 shadow-xl dark:border-rose-400/20 dark:bg-slate-900 dark:text-rose-200">{message}</div>}
  </div>;
}
