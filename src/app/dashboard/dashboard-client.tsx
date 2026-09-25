"use client";

import { Fragment, useCallback, useEffect, useState, type ElementType, type ReactNode } from "react";
import { motion } from "motion/react";
import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import {
  Activity,
  AlertTriangle,
  Bell,
  Boxes,
  Building2,
  CalendarDays,
  Camera,
  Check,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  FileBarChart,
  LayoutDashboard,
  Leaf,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  ScanFace,
  Settings,
  ShieldCheck,
  Sun,
  UserRoundCheck,
  Users,
  Video,
  X,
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
    agentHealth: AgentHealth[];
    companies: number;
  };
  database: {
    status: "connected";
    tableCount: number;
    permissionCount: number;
  };
  generatedAt: string;
};

type AgentHealth = {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  status: "ONLINE" | "OFFLINE" | "ERROR" | "DISABLED";
  recognition: string;
  mediaMtx: string;
  usbCamera: string;
  employeesSynced: number;
  cctvTotal: number;
  cctvOnline: number;
  lastHeartbeatAt: string | null;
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
  agentHealth: [],
  companies: 0,
};

function Surface({
  children,
  className = "",
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div
      id={id}
      className={`rounded-2xl border border-slate-200/80 bg-white shadow-[0_16px_36px_-30px_rgba(15,23,42,0.38)] dark:border-white/10 dark:bg-slate-900/70 ${className}`}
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
  onClick,
}: {
  title: string;
  value: number;
  description: string;
  icon: ElementType;
  color: string;
  loading: boolean;
  index: number;
  onClick: () => void;
}) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      className="group block w-full cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.38, delay: index * 0.06 }}
    >
      <Surface className="h-full p-4 transition duration-200 group-hover:-translate-y-0.5 group-hover:border-blue-200 group-hover:shadow-[0_20px_40px_-28px_rgba(37,99,235,.45)] dark:group-hover:border-blue-400/30">
        <div className="flex items-start justify-between gap-4">
          <div
            className={`grid size-9 place-items-center rounded-xl ${color}`}
          >
            <Icon className="size-5" aria-hidden="true" />
          </div>
          <span className="rounded-full bg-slate-100 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.13em] text-slate-500 dark:bg-white/5 dark:text-slate-400">
            Live
          </span>
        </div>
        <div className="mt-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {title}
          </p>
          {loading ? (
            <div className="mt-2 h-10 w-20 animate-pulse rounded-xl bg-slate-100 dark:bg-white/5" />
          ) : (
            <p className="mt-1 text-3xl font-semibold tracking-[-0.045em] text-slate-950 dark:text-white">
              {value.toLocaleString("en-PH")}
            </p>
          )}
          <p className="mt-1.5 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
            {description}
          </p>
        </div>
      </Surface>
    </motion.button>
  );
}

function heartbeatLabel(value: string | null) {
  if (!value) return "No heartbeat";
  return new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function AgentStatus({ label, value }: { label: string; value: string }) {
  const online = value === "ONLINE";
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 dark:bg-white/[0.04]">
      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">{label}</span>
      <span className={online ? "text-[10px] font-black tracking-[0.12em] text-emerald-600 dark:text-emerald-300" : "text-[10px] font-black tracking-[0.12em] text-slate-500 dark:text-slate-400"}>{value}</span>
    </div>
  );
}

type HealthFilter = "all" | "attention";

