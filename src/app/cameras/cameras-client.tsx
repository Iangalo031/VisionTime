"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import Hls from "hls.js";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Building2,
  Camera,
  Check,
  CircleAlert,
  Clipboard,
  Cpu,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  MapPin,
  Plus,
  Radio,
  RefreshCw,
  Router,
  ScanFace,
  Server,
  ShieldCheck,
  Trash2,
  Video,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";

type Scope = { companyWide: boolean; branchIds: string[] } | null;
type Branch = { id: string; name: string; code: string };
type Agent = {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  softwareVersion: string | null;
  status: "ONLINE" | "OFFLINE" | "ERROR" | "DISABLED";
  lastHeartbeatAt: string | null;
  lastError: string | null;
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
  protocol: "RTSP" | "ONVIF";
  hostname: string;
  port: number;
  streamPath: string;
  previewUrl: string | null;
  recognitionEnabled: boolean;
  attendanceEnabled: boolean;
  status: "ONLINE" | "OFFLINE" | "CONNECTING" | "ERROR" | "DISABLED";
  lastConnectedAt: string | null;
  lastRecognitionAt: string | null;
  lastHealthDetail: string | null;
  credentialsConfigured: boolean;
};
type ResponseData = {
  ok: true;
  generatedAt: string;
  cameras: CameraItem[];
  agents: Agent[];
  branches: Branch[];
  capabilities: { manage: boolean };
  scopes: { view: Scope; manage: Scope };
};
type CameraForm = {
  branchId: string;
  edgeAgentId: string;
  name: string;
  location: string;
  deviceModel: string;
  protocol: "RTSP" | "ONVIF";
  hostname: string;
  port: string;
  streamPath: string;
  previewUrl: string;
  username: string;
  password: string;
  recognitionEnabled: boolean;
  attendanceEnabled: boolean;
};

const statusStyles = {
  ONLINE:
    "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300",
  OFFLINE: "bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300",
  CONNECTING: "bg-blue-50 text-blue-700 dark:bg-blue-400/10 dark:text-blue-300",
  ERROR: "bg-rose-50 text-rose-700 dark:bg-rose-400/10 dark:text-rose-300",
  DISABLED: "bg-slate-100 text-slate-500 dark:bg-white/5 dark:text-slate-400",
};
function canUse(scope: Scope, branchId: string) {
  return Boolean(
    scope && (scope.companyWide || scope.branchIds.includes(branchId)),
  );
}
function initialCamera(branchId = ""): CameraForm {
  return {
    branchId,
    edgeAgentId: "",
    name: "",
    location: "",
    deviceModel: "DS-2CD2121G1-IDW",
    protocol: "RTSP",
    hostname: "",
    port: "554",
    streamPath: "/Streaming/Channels/102",
    previewUrl: "http://127.0.0.1:8888/hikvision/index.m3u8",
    username: "",
    password: "",
    recognitionEnabled: true,
    attendanceEnabled: true,
  };
}

