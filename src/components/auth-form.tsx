"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Mail,
  ScanFace,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";

type AuthMode = "login" | "register";

export function AuthForm({ mode }: { mode: AuthMode }) {
  const router = useRouter();
  const registering = mode === "register";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedName = name.trim();

    if (registering && normalizedName.length < 2) {
      setError("Enter your complete name.");
      return;
    }

    if (password.length < 10) {
      setError("Password must contain at least 10 characters.");
      return;
    }

    if (registering && password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setLoading(true);

    try {
      const result = registering
        ? await authClient.signUp.email({
            name: normalizedName,
            email: normalizedEmail,
            password,
          })
        : await authClient.signIn.email({
            email: normalizedEmail,
            password,
            rememberMe: true,
          });

      if (result.error) {
        setError(
          result.error.message ??
            (registering
              ? "Unable to create the account. Check the details and try again."
              : "The email or password is incorrect."),
        );
        return;
      }

      const requestedNext = new URLSearchParams(window.location.search).get("next") ?? "";
      const safeNext = requestedNext.startsWith("/") && !requestedNext.startsWith("//")
        ? requestedNext
        : "/home";
      router.replace(safeNext);
      router.refresh();
    } catch {
      setError("Authentication is temporarily unavailable. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f5f7fb] p-3 text-slate-900 sm:p-5 dark:bg-[#070b14] dark:text-white">
      <div className="mx-auto grid min-h-[calc(100vh-1.5rem)] max-w-[1500px] overflow-hidden rounded-[2rem] border border-slate-200/80 bg-white shadow-[0_35px_100px_-55px_rgba(15,23,42,0.55)] sm:min-h-[calc(100vh-2.5rem)] lg:grid-cols-[1.08fr_0.92fr] dark:border-white/10 dark:bg-slate-950">
        <section className="relative hidden overflow-hidden bg-slate-950 p-10 text-white lg:flex lg:flex-col lg:justify-between xl:p-14">
          <div className="absolute -left-32 -top-36 size-[34rem] rounded-full bg-blue-600/30 blur-3xl" />
          <div className="absolute -bottom-36 right-0 size-[30rem] rounded-full bg-cyan-400/15 blur-3xl" />
          <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:linear-gradient(to_bottom,black,transparent_90%)]" />

          <div className="relative">
            <div className="flex items-center gap-3">
              <div className="relative grid size-12 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-400 shadow-xl shadow-blue-500/20">
                <ScanFace className="size-7" />
                <div className="absolute inset-x-2 top-1/2 h-px bg-cyan-100/80" />
              </div>
              <div>
                <p className="text-xl font-black tracking-[-0.04em]">
                  VisionTime
                </p>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">
                  Workforce AI
                </p>
              </div>
            </div>

            <div className="mt-24 max-w-xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-cyan-200">
                <ShieldCheck className="size-3.5" />
                Protected operations workspace
              </div>
              <h1 className="mt-6 text-5xl font-semibold leading-[1.04] tracking-[-0.055em] xl:text-6xl">
                Attendance intelligence starts with secure access.
              </h1>
              <p className="mt-6 max-w-lg text-base leading-8 text-slate-300">
                Manage workforce records, camera recognition, attendance, and
                payroll from one protected dashboard.
              </p>
            </div>
          </div>

          <div className="relative grid grid-cols-3 gap-3">
            {[
              ["34", "Database tables"],
              ["Email", "Private sign-in"],
              ["7 days", "Session lifetime"],
            ].map(([value, label]) => (
              <div
                key={label}
                className="rounded-2xl border border-white/10 bg-white/[0.055] p-4 backdrop-blur"
              >
                <p className="text-xl font-bold">{value}</p>
                <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                  {label}
                </p>
              </div>
            ))}
          </div>
        </section>

        <section className="flex items-center justify-center p-5 sm:p-9 lg:p-12 xl:p-16">
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.42 }}
            className="w-full max-w-md"
          >
            <div className="flex items-center gap-3 lg:hidden">
              <div className="relative grid size-11 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-400 text-white">
                <ScanFace className="size-6" />
              </div>
              <div>
                <p className="text-lg font-black tracking-[-0.04em]">
                  VisionTime
                </p>
                <p className="text-[9px] font-bold uppercase tracking-[0.2em] text-blue-600 dark:text-cyan-300">
                  Workforce AI
                </p>
              </div>
            </div>

            <div className="mt-12 lg:mt-0">
              <div className="grid size-12 place-items-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300">
                {registering ? (
                  <UserRound className="size-6" />
                ) : (
                  <KeyRound className="size-6" />
                )}
              </div>
              <h2 className="mt-6 text-3xl font-semibold tracking-[-0.045em] text-slate-950 dark:text-white">
                {registering ? "Create your account" : "Welcome back"}
              </h2>
              <p className="mt-2 text-sm leading-6 text-slate-500 dark:text-slate-400">
                {registering
                  ? "Set up the first secure VisionTime login."
                  : "Enter your email and password to open the dashboard."}
              </p>
            </div>

            <form className="mt-8 space-y-4" onSubmit={handleSubmit}>
              {registering && (
                <label className="block">
                  <span className="mb-2 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Complete name
                  </span>
                  <span className="relative block">
                    <UserRound className="pointer-events-none absolute left-4 top-1/2 size-4.5 -translate-y-1/2 text-slate-400" />
                    <input
                      required
                      autoComplete="name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="Your name"
                      className="h-13 w-full rounded-2xl border border-slate-200 bg-white pl-11 pr-4 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5 dark:focus:border-blue-400"
                    />
                  </span>
                </label>
              )}

              <label className="block">
                <span className="mb-2 block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Email address
                </span>
                <span className="relative block">
                  <Mail className="pointer-events-none absolute left-4 top-1/2 size-4.5 -translate-y-1/2 text-slate-400" />
                  <input
                    required
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="name@company.com"
                    className="h-13 w-full rounded-2xl border border-slate-200 bg-white pl-11 pr-4 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5 dark:focus:border-blue-400"
                  />
                </span>
              </label>

              <label className="block">
                <span className="mb-2 block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Password
                </span>
                <span className="relative block">
                  <LockKeyhole className="pointer-events-none absolute left-4 top-1/2 size-4.5 -translate-y-1/2 text-slate-400" />
                  <input
                    required
                    minLength={10}
                    maxLength={128}
                    type={showPassword ? "text" : "password"}
                    autoComplete={
                      registering ? "new-password" : "current-password"
                    }
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="At least 10 characters"
                    className="h-13 w-full rounded-2xl border border-slate-200 bg-white pl-11 pr-12 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5 dark:focus:border-blue-400"
                  />
                  <button
                    type="button"
                    aria-label={
                      showPassword ? "Hide password" : "Show password"
                    }
                    onClick={() => setShowPassword((visible) => !visible)}
                    className="absolute right-3 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/5 dark:hover:text-white"
                  >
                    {showPassword ? (
                      <EyeOff className="size-4.5" />
                    ) : (
                      <Eye className="size-4.5" />
                    )}
                  </button>
                </span>
              </label>

              {!registering && (
                <div className="-mt-1 flex justify-end">
                  <Link
                    href="/forgot-password"
                    className="text-xs font-bold text-blue-600 transition hover:text-blue-700 dark:text-cyan-300 dark:hover:text-cyan-200"
                  >
                    Forgot password?
                  </Link>
                </div>
              )}

              {registering && (
                <label className="block">
                  <span className="mb-2 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Confirm password
                  </span>
                  <span className="relative block">
                    <Check className="pointer-events-none absolute left-4 top-1/2 size-4.5 -translate-y-1/2 text-slate-400" />
                    <input
                      required
                      minLength={10}
                      maxLength={128}
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(event) =>
                        setConfirmPassword(event.target.value)
                      }
                      placeholder="Repeat your password"
                      className="h-13 w-full rounded-2xl border border-slate-200 bg-white pl-11 pr-4 text-sm outline-none transition placeholder:text-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5 dark:focus:border-blue-400"
                    />
                  </span>
                </label>
              )}

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200"
                >
                  <AlertCircle className="mt-0.5 size-4.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex h-13 w-full items-center justify-center gap-2 rounded-2xl bg-blue-600 px-5 text-sm font-bold text-white shadow-lg shadow-blue-600/20 transition hover:-translate-y-0.5 hover:bg-blue-700 hover:shadow-xl disabled:cursor-wait disabled:translate-y-0 disabled:opacity-70"
              >
                {loading ? (
                  <>
                    <LoaderCircle className="size-4.5 animate-spin" />
                    Please wait
                  </>
                ) : (
                  <>
                    {registering ? "Create account" : "Sign in securely"}
                    <ArrowRight className="size-4.5" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-6 flex items-center justify-center gap-1 text-sm text-slate-500 dark:text-slate-400">
              <span>
                {registering ? "Already registered?" : "Need an account?"}
              </span>
              <Link
                href={registering ? "/login" : "/register"}
                className="font-bold text-blue-600 hover:text-blue-700 dark:text-cyan-300"
              >
                {registering ? "Sign in" : "Register"}
              </Link>
            </div>

            <div className="mt-8 flex items-center justify-center gap-2 rounded-2xl bg-slate-50 px-4 py-3 text-[11px] font-medium text-slate-500 dark:bg-white/[0.04] dark:text-slate-400">
              <ShieldCheck className="size-4 text-emerald-500" />
              Email/password only · No OAuth providers enabled
            </div>
          </motion.div>
        </section>
      </div>
    </main>
  );
}
