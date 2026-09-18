"use client";

import { useEffect, useState, type ElementType, type ReactNode } from "react";
import { motion } from "motion/react";
import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import {
  Activity,
  Bell,
  Boxes,
  Building2,
  CalendarDays,
  Camera,
  Check,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  Database,
  FileBarChart,
  LayoutDashboard,
  Leaf,
  LockKeyhole,
  LogOut,
  Menu,
  Moon,
  ScanFace,
  Settings,
  ShieldCheck,
  Sun,
  UserRoundCheck,
  Users,
  Video,
  X,
  Zap,
} from "lucide-react";

type AuthenticatedUser = {
  name: string;
  email: string;
};

type Organization = {
  name: string;
  role: string;
  timezone: string;
  currency: string;
};

type DashboardData = {
  ok: true;
  summary: {
    employees: number;
    cameras: number;
    attendanceToday: number;
    onlineAgents: number;
    companies: number;
  };
  database: {
    status: "connected";
    tableCount: number;
    permissionCount: number;
  };
  generatedAt: string;
};

type NavigationItem = {
  label: string;
  icon: ElementType;
  phase: string;
  active?: boolean;
  current?: boolean;
  href?: string;
};

const navigation: NavigationItem[] = [
  {
    label: "Overview",
    icon: LayoutDashboard,
    phase: "Ready",
    active: true,
    current: true,
    href: "/dashboard",
  },
  { label: "Companies", icon: Building2, phase: "Phase 2" },
  {
    label: "Employees",
    icon: Users,
    phase: "Ready",
    active: true,
    href: "/employees",
  },
  {
    label: "Attendance",
    icon: Clock3,
    phase: "Ready",
    active: true,
    href: "/attendance",
  },
  {
    label: "Cameras",
    icon: Video,
    phase: "Ready",
    active: true,
    href: "/cameras",
  },
  {
    label: "Face Enrollment",
    icon: ScanFace,
    phase: "Ready",
    active: true,
    href: "/face-enrollment",
  },
  {
    label: "Leave",
    icon: Leaf,
    phase: "Ready",
    active: true,
    href: "/leaves",
  },
  {
    label: "Schedules",
    icon: CalendarDays,
    phase: "Ready",
    active: true,
    href: "/schedules",
  },
  {
    label: "Payroll",
    icon: CircleDollarSign,
    phase: "Ready",
    active: true,
    href: "/payroll",
  },
  {
    label: "Reports",
    icon: FileBarChart,
    phase: "Ready",
    active: true,
    href: "/reports",
  },
  {
    label: "Inventory",
    icon: Boxes,
    phase: "Ready",
    active: true,
    href: "/inventory",
  },
  {
    label: "Audit Logs",
    icon: ShieldCheck,
    phase: "Ready",
    active: true,
    href: "/audit-logs",
  },
];

const emptyDashboard: DashboardData["summary"] = {
  employees: 0,
  cameras: 0,
  attendanceToday: 0,
  onlineAgents: 0,
  companies: 0,
};