function HlsPreview({ url, name }: { url: string; name: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [previewState, setPreviewState] = useState<
    "loading" | "ready" | "reconnecting" | "failed"
  >("loading");
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let hls: Hls | undefined;
    let reconnectAttempts = 0;

    setPreviewState("loading");
    video.muted = true;

    const markReady = () => {
      if (cancelled) return;
      reconnectAttempts = 0;
      setPreviewState("ready");
      void video.play().catch(() => undefined);
    };
    const markWaiting = () => {
      if (!cancelled && video.currentTime > 0) setPreviewState("reconnecting");
    };
    video.addEventListener("canplay", markReady);
    video.addEventListener("playing", markReady);
    video.addEventListener("waiting", markWaiting);

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = url;
      video.load();
      return () => {
        cancelled = true;
        video.removeEventListener("canplay", markReady);
        video.removeEventListener("playing", markReady);
        video.removeEventListener("waiting", markWaiting);
        video.removeAttribute("src");
        video.load();
      };
    }
    if (!Hls.isSupported()) {
      setPreviewState("failed");
      return () => {
        cancelled = true;
        video.removeEventListener("canplay", markReady);
        video.removeEventListener("playing", markReady);
        video.removeEventListener("waiting", markWaiting);
      };
    }

    const connect = () => {
      if (cancelled) return;
      hls?.destroy();
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        manifestLoadingMaxRetry: 8,
        manifestLoadingRetryDelay: 1_000,
        manifestLoadingMaxRetryTimeout: 4_000,
        levelLoadingMaxRetry: 8,
        fragLoadingMaxRetry: 8,
      });
      hls.attachMedia(video);
      hls.on(Hls.Events.MEDIA_ATTACHED, () => hls?.loadSource(url));
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || cancelled) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          setPreviewState("reconnecting");
          hls?.recoverMediaError();
          return;
        }
        reconnectAttempts += 1;
        if (reconnectAttempts > 6) {
          setPreviewState("failed");
          return;
        }
        setPreviewState("reconnecting");
        reconnectTimer = setTimeout(
          connect,
          Math.min(1_500 * reconnectAttempts, 5_000),
        );
      });
    };

    connect();
    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      hls?.destroy();
      video.removeEventListener("canplay", markReady);
      video.removeEventListener("playing", markReady);
      video.removeEventListener("waiting", markWaiting);
    };
  }, [url, reloadKey]);

  const message =
    previewState === "reconnecting"
      ? "MediaMTX is preparing the live stream…"
      : "Preparing live preview…";
  return (
    <div className="relative aspect-video overflow-hidden rounded-2xl bg-slate-950">
      {previewState !== "ready" && (
        <div className="absolute inset-0 z-10 grid place-items-center bg-slate-950/90 p-5 text-center text-xs text-slate-300">
          <div>
            {previewState === "failed" ? (
              <>
                <CircleAlert className="mx-auto size-6 text-amber-400" />
                <p className="mt-2">Preview is taking longer than expected.</p>
                <button
                  type="button"
                  onClick={() => setReloadKey((value) => value + 1)}
                  className="mt-3 rounded-lg bg-white px-3 py-2 font-bold text-slate-950"
                >
                  Retry preview
                </button>
              </>
            ) : (
              <>
                <LoaderCircle className="mx-auto size-6 animate-spin text-blue-400" />
                <p className="mt-2">{message}</p>
                <p className="mt-1 text-[10px] text-slate-500">
                  First load can take 10–15 seconds.
                </p>
              </>
            )}
          </div>
        </div>
      )}
      <video
        ref={ref}
        controls={previewState === "ready"}
        autoPlay
        muted
        playsInline
        preload="auto"
        aria-label={`${name} live preview`}
        className="size-full object-contain"
      />
    </div>
  );
}

function Modal({
  title,
  saving,
  onClose,
  children,
}: {
  title: string;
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
      onMouseDown={(e) => e.target === e.currentTarget && !saving && onClose()}
    >
      <motion.div
        initial={{ y: 16, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 10, opacity: 0 }}
        className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-[1.75rem] border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-950"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4 dark:border-white/10 dark:bg-slate-950">
          <p className="text-lg font-bold">{title}</p>
          <button
            disabled={saving}
            onClick={onClose}
            className="grid size-10 place-items-center rounded-xl hover:bg-slate-100 dark:hover:bg-white/5"
          >
            <X className="size-5" />
          </button>
        </div>
        {children}
      </motion.div>
    </motion.div>
  );
}

