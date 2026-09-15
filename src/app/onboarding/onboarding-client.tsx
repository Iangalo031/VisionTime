"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import {
  ArrowRight,
  Building2,
  Check,
  CircleAlert,
  Clock3,
  LoaderCircle,
  LogOut,
  MapPin,
  ScanFace,
  ShieldCheck,
  Store,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";

type OnboardingUser = {
  name: string;
  email: string;
};

type ApiResult = {
  ok?: boolean;
  code?: string;
  message?: string;
};

export default function OnboardingClient({ user }: { user: OnboardingUser }) {
  const router = useRouter();
  const [companyName, setCompanyName] = useState("");
  const [branchName, setBranchName] = useState("Main Branch");
  const [branchCode, setBranchCode] = useState("MAIN");
  const [address, setAddress] = useState("");
  const [loading, setLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (companyName.trim().length < 2 || branchName.trim().length < 2) {
      setError("Enter your company and main branch name.");
      return;
    }

    if (!/^[A-Z0-9][A-Z0-9_-]{1,19}$/.test(branchCode)) {
      setError("Use 2–20 letters, numbers, underscores, or hyphens for the code.");
      return;
    }

    setLoading(true);

    try {
      const response = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyName, branchName, branchCode, address }),
      });
      const result = (await response.json()) as ApiResult;

      if (!response.ok) {
        if (result.code === "ALREADY_ONBOARDED") {
          router.replace("/dashboard");
          router.refresh();
          return;
        }

        setError(result.message ?? "Unable to complete company setup.");
        return;
      }

      router.replace("/dashboard");
      router.refresh();
    } catch {
      setError("The server could not be reached. Check the local terminal.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    await authClient.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <main className="min-h-screen bg-[#f5f7fb] p-3 text-slate-900 sm:p-5 dark:bg-[#070b14] dark:text-white">
      <div className="mx-auto grid min-h-[calc(100vh-1.5rem)] max-w-[1500px] overflow-hidden rounded-[2rem] border border-slate-200/80 bg-white shadow-[0_35px_100px_-55px_rgba(15,23,42,0.55)] sm:min-h-[calc(100vh-2.5rem)] lg:grid-cols-[0.88fr_1.12fr] dark:border-white/10 dark:bg-slate-950">
        <section className="relative hidden overflow-hidden bg-slate-950 p-10 text-white lg:flex lg:flex-col lg:justify-between xl:p-14">
          <div className="absolute -left-40 -top-40 size-[34rem] rounded-full bg-blue-600/30 blur-3xl" />
          <div className="absolute -bottom-36 right-0 size-[28rem] rounded-full bg-cyan-400/15 blur-3xl" />
          <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:linear-gradient(to_bottom,black,transparent_90%)]" />

          <div className="relative">
            <div className="flex items-center gap-3">
              <div className="relative grid size-12 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-400 shadow-xl shadow-blue-500/20">
                <ScanFace className="size-7" />
                <div className="absolute inset-x-2 top-1/2 h-px bg-cyan-100/80" />
              </div>
              <div>
                <p className="text-xl font-black tracking-[-0.04em]">VisionTime</p>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">
                  Company setup
                </p>
              </div>
            </div>

            <div className="mt-20 max-w-md">
              <p className="text-sm font-semibold text-cyan-300">Phase 2 of 9</p>
              <h1 className="mt-4 text-5xl font-semibold leading-[1.04] tracking-[-0.055em]">
                Create your private workforce workspace.
              </h1>
              <p className="mt-6 text-sm leading-7 text-slate-300">
                This establishes the company boundary used to isolate employees,
                attendance, cameras, and payroll data.
              </p>
            </div>
          </div>

          <div className="relative space-y-3">
            {[
              [Building2, "Company + main branch"],
              [ShieldCheck, "Owner role + all 24 permissions"],
              [Clock3, "Asia/Manila + PHP defaults"],
            ].map(([Icon, label]) => {
              const ItemIcon = Icon as typeof Building2;
              return (
                <div
                  key={label as string}
                  className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.055] px-4 py-3 backdrop-blur"
                >
                  <div className="grid size-9 place-items-center rounded-xl bg-white/10 text-cyan-200">
                    <ItemIcon className="size-4.5" />
                  </div>
                  <p className="text-sm font-semibold">{label as string}</p>
                  <Check className="ml-auto size-4 text-emerald-400" />
                </div>
              );
            })}
          </div>
        </section>

        <section className="flex items-center justify-center p-5 sm:p-9 lg:p-12 xl:p-16">
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.42 }}
            className="w-full max-w-2xl"
          >
            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-3 lg:hidden">
                <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-400 text-white">
                  <ScanFace className="size-6" />
                </div>
                <div className="min-w-0">
                  <p className="text-lg font-black tracking-[-0.04em]">VisionTime</p>
                  <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                    {user.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut || loading}
                className="ml-auto inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5"
              >
                <LogOut className="size-4" />
                Sign out
              </button>
            </div>

            <div className="mt-10 lg:mt-0">
              <div className="grid size-12 place-items-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300">
                <Building2 className="size-6" />
              </div>
              <h2 className="mt-6 text-3xl font-semibold tracking-[-0.045em] text-slate-950 dark:text-white">
                Set up your organization
              </h2>
              <p className="mt-2 text-sm leading-6 text-slate-500 dark:text-slate-400">
                Signed in as <span className="font-semibold">{user.name}</span>.
                You will become the company Owner.
              </p>
            </div>

            <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
              <label className="block">
                <span className="mb-2 block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Company name
                </span>
                <span className="relative block">
                  <Building2 className="pointer-events-none absolute left-4 top-1/2 size-4.5 -translate-y-1/2 text-slate-400" />
                  <input
                    autoFocus
                    required
                    minLength={2}
                    maxLength={120}
                    value={companyName}
                    onChange={(event) => setCompanyName(event.target.value)}
                    placeholder="Example Company Inc."
                    className="h-13 w-full rounded-2xl border border-slate-200 bg-white pl-11 pr-4 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5 dark:focus:border-blue-400"
                  />
                </span>
              </label>

              <div className="grid gap-5 sm:grid-cols-[1fr_0.55fr]">
                <label className="block">
                  <span className="mb-2 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Main branch name
                  </span>
                  <span className="relative block">
                    <Store className="pointer-events-none absolute left-4 top-1/2 size-4.5 -translate-y-1/2 text-slate-400" />
                    <input
                      required
                      minLength={2}
                      maxLength={120}
                      value={branchName}
                      onChange={(event) => setBranchName(event.target.value)}
                      className="h-13 w-full rounded-2xl border border-slate-200 bg-white pl-11 pr-4 text-sm outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5 dark:focus:border-blue-400"
                    />
                  </span>
                </label>

                <label className="block">
                  <span className="mb-2 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Branch code
                  </span>
                  <input
                    required
                    minLength={2}
                    maxLength={20}
                    value={branchCode}
                    onChange={(event) =>
                      setBranchCode(
                        event.target.value
                          .toUpperCase()
                          .replace(/[^A-Z0-9_-]/g, "")
                          .slice(0, 20),
                      )
                    }
                    className="h-13 w-full rounded-2xl border border-slate-200 bg-white px-4 font-mono text-sm font-bold uppercase outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5 dark:focus:border-blue-400"
                  />
                </label>
              </div>

              <label className="block">
                <span className="mb-2 block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Branch address <span className="font-medium text-slate-400">(optional)</span>
                </span>
                <span className="relative block">
                  <MapPin className="pointer-events-none absolute left-4 top-4 size-4.5 text-slate-400" />
                  <textarea
                    maxLength={500}
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                    placeholder="Street, barangay, city"
                    className="min-h-24 w-full resize-y rounded-2xl border border-slate-200 bg-white py-3.5 pl-11 pr-4 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5 dark:focus:border-blue-400"
                  />
                </span>
              </label>

              {error && (
                <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200">
                  <CircleAlert className="mt-0.5 size-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || signingOut}
                className="flex h-13 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 text-sm font-bold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-700 disabled:cursor-wait disabled:opacity-60"
              >
                {loading ? (
                  <LoaderCircle className="size-5 animate-spin" />
                ) : (
                  <ArrowRight className="size-5" />
                )}
                {loading ? "Creating secure workspace…" : "Create workspace"}
              </button>

              <p className="text-center text-[11px] leading-5 text-slate-400">
                One transaction creates the company, branch, user link, Owner
                role, permissions, and audit record.
              </p>
            </form>
          </motion.div>
        </section>
      </div>
    </main>
  );
}