function AgentHealthPanel({ agents, filter, onFilterChange }: { agents: AgentHealth[]; filter: HealthFilter; onFilterChange: (filter: HealthFilter) => void }) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const attentionAgents = agents.filter((agent) => agent.status !== "ONLINE" || agent.cctvOnline < agent.cctvTotal);
  const visibleAgents = filter === "attention" ? attentionAgents : agents;
  return (
    <Surface id="branch-health" className="mt-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/10">
        <div>
          <h2 className="font-black tracking-[-0.02em] text-slate-950 dark:text-white">Branch workstation health</h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Recognition, USB attendance, and CCTV health by branch.</p>
        </div>
        <div className="flex items-center gap-2"><div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-white/10 dark:bg-white/[.035]"><button type="button" onClick={() => onFilterChange("all")} className={`h-7 rounded-md px-2.5 text-[10px] font-black uppercase tracking-wide transition ${filter === "all" ? "bg-white text-slate-900 shadow-sm dark:bg-white/10 dark:text-white" : "text-slate-500 dark:text-slate-400"}`}>All ({agents.length})</button><button type="button" onClick={() => onFilterChange("attention")} className={`h-7 rounded-md px-2.5 text-[10px] font-black uppercase tracking-wide transition ${filter === "attention" ? "bg-amber-400 text-slate-950 shadow-sm" : "text-slate-500 dark:text-slate-400"}`}>Attention ({attentionAgents.length})</button></div><span className="hidden rounded-full bg-emerald-50 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-700 md:inline dark:bg-emerald-500/10 dark:text-emerald-300">{agents.filter((agent) => agent.status === "ONLINE").length}/{agents.length} online</span></div>
      </div>
      {visibleAgents.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[850px] text-left">
            <thead className="bg-slate-50/90 text-[10px] font-black uppercase tracking-[.13em] text-slate-400 dark:bg-white/[.035]">
              <tr><th className="px-5 py-3">Branch</th><th className="px-4 py-3">Recognition</th><th className="px-4 py-3">USB attendance</th><th className="px-4 py-3">CCTV</th><th className="px-4 py-3">Employees</th><th className="px-5 py-3 text-right">Last heartbeat</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[.06]">
              {visibleAgents.map((agent) => <Fragment key={agent.id}><tr className={`transition hover:bg-blue-50/45 dark:hover:bg-blue-400/[.035] ${expandedId === agent.id ? "bg-blue-50/55 dark:bg-blue-400/[.04]" : ""}`}>
                <td className="px-5 py-3"><button type="button" onClick={() => setExpandedId((current) => current === agent.id ? null : agent.id)} className="flex w-full items-center gap-2.5 text-left"><span className={`relative size-2 rounded-full ${agent.status === "ONLINE" ? "status-pulse bg-emerald-500 text-emerald-500" : "bg-slate-400"}`} /><div className="min-w-0 flex-1"><p className="truncate text-sm font-black text-slate-950 dark:text-white">{agent.branchName}</p><p className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-400">{agent.status} · Click for details</p></div><ChevronRight className={`size-4 shrink-0 text-slate-400 transition ${expandedId === agent.id ? "rotate-90 text-blue-600" : ""}`} /></button></td>
                <td className="px-4 py-3"><AgentStatus label="Service" value={agent.recognition} /></td>
                <td className="px-4 py-3"><AgentStatus label="Camera" value={agent.usbCamera} /></td>
                <td className="px-4 py-3"><div className="rounded-xl bg-violet-50 px-3 py-2 dark:bg-violet-400/10"><p className="text-xs font-black text-violet-700 dark:text-violet-200">{agent.cctvOnline}/{agent.cctvTotal} online</p><p className="mt-0.5 text-[10px] text-violet-600/75 dark:text-violet-200/70">MediaMTX {agent.mediaMtx}</p></div></td>
                <td className="px-4 py-3 text-sm font-black tabular-nums">{agent.employeesSynced}<span className="ml-1 text-[10px] font-medium text-slate-400">synced</span></td>
                <td className="px-5 py-3 text-right text-xs font-semibold text-slate-500">{heartbeatLabel(agent.lastHeartbeatAt)}</td>
              </tr>{expandedId === agent.id && <tr><td colSpan={6} className="bg-slate-50/80 px-5 py-3 dark:bg-white/[.025]"><div className="grid gap-2 text-xs sm:grid-cols-3"><div className="rounded-lg bg-white px-3 py-2 dark:bg-white/[.05]"><p className="text-[9px] font-black uppercase tracking-wide text-slate-400">Recognition</p><p className="mt-1 font-bold">{agent.recognition}</p></div><div className="rounded-lg bg-white px-3 py-2 dark:bg-white/[.05]"><p className="text-[9px] font-black uppercase tracking-wide text-slate-400">CCTV monitoring</p><p className="mt-1 font-bold">{agent.cctvOnline} of {agent.cctvTotal} camera{agent.cctvTotal === 1 ? "" : "s"} online</p></div><div className="rounded-lg bg-white px-3 py-2 dark:bg-white/[.05]"><p className="text-[9px] font-black uppercase tracking-wide text-slate-400">Last verified heartbeat</p><p className="mt-1 font-bold">{heartbeatLabel(agent.lastHeartbeatAt)}</p></div></div></td></tr>}</Fragment>)}
            </tbody>
          </table>
        </div>
      ) : agents.length ? (
        <div className="p-7 text-center text-sm text-slate-500 dark:text-slate-400"><AlertTriangle className="mx-auto size-5 text-amber-500" /><p className="mt-2 font-bold">No branch needs attention right now.</p><button type="button" onClick={() => onFilterChange("all")} className="mt-2 text-xs font-black text-blue-600 dark:text-cyan-300">Show all branches</button></div>
      ) : (
        <div className="p-6 text-sm text-slate-500 dark:text-slate-400">No branch workstation has been installed yet. Download VisionTime Agent, sign in, select a branch, and choose its USB webcam.</div>
      )}
    </Surface>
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
        className={`fixed inset-y-0 left-0 z-50 flex w-72 flex-col overflow-hidden border-r border-slate-200/80 bg-white transition-transform duration-300 dark:border-white/10 dark:bg-[#090e19] lg:w-20 lg:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200/80 px-6 dark:border-white/10 lg:px-4">
          <div className="flex items-center gap-3">
            <div className="relative grid size-11 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-blue-600 via-blue-600 to-cyan-400 text-white shadow-lg shadow-blue-500/20">
              <ScanFace className="size-6" aria-hidden="true" />
              <div className="absolute inset-x-2 top-1/2 h-px bg-cyan-100/70" />
            </div>
            <div className="lg:hidden">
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

        <nav className="flex-1 overflow-y-auto px-4 py-4 lg:px-3" aria-label="Primary">
          <p className="px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 lg:hidden">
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
                  className={`group flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-sm font-semibold transition lg:justify-center ${
                    item.current
                      ? "bg-blue-600 text-white shadow-lg shadow-blue-600/20"
                      : item.active
                        ? "text-slate-700 hover:bg-blue-50 hover:text-blue-700 dark:text-slate-200 dark:hover:bg-blue-400/10 dark:hover:text-cyan-300"
                        : "cursor-not-allowed text-slate-500 opacity-70 dark:text-slate-400"
                  }`}
                >
                  <Icon className="size-5 shrink-0" aria-hidden="true" />
                  <span className="flex-1 lg:hidden">{item.label}</span>
                  {item.active ? (
                    <ChevronRight className="size-4 lg:hidden" aria-hidden="true" />
                  ) : (
                    <span className="text-[9px] font-bold uppercase tracking-wider lg:hidden">
                      {item.phase}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <p className="mt-8 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 lg:hidden">
            Administration
          </p>
          <div className="mt-3 space-y-1.5">
            {[
              { label: "Settings", icon: Settings, href: "/settings" },
              {
                label: "Audit & Security",
                icon: ShieldCheck,
                href: "/audit-logs",
              },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate(item.href);
                }}
                className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-sm font-semibold text-slate-700 transition hover:bg-violet-50 hover:text-violet-700 lg:justify-center dark:text-slate-200 dark:hover:bg-violet-400/10 dark:hover:text-violet-300"
              >
                <item.icon className="size-5" aria-hidden="true" />
                <span className="flex-1 lg:hidden">{item.label}</span>
                <ChevronRight className="size-4 lg:hidden" aria-hidden="true" />
              </button>
            ))}
          </div>
        </nav>

        <div className="border-t border-slate-200/80 p-4 dark:border-white/10 lg:hidden">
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
                <span className="text-xs font-bold">Branch workstations</span>
              </div>
              <span className="text-xs font-semibold text-slate-300">
                {onlineAgents} online
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-5 text-slate-400">
              VisionTime Agent v3 reports USB attendance and CCTV health.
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
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [healthFilter, setHealthFilter] = useState<HealthFilter>("all");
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

  const loadSummary = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/dashboard/summary", { cache: "no-store" });
      const result = (await response.json()) as DashboardData | { message?: string };
      if (!response.ok || !("ok" in result) || !result.ok) throw new Error("Dashboard data is unavailable.");
      setData(result);
      setError("");
    } catch {
      setError("The dashboard could not reach Neon. Check the API terminal output.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    setMounted(true);
    setCurrentDate(new Intl.DateTimeFormat("en-PH", { dateStyle: "full", timeZone: "Asia/Manila" }).format(new Date()));
    void loadSummary();
  }, [loadSummary]);

  const summary = data?.summary ?? emptyDashboard;
  const connected = data?.database.status === "connected";
  const loading = !data && !error;
  const focusHealth = (filter: HealthFilter) => {
    setHealthFilter(filter);
    window.requestAnimationFrame(() => document.getElementById("branch-health")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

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
      onClick: () => router.push("/employees"),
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
      onClick: () => router.push("/attendance"),
    },
    {
      title: "Cameras",
      value: summary.cameras,
      description:
        summary.cameras === 0
          ? "No CCTV cameras configured yet"
          : "CCTV monitoring cameras",
      icon: Camera,
      color:
        "bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-300",
      onClick: () => router.push("/cameras"),
    },
    {
      title: "Workstations online",
      value: summary.onlineAgents,
      description:
        summary.onlineAgents === 0
          ? "No VisionTime workstation online"
          : "Reporting VisionTime branch workstations",
      icon: Activity,
      color:
        "bg-amber-50 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300",
      onClick: () => focusHealth("all"),
    },
  ];
  const attentionAgents = summary.agentHealth.filter((agent) => agent.status !== "ONLINE" || agent.cctvOnline < agent.cctvTotal);

  return (
    <div className="min-h-screen bg-[#f6f8fc] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onNavigate={(href) => router.push(href)}
        onlineAgents={summary.onlineAgents}
      />

      <div className="lg:pl-20">
        <header className="sticky top-0 z-30 flex h-16 items-center border-b border-slate-200/80 bg-[#f6f8fc]/90 px-4 backdrop-blur-xl sm:px-6 lg:px-8 dark:border-white/10 dark:bg-[#070b14]/90">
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

            <button type="button" onClick={() => void loadSummary()} disabled={refreshing} aria-label="Refresh dashboard" title="Refresh dashboard" className="grid size-10 place-items-center rounded-2xl border border-slate-200 bg-white text-slate-600 transition hover:border-blue-200 hover:text-blue-700 disabled:opacity-50 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"><RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} /></button>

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

        <main className="mx-auto max-w-[1800px] px-4 py-5 sm:px-6 lg:px-8">
          <motion.section initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="flex flex-col gap-4 border-b border-slate-200/80 pb-4 sm:flex-row sm:items-end sm:justify-between dark:border-white/10">
            <div><p className="text-[10px] font-black uppercase tracking-[.16em] text-blue-600 dark:text-cyan-300">Operations dashboard</p><h1 className="mt-1 text-2xl font-black tracking-[-.04em] text-slate-950 dark:text-white">{organization.name}</h1><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">One place to track branch attendance, people, cameras, and workstation health.</p></div>
            <div className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-2 text-[10px] font-black uppercase tracking-[.12em] ${connected ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-400/20 dark:bg-emerald-400/10 dark:text-emerald-300" : error ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-300" : "border-slate-200 bg-white text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-400"}`}><span className={`relative size-2 rounded-full ${connected ? "status-pulse bg-emerald-500 text-emerald-500" : error ? "bg-rose-500" : "animate-pulse bg-slate-400"}`} />{connected ? "Live data connected" : error ? "Connection issue" : "Checking data"}</div>
          </motion.section>

          {error && (
            <div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200">
              {error}
            </div>
          )}

          <section className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {metrics.map((metric, index) => (
              <MetricCard
                key={metric.title}
                {...metric}
                loading={loading}
                index={index}
              />
            ))}
          </section>

          <AgentHealthPanel agents={summary.agentHealth} filter={healthFilter} onFilterChange={setHealthFilter} />

          <section className="mt-4 grid gap-4 xl:grid-cols-[1.1fr_.9fr]">
            <Surface className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/10"><div><h2 className="font-black tracking-[-.02em] text-slate-950 dark:text-white">Today&apos;s attendance</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Confirmed events from your branches today.</p></div><div className="grid size-9 place-items-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300"><UserRoundCheck className="size-4.5" /></div></div>
              <div className="grid gap-3 p-4 sm:grid-cols-[auto_1fr_auto] sm:items-center sm:px-5"><div className="text-4xl font-black tracking-[-.05em] text-slate-950 dark:text-white">{loading ? "—" : summary.attendanceToday.toLocaleString("en-PH")}</div><p className="text-sm leading-5 text-slate-500 dark:text-slate-400">{summary.attendanceToday === 0 ? "No accepted attendance yet. The count updates when a branch sends an approved recognition event." : "Open the attendance log to review times, branches, and employee records."}</p><button onClick={() => router.push("/attendance")} className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-blue-200 bg-white px-3 text-xs font-black text-blue-700 transition hover:bg-blue-50 dark:border-blue-400/20 dark:bg-transparent dark:text-blue-300">Open attendance<ChevronRight className="size-3.5" /></button></div>
            </Surface>
            <Surface className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/10"><div><h2 className="font-black tracking-[-.02em] text-slate-950 dark:text-white">Needs attention</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Branches that are offline or have CCTV offline.</p></div><div className={`grid size-9 place-items-center rounded-xl ${attentionAgents.length ? "bg-amber-50 text-amber-600 dark:bg-amber-400/10 dark:text-amber-300" : "bg-emerald-50 text-emerald-600 dark:bg-emerald-400/10 dark:text-emerald-300"}`}>{attentionAgents.length ? <AlertTriangle className="size-4" /> : <Check className="size-4" />}</div></div>
              <div className="p-4 sm:px-5">{attentionAgents.length ? <div className="space-y-2">{attentionAgents.slice(0, 3).map((agent) => <div key={agent.id} className="flex items-center justify-between gap-3 rounded-xl bg-amber-50 px-3 py-2.5 text-xs dark:bg-amber-400/10"><span className="truncate font-black text-amber-800 dark:text-amber-100">{agent.branchName}</span><span className="shrink-0 font-bold text-amber-700 dark:text-amber-200">{agent.status !== "ONLINE" ? agent.status : `${agent.cctvOnline}/${agent.cctvTotal} CCTV`}</span></div>)}</div> : <div className="flex items-center gap-3 rounded-xl bg-emerald-50 px-3 py-3 text-sm text-emerald-800 dark:bg-emerald-400/10 dark:text-emerald-100"><Check className="size-4 shrink-0" />All reporting branches look healthy.</div>}<button onClick={() => router.push("/cameras")} className="mt-3 inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-black text-slate-700 transition hover:border-violet-200 hover:text-violet-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200">View cameras<ChevronRight className="size-3.5" /></button></div>
            </Surface>
          </section>

          <Surface className="mt-4 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-4 sm:px-5 dark:border-white/10"><div><h2 className="font-black tracking-[-.02em] text-slate-950 dark:text-white">Open a workspace</h2><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Jump directly to the task you need.</p></div><p className="text-[10px] font-bold uppercase tracking-[.13em] text-slate-400">{currentDate || "Philippine business day"}</p></div>
            <div className="grid divide-y divide-slate-100 sm:grid-cols-3 sm:divide-x sm:divide-y-0 dark:divide-white/[.06]">{[{ label: "Employees", detail: "People and face enrollment", icon: Users, href: "/employees" }, { label: "Inventory", detail: "Stock levels and barcode actions", icon: Boxes, href: "/inventory" }, { label: "CCTV monitoring", detail: "Camera health by branch", icon: Video, href: "/cameras" }].map(({ label, detail, icon: Icon, href }) => <button key={label} onClick={() => router.push(href)} className="group flex items-center gap-3 px-4 py-4 text-left transition hover:bg-slate-50 dark:hover:bg-white/[.035]"><div className="grid size-9 place-items-center rounded-xl bg-slate-100 text-slate-600 transition group-hover:bg-blue-600 group-hover:text-white dark:bg-white/5 dark:text-slate-300"><Icon className="size-4" /></div><div className="min-w-0 flex-1"><p className="text-sm font-black">{label}</p><p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">{detail}</p></div><ChevronRight className="size-4 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-blue-600" /></button>)}</div>
          </Surface>

          <footer className="mt-5 flex flex-col gap-2 border-t border-slate-200/80 py-5 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between dark:border-white/10"><p>VisionTime operations overview</p><p>{connected ? "Live workspace data" : "Reconnecting to workspace data"}</p></footer>
        </main>
      </div>
    </div>
  );
}