function CameraModal({
  camera,
  branches,
  agents,
  scope,
  saving,
  onClose,
  onSave,
}: {
  camera: CameraItem | null;
  branches: Branch[];
  agents: Agent[];
  scope: Scope;
  saving: boolean;
  onClose: () => void;
  onSave: (form: CameraForm) => Promise<void>;
}) {
  const allowed = branches.filter((b) => canUse(scope, b.id));
  const [form, setForm] = useState<CameraForm>(() =>
    camera
      ? {
          branchId: camera.branchId,
          edgeAgentId: camera.edgeAgentId ?? "",
          name: camera.name,
          location: camera.location ?? "",
          deviceModel: camera.deviceModel,
          protocol: camera.protocol,
          hostname: camera.hostname,
          port: String(camera.port),
          streamPath: camera.streamPath,
          previewUrl: camera.previewUrl ?? "",
          username: "",
          password: "",
          recognitionEnabled: camera.recognitionEnabled,
          attendanceEnabled: camera.attendanceEnabled,
        }
      : initialCamera(allowed[0]?.id),
  );
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const input =
    "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5";
  function field<K extends keyof CameraForm>(key: K, value: CameraForm[K]) {
    setForm((current) => ({
      ...current,
      [key]: value,
      ...(key === "branchId" ? { edgeAgentId: "" } : {}),
    }));
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await onSave(form);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to save camera.",
      );
    }
  }
  const branchAgents = agents.filter(
    (agent) => agent.branchId === form.branchId && agent.status !== "DISABLED",
  );
  return (
    <Modal
      title={camera ? "Edit camera" : "Add camera"}
      saving={saving}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-6 p-5 sm:p-7">
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            <span className="mb-1.5 block text-xs font-bold">Branch *</span>
            <select
              required
              value={form.branchId}
              onChange={(e) => field("branchId", e.target.value)}
              className={input}
            >
              {allowed.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1.5 block text-xs font-bold">Edge agent</span>
            <select
              value={form.edgeAgentId}
              onChange={(e) => field("edgeAgentId", e.target.value)}
              className={input}
            >
              <option value="">Unassigned</option>
              {branchAgents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1.5 block text-xs font-bold">
              Camera name *
            </span>
            <input
              required
              value={form.name}
              onChange={(e) => field("name", e.target.value)}
              placeholder="Entrance Camera"
              className={input}
            />
          </label>
          <label>
            <span className="mb-1.5 block text-xs font-bold">Location</span>
            <input
              value={form.location}
              onChange={(e) => field("location", e.target.value)}
              placeholder="Main entrance"
              className={input}
            />
          </label>
          <label>
            <span className="mb-1.5 block text-xs font-bold">Model *</span>
            <input
              required
              value={form.deviceModel}
              onChange={(e) => field("deviceModel", e.target.value)}
              className={input}
            />
          </label>
          <label>
            <span className="mb-1.5 block text-xs font-bold">Protocol</span>
            <select
              value={form.protocol}
              onChange={(e) =>
                field("protocol", e.target.value as CameraForm["protocol"])
              }
              className={input}
            >
              <option value="RTSP">RTSP</option>
              <option value="ONVIF">ONVIF</option>
            </select>
          </label>
          <label>
            <span className="mb-1.5 block text-xs font-bold">
              Local IP / hostname *
            </span>
            <input
              required
              value={form.hostname}
              onChange={(e) => field("hostname", e.target.value)}
              placeholder="192.168.1.64"
              className={input}
            />
          </label>
          <label>
            <span className="mb-1.5 block text-xs font-bold">RTSP port *</span>
            <input
              required
              type="number"
              min="1"
              max="65535"
              value={form.port}
              onChange={(e) => field("port", e.target.value)}
              className={input}
            />
          </label>
        </div>
        <label className="block">
          <span className="mb-1.5 block text-xs font-bold">Stream path *</span>
          <input
            required
            value={form.streamPath}
            onChange={(e) => field("streamPath", e.target.value)}
            className={`${input} font-mono`}
          />
          <span className="mt-1 block text-[10px] text-slate-400">
            Hikvision sub-stream default: /Streaming/Channels/102
          </span>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-bold">
            MediaMTX HLS preview URL
          </span>
          <input
            value={form.previewUrl}
            onChange={(e) => field("previewUrl", e.target.value)}
            className={`${input} font-mono`}
          />
          <span className="mt-1 block text-[10px] text-slate-400">
            Never include camera credentials in this URL.
          </span>
        </label>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-white/[0.03]">
          <p className="text-xs font-black uppercase tracking-[0.14em] text-blue-600">
            Encrypted credentials
          </p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <label>
              <span className="mb-1.5 block text-xs font-bold">
                Username {camera ? "(leave blank to keep)" : "*"}
              </span>
              <input
                required={!camera}
                autoComplete="off"
                value={form.username}
                onChange={(e) => field("username", e.target.value)}
                className={input}
              />
            </label>
            <label className="relative">
              <span className="mb-1.5 block text-xs font-bold">
                Password {camera ? "(leave blank to keep)" : "*"}
              </span>
              <input
                required={!camera}
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                value={form.password}
                onChange={(e) => field("password", e.target.value)}
                className={`${input} pr-11`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute bottom-1.5 right-1.5 grid size-8 place-items-center text-slate-400"
              >
                {showPassword ? (
                  <EyeOff className="size-4" />
                ) : (
                  <Eye className="size-4" />
                )}
              </button>
            </label>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 dark:border-white/10">
            <input
              type="checkbox"
              checked={form.recognitionEnabled}
              onChange={(e) => field("recognitionEnabled", e.target.checked)}
              className="size-4 accent-blue-600"
            />
            <span className="text-sm font-semibold">Recognition enabled</span>
          </label>
          <label className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 dark:border-white/10">
            <input
              type="checkbox"
              checked={form.attendanceEnabled}
              onChange={(e) => field("attendanceEnabled", e.target.checked)}
              className="size-4 accent-blue-600"
            />
            <span className="text-sm font-semibold">Attendance enabled</span>
          </label>
        </div>
        {error && (
          <div className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            {error}
          </div>
        )}
        <div className="flex justify-end gap-3">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold dark:border-white/10"
          >
            Cancel
          </button>
          <button
            disabled={saving}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white disabled:opacity-60"
          >
            {saving && <LoaderCircle className="size-4 animate-spin" />}
            {camera ? "Save changes" : "Add camera"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default function CamerasClient({
  organization,
}: {
  organization: { name: string };
}) {
  const [data, setData] = useState<ResponseData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [cameraModal, setCameraModal] = useState(false);
  const [editing, setEditing] = useState<CameraItem | null>(null);
  const [deleteCamera, setDeleteCamera] = useState<CameraItem | null>(null);
  const [agentModal, setAgentModal] = useState(false);
  const [agentName, setAgentName] = useState("VisionTime Local Worker");
  const [agentBranch, setAgentBranch] = useState("");
  const [agentToken, setAgentToken] = useState("");
  const load = useCallback(async (force = false) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/cameras", {
        cache: force ? "no-store" : "default",
      });
      const result = (await response.json()) as
        ResponseData | { message?: string };
      if (!response.ok || !("ok" in result) || !result.ok)
        throw new Error(
          "message" in result ? result.message : "Unable to load cameras.",
        );
      setData(result);
      setAgentBranch((current) => current || result.branches[0]?.id || "");
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to load cameras.",
      );
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const onVisibilityChange = () => refreshWhenVisible();

    refreshWhenVisible();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [load]);
  const online = data?.cameras.filter((c) => c.status === "ONLINE").length ?? 0;
  const onlineAgents =
    data?.agents.filter((a) => a.status === "ONLINE").length ?? 0;
  async function saveCamera(form: CameraForm) {
    setSaving(true);
    try {
      const response = await fetch(
        editing ? `/api/cameras/${editing.id}` : "/api/cameras",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...form, port: Number(form.port) }),
        },
      );
      const result = (await response.json()) as { message?: string };
      if (!response.ok)
        throw new Error(result.message ?? "Unable to save camera.");
      setCameraModal(false);
      setEditing(null);
      await load(true);
    } finally {
      setSaving(false);
    }
  }
  async function removeCamera() {
    if (!deleteCamera) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/cameras/${deleteCamera.id}`, {
        method: "DELETE",
      });
      const result = (await response.json()) as { message?: string };
      if (!response.ok)
        throw new Error(result.message ?? "Unable to disable camera.");
      setDeleteCamera(null);
      await load(true);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to disable camera.",
      );
    } finally {
      setSaving(false);
    }
  }
  async function createAgent(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/edge-agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: agentName, branchId: agentBranch }),
      });
      const result = (await response.json()) as {
        token?: string;
        message?: string;
      };
      if (!response.ok || !result.token)
        throw new Error(result.message ?? "Unable to create agent.");
      setAgentToken(result.token);
      await load(true);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Unable to create agent.",
      );
    } finally {
      setSaving(false);
    }
  }
  function openCreate() {
    setEditing(null);
    setCameraModal(true);
  }
  function openEdit(camera: CameraItem) {
    setEditing(camera);
    setCameraModal(true);
  }
  return (
    <main className="min-h-screen bg-[#f6f8fc] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-[#f6f8fc]/90 backdrop-blur-xl dark:border-white/10 dark:bg-[#070b14]/85">
        <div className="mx-auto flex h-20 max-w-[1500px] items-center gap-3 px-4 sm:px-6 lg:px-8">
          <Link
            href="/dashboard"
            className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5"
          >
            <ArrowLeft className="size-5" />
          </Link>
          <div className="grid size-11 place-items-center rounded-2xl bg-blue-600 text-white">
            <Video className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-black">Cameras & Edge</p>
            <p className="truncate text-xs text-slate-500">
              {organization.name}
            </p>
          </div>
          {data?.capabilities.manage && (
            <div className="flex gap-2">
              <button
                onClick={() => {
                  setAgentToken("");
                  setAgentModal(true);
                }}
                className="hidden h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-bold sm:inline-flex dark:border-white/10 dark:bg-white/5"
              >
                <Server className="size-4" />
                Add agent
              </button>
              <button
                onClick={openCreate}
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white"
              >
                <Plus className="size-4" />
                <span className="hidden sm:inline">Add camera</span>
              </button>
            </div>
          )}
        </div>
      </header>
      <div className="mx-auto max-w-[1500px] px-4 py-7 sm:px-6 lg:px-8 lg:py-9">
        <section className="relative overflow-hidden rounded-[2rem] bg-slate-950 p-6 text-white sm:p-8">
          <div className="absolute -right-24 -top-28 size-80 rounded-full bg-blue-600/30 blur-3xl" />
          <div className="relative flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-300">
                Phase 5 · Local-first camera layer
              </p>
              <h1 className="mt-3 text-3xl font-semibold tracking-[-0.045em] sm:text-4xl">
                Private RTSP. Secure edge processing.
              </h1>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">
                Camera credentials stay encrypted. The local worker reaches
                private LAN cameras and reports health to VisionTime.
              </p>
            </div>
            <div className="flex gap-3">
              <div className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3">
                <p className="text-[10px] uppercase text-slate-400">Cameras</p>
                <p className="mt-1 text-2xl font-semibold">
                  {online}/{data?.cameras.length ?? 0}
                </p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3">
                <p className="text-[10px] uppercase text-slate-400">Agents</p>
                <p className="mt-1 text-2xl font-semibold">
                  {onlineAgents}/{data?.agents.length ?? 0}
                </p>
              </div>
            </div>
          </div>
        </section>
        {error && (
          <div className="mt-4 flex gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            <CircleAlert className="size-4" />
            {error}
          </div>
        )}
        <section className="mt-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Registered cameras</h2>
              <p className="mt-1 text-xs text-slate-500">
                Private cached health is refreshed when you open this page or
                press refresh
              </p>
            </div>
            <button
              onClick={() => void load(true)}
              title="Refresh live camera health"
              className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white dark:border-white/10 dark:bg-white/5"
            >
              <RefreshCw
                className={`size-4 ${loading ? "animate-spin" : ""}`}
              />
            </button>
          </div>
          {loading && !data ? (
            <div className="mt-5 grid min-h-64 place-items-center">
              <LoaderCircle className="size-7 animate-spin text-blue-600" />
            </div>
          ) : !data?.cameras.length ? (
            <div className="mt-5 grid min-h-64 place-items-center rounded-3xl border border-slate-200 bg-white p-8 text-center dark:border-white/10 dark:bg-slate-900/70">
              <div>
                <Camera className="mx-auto size-8 text-blue-600" />
                <p className="mt-3 font-bold">No cameras registered</p>
                <p className="mt-1 text-sm text-slate-500">
                  Create an edge agent, then add the Hikvision camera.
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              {data.cameras.map((camera) => (
                <article
                  key={camera.id}
                  className="rounded-3xl border border-slate-200 bg-white p-4 dark:border-white/10 dark:bg-slate-900/70"
                >
                  {camera.previewUrl ? (
                    <HlsPreview url={camera.previewUrl} name={camera.name} />
                  ) : (
                    <div className="grid aspect-video place-items-center rounded-2xl bg-slate-950 text-center text-xs text-slate-400">
                      <div>
                        <Video className="mx-auto size-7" />
                        <p className="mt-2">No HLS preview URL</p>
                      </div>
                    </div>
                  )}
                  <div className="mt-4 flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-bold">{camera.name}</p>
                        <span
                          className={`rounded-full px-2.5 py-1 text-[9px] font-bold ${statusStyles[camera.status]}`}
                        >
                          {camera.status}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        {camera.deviceModel} · {camera.branchName}
                      </p>
                      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                        <p className="font-mono text-slate-500">
                          {camera.hostname}:{camera.port}
                        </p>
                        <p className="truncate text-slate-500">
                          {camera.edgeAgentName ?? "Unassigned agent"}
                        </p>
                      </div>
                      {camera.lastHealthDetail && (
                        <p className="mt-2 text-[10px] text-slate-400">
                          {camera.lastHealthDetail}
                        </p>
                      )}
                    </div>
                    {canUse(data.scopes.manage, camera.branchId) && (
                      <div className="flex gap-2">
                        <button
                          onClick={() => openEdit(camera)}
                          className="grid size-9 place-items-center rounded-xl border border-slate-200 dark:border-white/10"
                        >
                          <Edit3 className="size-4" />
                        </button>
                        <button
                          onClick={() => setDeleteCamera(camera)}
                          className="grid size-9 place-items-center rounded-xl border border-slate-200 text-rose-500 dark:border-white/10"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
        <section className="mt-8 rounded-3xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-slate-900/70">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-bold">Edge agents</h2>
              <p className="mt-1 text-xs text-slate-500">
                Local workers connected to private branch networks
              </p>
            </div>
            {data?.capabilities.manage && (
              <button
                onClick={() => {
                  setAgentToken("");
                  setAgentModal(true);
                }}
                className="grid size-10 place-items-center rounded-xl border border-slate-200 sm:hidden dark:border-white/10"
              >
                <Plus className="size-4" />
              </button>
            )}
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {data?.agents.map((agent) => (
              <div
                key={agent.id}
                className="rounded-2xl border border-slate-200 p-4 dark:border-white/10"
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`grid size-10 place-items-center rounded-xl ${agent.status === "ONLINE" ? "bg-emerald-50 text-emerald-600" : "bg-slate-100 text-slate-500"}`}
                  >
                    {agent.status === "ONLINE" ? (
                      <Wifi className="size-4" />
                    ) : (
                      <WifiOff className="size-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold">{agent.name}</p>
                    <p className="text-xs text-slate-500">
                      {agent.branchName} ·{" "}
                      {agent.softwareVersion ?? "Not connected"}
                    </p>
                  </div>
                </div>
                {agent.lastError && (
                  <p className="mt-3 text-xs text-rose-500">
                    {agent.lastError}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
      <AnimatePresence>
        {cameraModal && data && (
          <CameraModal
            key={editing?.id ?? "new"}
            camera={editing}
            branches={data.branches}
            agents={data.agents}
            scope={data.scopes.manage}
            saving={saving}
            onClose={() => !saving && setCameraModal(false)}
            onSave={saveCamera}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {agentModal && data && (
          <Modal
            title="Create local edge agent"
            saving={saving}
            onClose={() => !saving && setAgentModal(false)}
          >
            {agentToken ? (
              <div className="space-y-4 p-6">
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                  <p className="font-bold">Copy this token now</p>
                  <p className="mt-1 text-xs">
                    It will not be shown again. Do not post it or include it in
                    screenshots.
                  </p>
                </div>
                <div className="flex gap-2">
                  <input
                    readOnly
                    value={agentToken}
                    className="h-11 min-w-0 flex-1 rounded-xl border border-slate-200 px-3 font-mono text-xs dark:border-white/10 dark:bg-white/5"
                  />
                  <button
                    onClick={() =>
                      void navigator.clipboard.writeText(agentToken)
                    }
                    className="grid size-11 place-items-center rounded-xl bg-blue-600 text-white"
                  >
                    <Clipboard className="size-4" />
                  </button>
                </div>
                <button
              onClick={() => setAgentModal(false)}
                  className="h-11 w-full rounded-xl bg-slate-950 text-sm font-bold text-white dark:bg-white dark:text-slate-950"
                >
                  Done
                </button>
              </div>
            ) : (
              <form onSubmit={createAgent} className="space-y-4 p-6">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold">
                    Agent name
                  </span>
                  <input
                    required
                    value={agentName}
                    onChange={(e) => setAgentName(e.target.value)}
                    className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm dark:border-white/10 dark:bg-white/5"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-bold">Branch</span>
                  <select
                    required
                    value={agentBranch}
                    onChange={(e) => setAgentBranch(e.target.value)}
                    className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm dark:border-white/10 dark:bg-white/5"
                  >
                    {data.branches
                      .filter((b) => canUse(data.scopes.manage, b.id))
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  disabled={saving}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-bold text-white"
                >
                  {saving && <LoaderCircle className="size-4 animate-spin" />}
                  Create agent
                </button>
              </form>
            )}
          </Modal>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {deleteCamera && (
          <Modal
            title="Disable camera?"
            saving={saving}
            onClose={() => !saving && setDeleteCamera(null)}
          >
            <div className="p-6">
              <div className="flex gap-3 rounded-2xl bg-rose-50 p-4 text-sm text-rose-700">
                <AlertTriangle className="size-5 shrink-0" />
                {deleteCamera.name} will stop recognition and attendance
                processing.
              </div>
              <div className="mt-5 flex justify-end gap-3">
                <button
                  onClick={() => setDeleteCamera(null)}
                  className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold"
                >
                  Cancel
                </button>
                <button
                  onClick={() => void removeCamera()}
                  className="h-11 rounded-xl bg-rose-600 px-4 text-sm font-bold text-white"
                >
                  Disable
                </button>
              </div>
            </div>
          </Modal>
        )}
      </AnimatePresence>
    </main>
  );
}
