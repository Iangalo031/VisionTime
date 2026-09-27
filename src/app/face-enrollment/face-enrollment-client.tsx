"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  Camera,
  Check,
  CircleAlert,
  Download,
  Fingerprint,
  LoaderCircle,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  Trash2,
  UserRound,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";

type Scope = { companyWide: boolean; branchIds: string[] } | null;
type Employee = {
  id: string;
  branchId: string;
  branchName: string;
  employeeNumber: string;
  name: string;
  position: string;
  employmentStatus: string;
  recognitionEnabled: boolean;
  enrollmentId: string | null;
  enrollmentStatus: string | null;
  sampleCount: number | null;
  modelName: string | null;
  modelVersion: string | null;
  enrolledAt: string | null;
  qualityScore: number | null;
  jobStatus: string | null;
  jobMessage: string | null;
};
type Agent = {
  id: string;
  branchId: string;
  name: string;
  status: string;
  softwareVersion: string | null;
};
type EnrollmentData = {
  ok: true;
  employees: Employee[];
  agents: Agent[];
  capabilities: { manage: boolean };
  manageScope: Scope;
  localServiceUrl: string;
  generatedAt: string;
};

function canUse(scope: Scope, branchId: string) {
  return Boolean(
    scope && (scope.companyWide || scope.branchIds.includes(branchId)),
  );
}

