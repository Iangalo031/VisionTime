import Link from "next/link";
import { ScanFace, ShieldCheck } from "lucide-react";

export function RecoveryShell({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <main className="min-h-screen bg-[#f5f7fb] p-3 text-slate-900 sm:p-5 dark:bg-[#070b14] dark:text-white">
      <div className="mx-auto grid min-h-[calc(100vh-1.5rem)] max-w-[1280px] overflow-hidden rounded-[2rem] border border-slate-200/80 bg-white shadow-[0_35px_100px_-55px_rgba(15,23,42,0.55)] sm:min-h-[calc(100vh-2.5rem)] lg:grid-cols-[0.92fr_1.08fr] dark:border-white/10 dark:bg-slate-950">
        <section className="relative hidden overflow-hidden bg-slate-950 p-12 text-white lg:flex lg:flex-col lg:justify-between">
          <div className="absolute -left-32 -top-36 size-[34rem] rounded-full bg-blue-600/30 blur-3xl" />
          <div className="absolute -bottom-36 right-0 size-[30rem] rounded-full bg-cyan-400/15 blur-3xl" />
          <div className="relative">
            <Link href="/login" className="flex w-fit items-center gap-3">
              <span className="relative grid size-12 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-400 shadow-xl shadow-blue-500/20">
                <ScanFace className="size-7" />
              </span>
              <span>
                <span className="block text-xl font-black tracking-[-0.04em]">VisionTime</span>
                <span className="block text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-300">Workforce AI</span>
              </span>
            </Link>
            <h1 className="mt-24 text-5xl font-semibold leading-[1.04] tracking-[-0.055em]">
              Secure account recovery.
            </h1>
            <p className="mt-6 max-w-md text-base leading-8 text-slate-300">
              Reset links are time-limited, single-use, and protected by request limits.
            </p>
          </div>
          <div className="relative flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.055] p-4 text-sm text-slate-300">
            <ShieldCheck className="size-5 text-emerald-300" />
            Existing sessions are closed after a successful password reset.
          </div>
        </section>

        <section className="flex items-center justify-center p-5 sm:p-9 lg:p-14">
          <div className="w-full max-w-md">
            <Link href="/login" className="flex w-fit items-center gap-3 lg:hidden">
              <span className="relative grid size-11 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-400 text-white">
                <ScanFace className="size-6" />
              </span>
              <span className="text-lg font-black tracking-[-0.04em]">VisionTime</span>
            </Link>
            <h2 className="mt-12 text-3xl font-semibold tracking-[-0.045em] text-slate-950 lg:mt-0 dark:text-white">
              {title}
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-500 dark:text-slate-400">
              {description}
            </p>
            <div className="mt-8">{children}</div>
          </div>
        </section>
      </div>
    </main>
  );
}