function Surface({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-3xl border border-slate-200/80 bg-white shadow-[0_18px_55px_-40px_rgba(15,23,42,0.45)] dark:border-white/10 dark:bg-slate-900/70 ${className}`}
    >
      {children}
    </div>
  );
}

function MetricCard({
  title,
  value,
  description,
  icon: Icon,
  color,
  loading,
  index,
}: {
  title: string;
  value: number;
  description: string;
  icon: ElementType;
  color: string;
  loading: boolean;
  index: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.38, delay: index * 0.06 }}
    >
      <Surface className="h-full p-5">
        <div className="flex items-start justify-between gap-4">
          <div
            className={`grid size-11 place-items-center rounded-2xl ${color}`}
          >
            <Icon className="size-5" aria-hidden="true" />
          </div>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500 dark:bg-white/5 dark:text-slate-400">
            Live
          </span>
        </div>
        <div className="mt-7">
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
            {title}
          </p>
          {loading ? (
            <div className="mt-2 h-10 w-20 animate-pulse rounded-xl bg-slate-100 dark:bg-white/5" />
          ) : (
            <p className="mt-1 text-4xl font-semibold tracking-[-0.045em] text-slate-950 dark:text-white">
              {value.toLocaleString("en-PH")}
            </p>
          )}
          <p className="mt-2 text-xs leading-5 text-slate-500 dark:text-slate-400">
            {description}
          </p>
        </div>
      </Surface>
    </motion.div>
  );
}

function Sidebar({
  open,
  onClose,
  onNavigate,
  onlineAgents,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (href: string) => void;
  onlineAgents: number;
}) {
  return (
    <>
      {open && (
        <motion.button
          type="button"
          aria-label="Close navigation"
          className="fixed inset-0 z-40 bg-slate-950/55 backdrop-blur-sm lg:hidden"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-72 flex-col overflow-hidden border-r border-slate-200/80 bg-white transition-transform duration-300 dark:border-white/10 dark:bg-[#090e19] lg:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-20 items-center justify-between border-b border-slate-200/80 px-6 dark:border-white/10">
          <div className="flex items-center gap-3">
            <div className="relative grid size-11 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-blue-600 via-blue-600 to-cyan-400 text-white shadow-lg shadow-blue-500/20">
              <ScanFace className="size-6" aria-hidden="true" />
              <div className="absolute inset-x-2 top-1/2 h-px bg-cyan-100/70" />
            </div>
            <div>
              <p className="text-lg font-black tracking-[-0.04em] text-slate-950 dark:text-white">
                VisionTime
              </p>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-blue-600 dark:text-cyan-400">
                Workforce AI
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close menu"
            onClick={onClose}
            className="grid size-9 place-items-center rounded-xl text-slate-500 hover:bg-slate-100 lg:hidden dark:hover:bg-white/5"
          >
            <X className="size-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-4 py-6" aria-label="Primary">
          <p className="px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">
            Workspace
          </p>
          <div className="mt-3 space-y-1.5">
            {navigation.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  disabled={!item.active}
                  aria-current={item.current ? "page" : undefined}
                  title={
                    item.active ? item.label : `${item.label} — ${item.phase}`
                  }
                  onClick={
                    item.active
                      ? () => {
                          onClose();
                          if (item.href && !item.current) onNavigate(item.href);
                        }
                      : undefined
                  }
                  className={`group flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-sm font-semibold transition ${
                    item.current
                      ? "bg-blue-600 text-white shadow-lg shadow-blue-600/20"
                      : item.active
                        ? "text-slate-700 hover:bg-blue-50 hover:text-blue-700 dark:text-slate-200 dark:hover:bg-blue-400/10 dark:hover:text-cyan-300"
                      : "cursor-not-allowed text-slate-500 opacity-70 dark:text-slate-400"
                  }`}
                >
                  <Icon className="size-5 shrink-0" aria-hidden="true" />
                  <span className="flex-1">{item.label}</span>
                  {item.active ? (
                    <ChevronRight className="size-4" aria-hidden="true" />
                  ) : (
                    <span className="text-[9px] font-bold uppercase tracking-wider">
                      {item.phase}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <p className="mt-8 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">
            Administration
          </p>
          <div className="mt-3 space-y-1.5">
            {[
              { label: "Settings", icon: Settings, href: "/settings" },
              { label: "Audit & Security", icon: ShieldCheck, href: "/audit-logs" },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate(item.href);
                }}
                className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-sm font-semibold text-slate-700 transition hover:bg-violet-50 hover:text-violet-700 dark:text-slate-200 dark:hover:bg-violet-400/10 dark:hover:text-violet-300"
              >
                <item.icon className="size-5" aria-hidden="true" />
                <span className="flex-1">{item.label}</span>
                <ChevronRight className="size-4" aria-hidden="true" />
              </button>
            ))}
          </div>
        </nav>

        <div className="border-t border-slate-200/80 p-4 dark:border-white/10">
          <div className="rounded-2xl bg-slate-950 p-4 text-white dark:bg-white/[0.06]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span
                  className={`relative size-2 rounded-full ${
                    onlineAgents > 0
                      ? "status-pulse bg-emerald-400 text-emerald-400"
                      : "bg-slate-500"
                  }`}
                />
                <span className="text-xs font-bold">Edge agents</span>
              </div>
              <span className="text-xs font-semibold text-slate-300">
                {onlineAgents} online
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-5 text-slate-400">
              Camera recognition worker will be connected in Phase 5.
            </p>
          </div>
        </div>
      </aside>
    </>
  );
}

export default function DashboardClient({
  user,
  organization,
}: {
  user: AuthenticatedUser;
  organization: Organization;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [currentDate, setCurrentDate] = useState("");
  const [data, setData] = useState<DashboardData | null>(null);
  const [onlineAgents, setOnlineAgents] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  const router = useRouter();

  const initials =
    user.name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "VT";

  async function handleSignOut() {
    setSigningOut(true);
    await authClient.signOut();
    router.replace("/login");
    router.refresh();
  }

  useEffect(() => {
    setMounted(true);
    setCurrentDate(
      new Intl.DateTimeFormat("en-PH", {
        dateStyle: "full",
        timeZone: "Asia/Manila",
      }).format(new Date()),
    );

    let active = true;

    async function loadSummary() {
      try {
        const response = await fetch("/api/dashboard/summary", {
          cache: "no-store",
        });
        const result = (await response.json()) as
          DashboardData | { message?: string };

        if (!response.ok || !("ok" in result) || !result.ok) {
          throw new Error("Dashboard data is unavailable.");
        }

        if (active) {
          setData(result);
          setError("");
        }
      } catch {
        if (active) {
          setError(
            "The dashboard could not reach Neon. Check the API terminal output.",
          );
        }
      }
    }

    void loadSummary();

    // Device presence is independent of the main dashboard. A slow edge query
    // must never delay employee, camera or attendance metrics.
    const controller = new AbortController();
    async function loadAgents() {
      try {
        const response = await fetch("/api/dashboard/agents", {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) return;
        const result = (await response.json()) as { ok: boolean; onlineAgents: number };
        if (active && result.ok) setOnlineAgents(result.onlineAgents);
      } catch { /* A disconnected worker does not block the dashboard. */ }
    }
    void loadAgents();
    const agentTimer = window.setInterval(() => {
      if (!document.hidden) void loadAgents();
    }, 30_000);

    return () => {
      active = false;
      controller.abort();
      window.clearInterval(agentTimer);
    };
  }, []);

  const summary = data?.summary ?? emptyDashboard;
  const connected = data?.database.status === "connected";
  const loading = !data && !error;

  const metrics = [
    {
      title: "Employees",
      value: summary.employees,
      description:
        summary.employees === 0
          ? "No employee records yet"
          : "Active employee profiles",
      icon: Users,
      color: "bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300",
    },
    {
      title: "Present today",
      value: summary.attendanceToday,
      description:
        summary.attendanceToday === 0
          ? "No accepted attendance today"
          : "Distinct employees detected",
      icon: UserRoundCheck,
      color:
        "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300",
    },
    {
      title: "Cameras",
      value: summary.cameras,
      description:
        summary.cameras === 0
          ? "No cameras configured yet"
          : "Registered camera streams",
      icon: Camera,
      color:
        "bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-300",
    },
    {
      title: "Online agents",
      value: onlineAgents ?? 0,
      description:
        onlineAgents === null ? "Checking worker status" : onlineAgents === 0
          ? "Recognition worker not linked"
          : "Reporting local workers",
      icon: Activity,
      color:
        "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300",
    },
  ];

  return (
    <div className="min-h-screen bg-[#f6f8fc] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onNavigate={(href) => router.push(href)}
        onlineAgents={onlineAgents ?? 0}
      />

      <div className="lg:pl-72">
        <header className="sticky top-0 z-30 flex h-20 items-center border-b border-slate-200/80 bg-[#f6f8fc]/85 px-4 backdrop-blur-xl sm:px-6 lg:px-8 dark:border-white/10 dark:bg-[#070b14]/80">
          <button
            type="button"
            aria-label="Open navigation"
            onClick={() => setSidebarOpen(true)}
            className="mr-3 grid size-10 place-items-center rounded-2xl border border-slate-200 bg-white text-slate-600 lg:hidden dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
          >
            <Menu className="size-5" />
          </button>

          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-slate-950 dark:text-white">
              {organization.name}
            </p>
            <p className="mt-0.5 hidden truncate text-xs text-slate-500 sm:block dark:text-slate-400">
              {organization.role} · {currentDate || "Loading Philippine date…"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div
              className={`mr-1 hidden items-center gap-2 rounded-full border px-3 py-2 text-xs font-bold sm:flex ${
                connected
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-300"
                  : error
                    ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-300"
                    : "border-slate-200 bg-white text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400"
              }`}
            >
              <span
                className={`size-2 rounded-full ${
                  connected
                    ? "bg-emerald-500"
                    : error
                      ? "bg-rose-500"
                      : "animate-pulse bg-slate-400"
                }`}
              />
              {connected
                ? "Neon connected"
                : error
                  ? "Connection issue"
                  : "Checking Neon"}
            </div>

            <button
              type="button"
              disabled
              aria-label="Notifications will be available in a later phase"
              className="relative grid size-10 cursor-not-allowed place-items-center rounded-2xl border border-slate-200 bg-white text-slate-400 dark:border-white/10 dark:bg-white/5 dark:text-slate-500"
            >
              <Bell className="size-5" />
            </button>

            <button
              type="button"
              aria-label="Toggle color theme"
              onClick={() =>
                mounted && setTheme(resolvedTheme === "dark" ? "light" : "dark")
              }
              className="grid size-10 place-items-center rounded-2xl border border-slate-200 bg-white text-slate-600 transition hover:-translate-y-0.5 hover:shadow-lg dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
            >
              {mounted && resolvedTheme === "dark" ? (
                <Sun className="size-5" />
              ) : (
                <Moon className="size-5" />
              )}
            </button>

            <div className="ml-1 hidden max-w-44 text-right md:block">
              <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                {user.name}
              </p>
              <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
                {user.email}
              </p>
            </div>

            <div className="grid size-10 place-items-center rounded-2xl bg-gradient-to-br from-slate-800 to-slate-950 text-xs font-black text-white shadow-lg dark:from-blue-500 dark:to-cyan-400">
              {initials}
            </div>

            <button
              type="button"
              aria-label="Sign out"
              title="Sign out"
              disabled={signingOut}
              onClick={handleSignOut}
              className="grid size-10 place-items-center rounded-2xl border border-slate-200 bg-white text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:cursor-wait disabled:opacity-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:border-rose-400/20 dark:hover:bg-rose-400/10 dark:hover:text-rose-300"
            >
              <LogOut className="size-4.5" />
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-[1600px] px-4 py-7 sm:px-6 lg:px-8 lg:py-9">
          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.42 }}
            className="relative overflow-hidden rounded-[2rem] bg-slate-950 p-6 text-white shadow-[0_30px_80px_-38px_rgba(15,23,42,0.75)] sm:p-8 lg:p-10 dark:border dark:border-white/10"
          >
            <div className="absolute -right-24 -top-28 size-80 rounded-full bg-blue-600/30 blur-3xl" />
            <div className="absolute -bottom-32 right-1/4 size-72 rounded-full bg-cyan-400/15 blur-3xl" />
            <div className="relative grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-cyan-200">
                  <Zap className="size-3.5" />
                  Local development workspace
                </div>
                <h1 className="mt-5 max-w-3xl text-3xl font-semibold tracking-[-0.045em] sm:text-4xl lg:text-5xl">
                  {organization.name} is ready for workforce setup.
                </h1>
                <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-300 sm:text-base">
                  Your company boundary and Owner permissions are active.
                  Employee, camera, attendance, and payroll modules will activate
                  as each phase is built.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:flex">
                <div className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 backdrop-blur">
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                    Companies
                  </p>
                  <p className="mt-1 text-2xl font-semibold">
                    {summary.companies}
                  </p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 backdrop-blur">
                  <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                    Schema
                  </p>
                  <p className="mt-1 text-2xl font-semibold">
                    {data?.database.tableCount ?? "—"}
                    <span className="ml-1 text-xs font-medium text-slate-400">
                      tables
                    </span>
                  </p>
                </div>
              </div>
            </div>
          </motion.section>

          {error && (
            <div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200">
              {error}
            </div>
          )}

          <section className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {metrics.map((metric, index) => (
              <MetricCard
                key={metric.title}
                {...metric}
                loading={metric.title === "Online agents" ? onlineAgents === null : loading}
                index={index}
              />
            ))}
          </section>

          <section className="mt-6 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
            <Surface className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-5 sm:px-6 dark:border-white/10">
                <div>
                  <h2 className="font-bold tracking-[-0.02em] text-slate-950 dark:text-white">
                    Today&apos;s attendance
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Accepted recognition and manual events for the Philippine
                    day
                  </p>
                </div>
                <span className="rounded-full bg-blue-50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-blue-700 dark:bg-blue-500/10 dark:text-blue-300">
                  Real database data
                </span>
              </div>

              <div className="grid min-h-72 place-items-center p-6 text-center">
                <div className="max-w-md">
                  <div className="mx-auto grid size-16 place-items-center rounded-3xl bg-slate-100 text-slate-400 dark:bg-white/5 dark:text-slate-500">
                    <UserRoundCheck className="size-8" />
                  </div>
                  <h3 className="mt-5 text-lg font-bold text-slate-950 dark:text-white">
                    {summary.attendanceToday === 0
                      ? "No attendance events yet"
                      : `${summary.attendanceToday} employees detected today`}
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-slate-500 dark:text-slate-400">
                    {summary.attendanceToday === 0
                      ? "This area will populate after employees are enrolled and the local recognition worker starts sending accepted events."
                      : "Detailed event rows will become available when the Attendance module is implemented in Phase 4."}
                  </p>
                </div>
              </div>
            </Surface>

            <Surface className="p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-bold tracking-[-0.02em] text-slate-950 dark:text-white">
                    System readiness
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Current implementation status
                  </p>
                </div>
                <div className="grid size-10 place-items-center rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300">
                  <ShieldCheck className="size-5" />
                </div>
              </div>

              <div className="mt-6 space-y-3">
                {[
                  {
                    title: "Neon PostgreSQL",
                    detail: connected
                      ? `${data?.database.tableCount} tables · ${data?.database.permissionCount} permissions`
                      : "Checking database connection",
                    done: connected,
                  },
                  {
                    title: "Responsive UI foundation",
                    detail: "Dashboard shell and themes",
                    done: true,
                  },
                  {
                    title: "Authentication",
                    detail: "Next Phase 1 milestone",
                    done: false,
                  },
                  {
                    title: "Local recognition worker",
                    detail: "Camera integration in Phase 5",
                    done: false,
                  },
                ].map((item) => (
                  <div
                    key={item.title}
                    className="flex items-start gap-3 rounded-2xl border border-slate-200/80 p-3.5 dark:border-white/10"
                  >
                    <div
                      className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full ${
                        item.done
                          ? "bg-emerald-500 text-white"
                          : "bg-slate-100 text-slate-400 dark:bg-white/5 dark:text-slate-500"
                      }`}
                    >
                      {item.done ? (
                        <Check className="size-4" />
                      ) : (
                        <LockKeyhole className="size-3.5" />
                      )}
                    </div>
                    <div>
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-xs leading-5 text-slate-500 dark:text-slate-400">
                        {item.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </Surface>
          </section>

          <section className="mt-6 grid gap-6 lg:grid-cols-3">
            <Surface className="p-5 sm:p-6 lg:col-span-2">
              <div className="flex items-center gap-3">
                <div className="grid size-11 place-items-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300">
                  <Database className="size-5" />
                </div>
                <div>
                  <h2 className="font-bold text-slate-950 dark:text-white">
                    Data foundation
                  </h2>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Your empty database is ready for real company records
                  </p>
                </div>
              </div>

              <div className="mt-6 grid gap-3 sm:grid-cols-3">
                {[
                  ["Tables", data?.database.tableCount ?? "—"],
                  ["Permissions", data?.database.permissionCount ?? "—"],
                  ["Connection", connected ? "Secure" : "Checking"],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="rounded-2xl bg-slate-50 p-4 dark:bg-white/[0.04]"
                  >
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
                      {label}
                    </p>
                    <p className="mt-2 text-xl font-bold text-slate-950 dark:text-white">
                      {value}
                    </p>
                  </div>
                ))}
              </div>
            </Surface>

            <Surface className="relative overflow-hidden bg-gradient-to-br from-blue-600 to-blue-700 p-5 text-white sm:p-6 dark:border-blue-400/20 dark:bg-none">
              <div className="absolute -right-10 -top-10 size-40 rounded-full bg-cyan-300/20 blur-2xl" />
              <div className="relative">
                <ScanFace className="size-8 text-cyan-200" />
                <h2 className="mt-8 text-xl font-bold tracking-[-0.03em]">
                  Next: secure sign-in
                </h2>
                <p className="mt-2 text-sm leading-6 text-blue-100">
                  Authentication comes before company and employee management so
                  every protected action has a verified user.
                </p>
                <div className="mt-6 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-cyan-100">
                  Phase 1 milestone
                  <ChevronRight className="size-4" />
                </div>
              </div>
            </Surface>
          </section>

          <footer className="mt-8 flex flex-col gap-2 border-t border-slate-200/80 py-6 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between dark:border-white/10">
            <p>VisionTime local development environment</p>
            <p>Database secrets remain server-side</p>
          </footer>
        </main>
      </div>
    </div>
  );
}