function EnrollmentModal({
  employee,
  agents,
  saving,
  onClose,
  onComplete,
}: {
  employee: Employee;
  agents: Agent[];
  saving: boolean;
  onClose: () => void;
  onComplete: (
    employeeId: string,
    edgeAgentId: string,
    samples: string[],
  ) => Promise<void>;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [samples, setSamples] = useState<string[]>([]);
  const [agentId, setAgentId] = useState(
    agents.find((agent) => agent.status === "ONLINE")?.id ?? "",
  );
  const [consent, setConsent] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [formError, setFormError] = useState("");

  useEffect(() => {
    let active = true;
    void navigator.mediaDevices
      .getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: "user",
        },
        audio: false,
      })
      .then((stream) => {
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      })
      .catch(() =>
        setCameraError(
          "Allow camera access in the browser, then reopen enrollment.",
        ),
      );
    return () => {
      active = false;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, []);

  function capture() {
    const video = videoRef.current;
    if (!video || video.videoWidth < 1 || samples.length >= 5) return;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 960 / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas
      .getContext("2d")
      ?.drawImage(video, 0, 0, canvas.width, canvas.height);
    setSamples((current) => [...current, canvas.toDataURL("image/jpeg", 0.88)]);
  }

  async function submit() {
    setFormError("");
    if (samples.length < 5 || !agentId || !consent) {
      setFormError(
        "Capture five samples, select the online worker, and confirm the biometric notice.",
      );
      return;
    }
    try {
      await onComplete(employee.id, agentId, samples);
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "Enrollment failed.",
      );
    }
  }

  return (
    <motion.div
      className="fixed inset-0 z-[90] grid place-items-center bg-slate-950/70 p-3 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <motion.div
        initial={{ y: 18, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        className="max-h-[95vh] w-full max-w-4xl overflow-y-auto rounded-[1.75rem] bg-white shadow-2xl dark:bg-slate-950"
      >
        <div className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4 dark:border-white/10 dark:bg-slate-950">
          <div>
            <p className="font-black">Register face</p>
            <p className="text-xs text-slate-500">
              {employee.employeeNumber} · {employee.name}
            </p>
          </div>
          <button
            disabled={saving}
            onClick={onClose}
            className="grid size-10 place-items-center rounded-xl hover:bg-slate-100 dark:hover:bg-white/5"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="grid gap-6 p-5 md:grid-cols-[1.35fr_1fr]">
          <div>
            <div className="relative aspect-video overflow-hidden rounded-2xl bg-slate-950">
              {cameraError ? (
                <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-rose-300">
                  {cameraError}
                </div>
              ) : (
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  className="size-full scale-x-[-1] object-cover"
                />
              )}
              <div className="absolute bottom-3 left-3 rounded-full bg-slate-950/70 px-3 py-1.5 text-[10px] font-bold text-white">
                Samples {samples.length}/5
              </div>
            </div>
            <button
              type="button"
              disabled={Boolean(cameraError) || samples.length >= 5 || saving}
              onClick={capture}
              className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-bold text-white disabled:opacity-40"
            >
              <Camera className="size-4" />
              Capture sample
            </button>
            <p className="mt-2 text-center text-xs text-slate-500">
              Look straight, then slightly left and right. Use even lighting and
              only one face in view.
            </p>
            <div className="mt-3 grid grid-cols-5 gap-2">
              {samples.map((sample, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() =>
                    !saving &&
                    setSamples((current) =>
                      current.filter((_, item) => item !== index),
                    )
                  }
                  className="aspect-square overflow-hidden rounded-xl border-2 border-emerald-400"
                >
                  <img
                    src={sample}
                    alt={`Face sample ${index + 1}`}
                    className="size-full object-cover"
                  />
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-4">
            <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-900">
              <div className="flex gap-3">
                <ShieldCheck className="mt-0.5 size-5 shrink-0" />
                <div>
                  <p className="font-bold">Private local processing</p>
                  <p className="mt-1 text-xs leading-5 text-blue-700">
                    Raw samples go directly to this computer&apos;s recognition
                    service. Only the generated embedding and quality score are
                    stored securely.
                  </p>
                </div>
              </div>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold">
                Online recognition worker
              </span>
              <select
                value={agentId}
                onChange={(event) => setAgentId(event.target.value)}
                className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm dark:border-white/10 dark:bg-white/5"
              >
                <option value="">Select worker</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name} · {agent.status}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-start gap-3 rounded-2xl border border-slate-200 p-4 dark:border-white/10">
              <input
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
                className="mt-0.5 size-4 accent-blue-600"
              />
              <span className="text-xs leading-5 text-slate-600 dark:text-slate-300">
                I confirm that the employee received the biometric privacy
                notice and acknowledged this enrollment.
              </span>
            </label>
            <div className="rounded-2xl bg-slate-50 p-4 text-xs leading-5 text-slate-600 dark:bg-white/5 dark:text-slate-300">
              <p className="font-bold text-slate-900 dark:text-white">
                Quality requirements
              </p>
              <p className="mt-1">
                Five samples are checked for one visible face, minimum face
                size, focus, and detection quality. Failed samples are not
                stored.
              </p>
            </div>
            {formError && (
              <div className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                <CircleAlert className="size-4 shrink-0" />
                {formError}
              </div>
            )}
            <button
              type="button"
              onClick={() => void submit()}
              disabled={saving || samples.length < 5 || !agentId || !consent}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-slate-950 text-sm font-bold text-white disabled:opacity-40 dark:bg-white dark:text-slate-950"
            >
              {saving ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <ScanFace className="size-4" />
              )}
              Process and enroll
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

export default function FaceEnrollmentClient({
  organization,
}: {
  organization: { name: string };
}) {
  const [data, setData] = useState<EnrollmentData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [serviceOnline, setServiceOnline] = useState(false);
  const [serviceChecked, setServiceChecked] = useState(false);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const response = await fetch("/api/face-enrollment", {
        cache: force ? "no-store" : "default",
      });
      const result = (await response.json()) as
        EnrollmentData | { message?: string };
      if (!response.ok || !("ok" in result) || !result.ok)
        throw new Error(
          "message" in result ? result.message : "Unable to load enrollment.",
        );
      setData(result);
      setError("");
      setServiceChecked(false);
      void fetch(`${result.localServiceUrl}/health`, { cache: "no-store" })
        .then((health) => setServiceOnline(health.ok))
        .catch(() => setServiceOnline(false))
        .finally(() => setServiceChecked(true));
    } catch (caught) {
      setServiceOnline(false);
      setServiceChecked(true);
      setError(
        caught instanceof Error ? caught.message : "Unable to load enrollment.",
      );
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    // The browser's short private cache makes visibility refreshes cheap without
    // placing employee enrollment data in a shared CDN cache.
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void load();
    };

    refreshWhenVisible();
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [load]);

  const enrolled = useMemo(
    () =>
      data?.employees.filter((item) => item.enrollmentStatus === "ACTIVE")
        .length ?? 0,
    [data],
  );
  async function complete(
    employeeId: string,
    edgeAgentId: string,
    samples: string[],
  ) {
    setSaving(true);
    try {
      const jobResponse = await fetch("/api/face-enrollment/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeId,
          edgeAgentId,
          consentAcknowledged: true,
        }),
      });
      const job = (await jobResponse.json()) as {
        enrollmentToken?: string;
        localEnrollmentUrl?: string;
        message?: string;
      };
      if (!jobResponse.ok || !job.enrollmentToken || !job.localEnrollmentUrl)
        throw new Error(job.message ?? "Unable to start enrollment.");
      const localResponse = await fetch(job.localEnrollmentUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enrollmentToken: job.enrollmentToken, samples }),
      });
      const localResult = (await localResponse.json().catch(() => ({}))) as {
        message?: string;
        detail?: string;
      };
      if (!localResponse.ok)
        throw new Error(
          localResult.message ??
            localResult.detail ??
            "Local recognition service rejected the samples.",
        );
      setEmployee(null);
      await load(true);
    } catch (caught) {
      if (caught instanceof TypeError)
        throw new Error(
          "Local recognition service is not running. Start Phase 6 recognition first.",
        );
      throw caught;
    } finally {
      setSaving(false);
    }
  }
  async function remove(item: Employee) {
    if (
      !window.confirm(
        `Delete all biometric data for ${item.name}? This cannot be undone.`,
      )
    )
      return;
    setSaving(true);
    try {
      const response = await fetch(`/api/face-enrollment/${item.id}`, {
        method: "DELETE",
      });
      const result = (await response.json()) as { message?: string };
      if (!response.ok)
        throw new Error(result.message ?? "Unable to delete biometric data.");
      await load(true);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Unable to delete biometric data.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f6f8fc] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
      <header className="border-b border-slate-200 bg-white/80 backdrop-blur dark:border-white/10 dark:bg-slate-950/80">
        <div className="mx-auto flex h-20 max-w-[1500px] items-center gap-3 px-4 sm:px-6">
          <Link
            href="/dashboard"
            className="grid size-10 place-items-center rounded-xl border border-slate-200 dark:border-white/10"
          >
            <ArrowLeft className="size-5" />
          </Link>
          <div className="grid size-11 place-items-center rounded-2xl bg-violet-600 text-white">
            <Fingerprint className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-black">Face Enrollment</p>
            <p className="truncate text-xs text-slate-500">
              {organization.name}
            </p>
          </div>
          <button
            onClick={() => void load(true)}
            className="grid size-10 place-items-center rounded-xl border border-slate-200 dark:border-white/10"
          >
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>
      <div className="mx-auto max-w-[1500px] px-4 py-7 sm:px-6">
        <section className="overflow-hidden rounded-[2rem] bg-slate-950 p-6 text-white sm:p-8">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-violet-300">
                Phase 6 · Local biometric processing
              </p>
              <h1 className="mt-3 text-3xl font-semibold tracking-tight">
                Enroll locally. Recognize securely.
              </h1>
              <p className="mt-2 max-w-2xl text-sm text-slate-300">
                Webcam samples are processed on this computer. The browser never
                receives or stores the face embedding.
              </p>
            </div>
            <div className="flex gap-3">
              <div className="rounded-2xl bg-white/10 px-4 py-3">
                <p className="text-[10px] uppercase text-slate-400">Enrolled</p>
                <p className="text-2xl font-bold">
                  {enrolled}/{data?.employees.length ?? 0}
                </p>
              </div>
              <div className="rounded-2xl bg-white/10 px-4 py-3">
                <p className="text-[10px] uppercase text-slate-400">
                  Recognition service
                </p>
                <p
                  className={`mt-1 flex items-center gap-2 text-sm font-bold ${serviceOnline ? "text-emerald-300" : "text-amber-300"}`}
                >
                  {serviceOnline ? (
                    <Wifi className="size-4" />
                  ) : (
                    <WifiOff className="size-4" />
                  )}
                  {serviceOnline ? "ONLINE" : "OFFLINE"}
                </p>
              </div>
            </div>
          </div>
        </section>
        {serviceChecked && !serviceOnline && !loading && (
          <section className="mt-4 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-300/25 dark:bg-amber-300/10 dark:text-amber-100">
            <div className="flex gap-3">
              <WifiOff className="mt-0.5 size-5 shrink-0" />
              <div>
                <p className="text-sm font-black">Recognition service is offline</p>
                <p className="mt-1 text-xs leading-5 opacity-80">Install VisionTime Agent for Windows on this enrollment computer, then sign in and select the branch before registering a face.</p>
              </div>
            </div>
            <Link href="/agent-downloads" className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-black text-white hover:bg-violet-500"><Download className="size-4" />Install Windows Agent</Link>
          </section>
        )}
        {error && (
          <div className="mt-4 flex gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            <CircleAlert className="size-5 shrink-0" />
            {error}
          </div>
        )}
        <section className="mt-6 rounded-3xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-white/10 dark:bg-slate-900/70">
          <div className="grid gap-3">
            {data?.employees.map((item) => {
              const active = item.enrollmentStatus === "ACTIVE";
              const agents = data.agents.filter(
                (agent) =>
                  agent.branchId === item.branchId && agent.status === "ONLINE",
              );
              return (
                <article
                  key={item.id}
                  className="flex flex-col gap-4 rounded-2xl border border-slate-200 p-4 sm:flex-row sm:items-center dark:border-white/10"
                >
                  <div
                    className={`grid size-12 shrink-0 place-items-center rounded-2xl ${active ? "bg-emerald-50 text-emerald-600" : "bg-slate-100 text-slate-500"}`}
                  >
                    {active ? (
                      <Check className="size-5" />
                    ) : (
                      <UserRound className="size-5" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold">{item.name}</p>
                      <span
                        className={`rounded-full px-2.5 py-1 text-[9px] font-bold ${active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}
                      >
                        {active ? "ENROLLED" : "NOT ENROLLED"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {item.employeeNumber} · {item.position} ·{" "}
                      {item.branchName}
                    </p>
                    {active && (
                      <p className="mt-1 text-[10px] text-slate-400">
                        {item.modelName} {item.modelVersion} ·{" "}
                        {item.sampleCount} samples · quality{" "}
                        {Math.round(Number(item.qualityScore ?? 0) * 100)}%
                      </p>
                    )}
                    {item.jobStatus === "FAILED" && (
                      <p className="mt-1 text-[10px] text-rose-500">
                        {item.jobMessage}
                      </p>
                    )}
                  </div>
                  {data.capabilities.manage &&
                    canUse(data.manageScope, item.branchId) && (
                      <div className="flex gap-2">
                        <button
                          disabled={saving || !serviceOnline || !agents.length}
                          onClick={() => setEmployee(item)}
                          className="inline-flex h-10 items-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white disabled:opacity-40"
                        >
                          <ScanFace className="size-4" />
                          {active ? "Re-enroll" : "Register face"}
                        </button>
                        {active && (
                          <button
                            disabled={saving}
                            onClick={() => void remove(item)}
                            className="grid size-10 place-items-center rounded-xl border border-rose-200 text-rose-600"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        )}
                      </div>
                    )}
                </article>
              );
            })}
          </div>
          {!loading && !data?.employees.length && (
            <div className="grid min-h-48 place-items-center text-center text-sm text-slate-500">
              Create an employee before face enrollment.
            </div>
          )}
        </section>
      </div>
      <AnimatePresence>
        {employee && data && (
          <EnrollmentModal
            employee={employee}
            agents={data.agents.filter(
              (agent) =>
                agent.branchId === employee.branchId &&
                agent.status === "ONLINE",
            )}
            saving={saving}
            onClose={() => !saving && setEmployee(null)}
            onComplete={complete}
          />
        )}
      </AnimatePresence>
    </main>
  );
}
