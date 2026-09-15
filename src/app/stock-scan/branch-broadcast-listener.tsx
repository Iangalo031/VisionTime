"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Megaphone, Volume2, VolumeX } from "lucide-react";
import { RemoteTrack, Room, RoomEvent, Track } from "livekit-client";

async function responsePayload(response: Response) {
  const value = await response.json() as Record<string, unknown>;
  if (!response.ok || value.ok !== true) throw new Error(typeof value.message === "string" ? value.message : "Announcement connection failed.");
  return value;
}

export default function BranchBroadcastListener() {
  const roomRef = useRef<Room | null>(null);
  const audioHost = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"off" | "connecting" | "ready" | "live" | "error">("off");
  const [message, setMessage] = useState("");

  useEffect(() => () => { roomRef.current?.disconnect(); roomRef.current = null; }, []);

  async function enable() {
    if (roomRef.current) {
      await roomRef.current.startAudio();
      setStatus("ready");
      return;
    }
    setStatus("connecting"); setMessage("");
    try {
      const response = await fetch("/api/branch-broadcast/token", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "listen" }),
      });
      const credentials = await responsePayload(response) as unknown as { ok: true; url: string; token: string };
      const room = new Room({ adaptiveStream: true });
      room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
        if (track.kind !== Track.Kind.Audio || !audioHost.current) return;
        const element = track.attach();
        element.autoplay = true;
        audioHost.current.appendChild(element);
        setStatus("live");
      });
      room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => { track.detach().forEach((element) => element.remove()); setStatus("ready"); });
      room.on(RoomEvent.Disconnected, () => { roomRef.current = null; setStatus("off"); });
      // Let LiveKit Cloud select a reachable regional edge before the room joins.
      await room.prepareConnection(credentials.url, credentials.token);
      await room.connect(credentials.url, credentials.token);
      await room.startAudio();
      roomRef.current = room;
      setStatus("ready");
    } catch (error) {
      setStatus("error"); setMessage(error instanceof Error ? error.message : "Unable to enable announcements.");
    }
  }

  return <div className={`rounded-2xl border px-4 py-3 ${status === "live" ? "border-amber-300 bg-amber-300/15" : "border-white/10 bg-black/20"}`}>
    <div ref={audioHost} className="hidden" />
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1"><div className="flex items-center gap-2 font-black"><Megaphone className={`size-5 ${status === "live" ? "animate-pulse text-amber-300" : "text-emerald-300"}`} />{status === "live" ? "LIVE branch announcement" : status === "ready" ? "Announcements enabled" : "Branch announcements"}</div><p className="mt-1 text-[10px] text-slate-400">Only announcements for your assigned branch</p></div>
      <button type="button" onClick={() => void enable()} disabled={status === "connecting" || status === "live"} className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-black disabled:opacity-60">{status === "connecting" ? <LoaderCircle className="size-4 animate-spin" /> : status === "ready" || status === "live" ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}{status === "connecting" ? "Connecting" : status === "ready" || status === "live" ? "Sound on" : "Enable sound"}</button>
    </div>
    {message && <p className="mt-2 text-xs font-semibold text-rose-300">{message}</p>}
  </div>;
}
