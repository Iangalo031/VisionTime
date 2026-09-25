"use client";

import { useCallback, useEffect, useState, type ElementType, type ReactNode } from "react";
import { motion } from "motion/react";
import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import {
  Activity,
  AlertTriangle,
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
  MoreHorizontal,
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
];

const primaryNavigationLabels = new Set([
  "Overview",
  "Employees",
  "Attendance",
  "Cameras",
  "Inventory",
]);

const moreNavigation = navigation.filter(
  (item) => !primaryNavigationLabels.has(item.label),
);

const administrationNavigation = [
  { label: "Settings", icon: Settings, href: "/settings" },
  { label: "Audit & Security", icon: ShieldCheck, href: "/audit-logs" },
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
      className={`apple-glass rounded-[22px] ${className}`}
    >
      {children}
    </div>
  );
}

type DashboardMetric = {
  title: string;
  value: number;
  description: string;
  icon: ElementType;
  color: string;
  onClick: () => void;
};

function MetricStrip({
  metrics,
  loading,
}: {
  metrics: DashboardMetric[];
  loading: boolean;
}) {
  return (
    <Surface className="mt-4 overflow-hidden">
      <div className="grid divide-y divide-white/70 sm:grid-cols-2 sm:divide-x sm:divide-y-0 xl:grid-cols-4 dark:divide-white/[.07]">
        {metrics.map(({ title, value, description, icon: Icon, color, onClick }) => (
          <button
            key={title}
            type="button"
            onClick={onClick}
            className="apple-press group flex min-h-[94px] items-center gap-3 px-4 py-3.5 text-left transition hover:bg-white/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-white/[.035] sm:px-5"
          >
            <div className={`grid size-9 shrink-0 place-items-center rounded-xl ${color}`}>
              <Icon className="size-4.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-[.12em] text-slate-400 dark:text-slate-500">
                {title}
              </p>
              {loading ? (
                <div className="mt-2 h-6 w-14 animate-pulse rounded-lg bg-slate-100 dark:bg-white/5" />
              ) : (
                <p className="mt-0.5 text-2xl font-black tracking-[-.045em] text-slate-950 dark:text-white">
                  {value.toLocaleString("en-PH")}
                </p>
              )}
              <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                {description}
              </p>
            </div>
          </button>
        ))}
      </div>
    </Surface>
  );
}

function heartbeatLabel(value: string | null) {
  if (!value) return "No heartbeat";
  return new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

function AgentStatus({ label, value }: { label: string; value: string }) {
  const online = value === "ONLINE";
  return (
    <div className="apple-glass-subtle flex items-center justify-between gap-2 rounded-xl px-3 py-2">
      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400">{label}</span>
      <span className={online ? "text-[10px] font-black tracking-[0.12em] text-emerald-600 dark:text-emerald-300" : "text-[10px] font-black tracking-[0.12em] text-slate-500 dark:text-slate-400"}>{value}</span>
    </div>
  );
}

type HealthFilter = "all" | "attention";

function SignalPill({
  label,
  value,
  online,
}: {
  label: string;
  value: string;
  online?: boolean;
}) {
  return (
    <span className="apple-glass-subtle inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold text-slate-500 dark:text-slate-400">
      <span
        className={`size-1.5 rounded-full ${
          online === undefined
            ? "bg-slate-400"
            : online
              ? "bg-emerald-500"
              : "bg-amber-500"
        }`}
      />
      <span className="text-slate-500 dark:text-slate-400">{label}</span>
      <span className="text-slate-800 dark:text-slate-100">{value}</span>
    </span>
  );
}

function AgentHealthPanel({
  agents,
  filter,
  onFilterChange,
}: {
  agents: AgentHealth[];
  filter: HealthFilter;
  onFilterChange: (filter: HealthFilter) => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const attentionAgents = agents.filter(
    (agent) =>
      agent.status !== "ONLINE" || agent.cctvOnline < agent.cctvTotal,
  );
  const visibleAgents = filter === "attention" ? attentionAgents : agents;

  return (
    <Surface id="branch-health" className="mt-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-4 py-3.5 sm:px-5 dark:border-white/10">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[.14em] text-blue-600 dark:text-cyan-300">
            Live branch signals
          </p>
          <h2 className="mt-0.5 font-black tracking-[-0.02em] text-slate-950 dark:text-white">
            Workstation health
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <div className="apple-segment flex rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => onFilterChange("all")}
              className={`apple-press h-7 rounded-md px-2.5 text-[10px] font-black uppercase tracking-wide transition ${
                filter === "all"
                  ? "apple-segment-active text-slate-900 dark:text-white"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              All ({agents.length})
            </button>
            <button
              type="button"
              onClick={() => onFilterChange("attention")}
              className={`apple-press h-7 rounded-md px-2.5 text-[10px] font-black uppercase tracking-wide transition ${
                filter === "attention"
                  ? "bg-amber-400 text-slate-950 shadow-sm"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              Attention ({attentionAgents.length})
            </button>
          </div>
          <span className="apple-glass-subtle hidden rounded-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-700 md:inline dark:text-emerald-300">
            {agents.filter((agent) => agent.status === "ONLINE").length}/
            {agents.length} online
          </span>
        </div>
      </div>
      {visibleAgents.length ? (
        <div className="divide-y divide-slate-100 dark:divide-white/[.06]">
          {visibleAgents.map((agent) => {
            const expanded = expandedId === agent.id;
            const cctvLabel = agent.cctvTotal
              ? `${agent.cctvOnline}/${agent.cctvTotal} online`
              : "No cameras";

            return (
              <div key={agent.id}>
                <button
                  type="button"
                  onClick={() =>
                    setExpandedId((current) =>
                      current === agent.id ? null : agent.id,
                    )
                  }
                  className={`apple-press flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-white/45 sm:px-5 dark:hover:bg-white/[.035] ${
                    expanded ? "bg-blue-50/45 dark:bg-blue-400/[.04]" : ""
                  }`}
                >
                  <span
                    className={`relative size-2.5 shrink-0 rounded-full ${
                      agent.status === "ONLINE"
                        ? "status-pulse bg-emerald-500 text-emerald-500"
                        : "bg-amber-500"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-black text-slate-950 dark:text-white">
                      {agent.branchName}
                    </p>
                    <p className="mt-0.5 text-[10px] font-bold uppercase tracking-[.1em] text-slate-400">
                      {agent.status === "ONLINE"
                        ? "Workstation reporting"
                        : `${agent.status} workstation`}
                    </p>
                  </div>
                  <div className="hidden items-center gap-1.5 xl:flex">
                    <SignalPill
                      label="Recognition"
                      value={agent.recognition}
                      online={agent.recognition === "ONLINE"}
                    />
                    <SignalPill
                      label="USB"
                      value={agent.usbCamera}
                      online={agent.usbCamera === "ONLINE"}
                    />
                    <SignalPill
                      label="CCTV"
                      value={cctvLabel}
                      online={
                        agent.cctvTotal
                          ? agent.cctvOnline === agent.cctvTotal
                          : undefined
                      }
                    />
                  </div>
                  <div className="hidden min-w-28 text-right 2xl:block">
                    <p className="text-[9px] font-black uppercase tracking-[.1em] text-slate-400">
                      Heartbeat
                    </p>
                    <p className="mt-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      {heartbeatLabel(agent.lastHeartbeatAt)}
                    </p>
                  </div>
                  <ChevronRight
                    className={`size-4 shrink-0 text-slate-400 transition ${
                      expanded ? "rotate-90 text-blue-600" : ""
                    }`}
                  />
                </button>
                {expanded && (
                  <div className="border-t border-white/65 bg-white/20 px-4 py-3 sm:px-5 dark:border-white/[.05] dark:bg-white/[.02]">
                    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                      <AgentStatus label="Recognition" value={agent.recognition} />
                      <AgentStatus label="USB attendance" value={agent.usbCamera} />
                      <div className="apple-glass-subtle rounded-xl px-3 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-[.12em] text-slate-500 dark:text-slate-400">
                          CCTV monitoring
                        </p>
                        <p className="mt-1 text-xs font-black text-slate-900 dark:text-white">
                          {agent.cctvOnline} of {agent.cctvTotal} online
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                          MediaMTX {agent.mediaMtx}
                        </p>
                      </div>
                      <div className="apple-glass-subtle rounded-xl px-3 py-2">
                        <p className="text-[10px] font-bold uppercase tracking-[.12em] text-slate-500 dark:text-slate-400">
                          Last verified heartbeat
                        </p>
                        <p className="mt-1 text-xs font-black text-slate-900 dark:text-white">
                          {heartbeatLabel(agent.lastHeartbeatAt)}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                          {agent.employeesSynced} employees synced
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : agents.length ? (
        <div className="p-7 text-center text-sm text-slate-500 dark:text-slate-400">
          <Check className="mx-auto size-5 text-emerald-500" />
          <p className="mt-2 font-bold">No branch needs attention right now.</p>
          <button
            type="button"
            onClick={() => onFilterChange("all")}
            className="mt-2 text-xs font-black text-blue-600 dark:text-cyan-300"
          >
            Show all branches
          </button>
        </div>
      ) : (
        <div className="p-6 text-sm text-slate-500 dark:text-slate-400">
          No branch workstation has been installed yet. Download VisionTime
          Agent, sign in, select a branch, and choose its USB webcam.
        </div>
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
  const [moreOpen, setMoreOpen] = useState(false);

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

      {moreOpen && (
        <>
          <button
            type="button"
            aria-label="Close more tools"
            className="fixed inset-0 z-40 hidden cursor-default lg:block"
            onClick={() => setMoreOpen(false)}
          />
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.16 }}
            className="apple-glass fixed left-24 top-20 z-[60] hidden w-[420px] rounded-[22px] p-3 lg:block"
          >
            <div className="flex items-center justify-between gap-3 px-2 pb-3">
              <div>
                <p className="text-sm font-black text-slate-950 dark:text-white">
                  More tools
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Secondary workspaces and administration.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close more tools"
                onClick={() => setMoreOpen(false)}
                className="apple-glass-control apple-press grid size-8 place-items-center rounded-lg text-slate-500 dark:text-slate-300"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 border-t border-white/65 pt-2.5 dark:border-white/[.08]">
              {moreNavigation.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    type="button"
                    disabled={!item.active}
                    title={
                      item.active ? item.label : `${item.label} — ${item.phase}`
                    }
                    onClick={
                      item.active
                        ? () => {
                            setMoreOpen(false);
                            onClose();
                            if (item.href && !item.current) onNavigate(item.href);
                          }
                        : undefined
                    }
                    className={`apple-press flex min-h-16 items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold transition ${
                      item.active
                        ? "text-slate-700 hover:bg-blue-50 hover:text-blue-700 dark:text-slate-200 dark:hover:bg-blue-400/10 dark:hover:text-cyan-300"
                        : "cursor-not-allowed text-slate-400 opacity-70 dark:text-slate-500"
                    }`}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {!item.active && (
                      <span className="text-[8px] font-black uppercase tracking-wide">
                        {item.phase}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5 border-t border-white/65 pt-2.5 dark:border-white/[.08]">
              {administrationNavigation.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onClose();
                      onNavigate(item.href);
                    }}
                    className="apple-press flex min-h-12 items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold text-slate-700 transition hover:bg-violet-50/70 hover:text-violet-700 dark:text-slate-200 dark:hover:bg-violet-400/10 dark:hover:text-violet-300"
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        </>
      )}

      <aside
        className={`apple-glass-sidebar fixed inset-y-0 left-0 z-50 flex w-72 flex-col overflow-hidden border-r transition-transform duration-300 lg:w-20 lg:translate-x-0 ${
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
            className="apple-glass-control apple-press grid size-9 place-items-center rounded-xl text-slate-500 lg:hidden dark:text-slate-300"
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
              const isPrimary = primaryNavigationLabels.has(item.label);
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
                    isPrimary ? "lg:flex" : "lg:hidden"
                  } ${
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
            <button
              type="button"
              aria-label="Open more tools"
              aria-expanded={moreOpen}
              title="More tools"
              onClick={() => setMoreOpen((current) => !current)}
              className={`apple-glass-control apple-press mt-2 hidden w-full items-center justify-center rounded-2xl px-3 py-3 transition lg:flex ${
                moreOpen
                  ? "bg-blue-600 text-white shadow-lg shadow-blue-600/20"
                  : "text-slate-600 hover:text-blue-700 dark:text-slate-300 dark:hover:text-cyan-300"
              }`}
            >
              <MoreHorizontal className="size-5" aria-hidden="true" />
            </button>
          </div>

          <p className="mt-8 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 lg:hidden">
            Administration
          </p>
          <div className="mt-3 space-y-1.5 lg:hidden">
            {administrationNavigation.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate(item.href);
                }}
                className="apple-press flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-sm font-semibold text-slate-700 transition hover:bg-violet-50/70 hover:text-violet-700 lg:justify-center dark:text-slate-200 dark:hover:bg-violet-400/10 dark:hover:text-violet-300"
              >
                <item.icon className="size-5" aria-hidden="true" />
                <span className="flex-1 lg:hidden">{item.label}</span>
                <ChevronRight className="size-4 lg:hidden" aria-hidden="true" />
              </button>
            ))}
          </div>
        </nav>

        <div className="border-t border-slate-200/80 p-4 dark:border-white/10 lg:hidden">
          <div className="rounded-2xl bg-slate-950/90 p-4 text-white shadow-[0_12px_30px_-22px_rgba(15,23,42,.8)] dark:bg-white/[0.06]">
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
    <div className="apple-glass-page min-h-screen text-slate-900 dark:text-slate-100">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onNavigate={(href) => router.push(href)}
        onlineAgents={summary.onlineAgents}
      />

      <div className="lg:pl-20">
        <header className="apple-glass-nav sticky top-0 z-30 flex h-16 items-center border-b px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            aria-label="Open navigation"
            onClick={() => setSidebarOpen(true)}
            className="apple-glass-control apple-press mr-3 grid size-10 place-items-center rounded-2xl text-slate-600 lg:hidden dark:text-slate-300"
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
                    : "apple-glass-subtle text-slate-500 dark:text-slate-400"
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

            <button type="button" onClick={() => void loadSummary()} disabled={refreshing} aria-label="Refresh dashboard" title="Refresh dashboard" className="apple-glass-control apple-press grid size-10 place-items-center rounded-2xl text-slate-600 hover:text-blue-700 disabled:opacity-50 dark:text-slate-300"><RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} /></button>

            <details className="relative">
              <summary className="apple-glass-control apple-press grid size-10 cursor-pointer list-none place-items-center rounded-2xl text-slate-600 marker:content-none [&::-webkit-details-marker]:hidden dark:text-slate-300">
                <span className="grid size-8 place-items-center rounded-xl bg-gradient-to-br from-slate-800 to-slate-950 text-[10px] font-black text-white shadow-sm dark:from-blue-500 dark:to-cyan-400">
                  {initials}
                </span>
              </summary>
              <div className="apple-glass absolute right-0 top-[calc(100%+0.65rem)] z-50 w-64 overflow-hidden rounded-[20px] p-1.5">
                <div className="border-b border-white/65 px-3 py-2.5 dark:border-white/[.08]">
                  <p className="truncate text-xs font-black text-slate-950 dark:text-white">
                    {user.name}
                  </p>
                  <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-slate-400">
                    {user.email}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Toggle color theme"
                  onClick={() =>
                    mounted &&
                    setTheme(resolvedTheme === "dark" ? "light" : "dark")
                  }
                  className="apple-press mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold text-slate-700 transition hover:bg-white/55 dark:text-slate-200 dark:hover:bg-white/[.06]"
                >
                  {mounted && resolvedTheme === "dark" ? (
                    <Sun className="size-4" />
                  ) : (
                    <Moon className="size-4" />
                  )}
                  {mounted && resolvedTheme === "dark"
                    ? "Use light appearance"
                    : "Use dark appearance"}
                </button>
                <button
                  type="button"
                  onClick={() => router.push("/settings")}
                  className="apple-press flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold text-slate-700 transition hover:bg-white/55 dark:text-slate-200 dark:hover:bg-white/[.06]"
                >
                  <Settings className="size-4" />
                  Account settings
                </button>
                <div className="mt-1 border-t border-white/65 pt-1 dark:border-white/[.08]">
                  <button
                    type="button"
                    disabled={signingOut}
                    onClick={handleSignOut}
                    className="apple-press flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-bold text-rose-600 transition hover:bg-rose-50/80 disabled:cursor-wait disabled:opacity-50 dark:text-rose-300 dark:hover:bg-rose-400/10"
                  >
                    <LogOut className="size-4" />
                    {signingOut ? "Signing out…" : "Sign out"}
                  </button>
                </div>
              </div>
            </details>
          </div>
        </header>

        <main className="mx-auto max-w-[1800px] px-4 py-5 sm:px-6 lg:px-8">
          <motion.section
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className="flex flex-col gap-2 border-b border-white/65 pb-3 sm:flex-row sm:items-end sm:justify-between dark:border-white/10"
          >
            <div>
              <p className="text-[10px] font-black uppercase tracking-[.16em] text-blue-600 dark:text-cyan-300">
                Workspace overview
              </p>
              <h1 className="mt-1 text-2xl font-black tracking-[-.04em] text-slate-950 dark:text-white">
                {organization.name}
              </h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Today at a glance: people, attendance, and branch availability.
              </p>
            </div>
            <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500">
              {summary.agentHealth.length
                ? `${summary.agentHealth.length} branch workstation${summary.agentHealth.length === 1 ? "" : "s"} reporting`
                : "No workstation reporting yet"}
            </p>
          </motion.section>

          {error && (
            <div className="mt-5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200">
              {error}
            </div>
          )}

          <MetricStrip metrics={metrics} loading={loading} />

          <AgentHealthPanel agents={summary.agentHealth} filter={healthFilter} onFilterChange={setHealthFilter} />

          <Surface className="mt-4 overflow-hidden">
            <div className="grid divide-y divide-white/70 xl:grid-cols-[1.1fr_.9fr] xl:divide-x xl:divide-y-0 dark:divide-white/[.07]">
              <section className="flex min-h-[132px] flex-col justify-between gap-3 p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[.14em] text-slate-400 dark:text-slate-500">
                      Attendance today
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Confirmed events from your branches.
                    </p>
                  </div>
                  <div className="grid size-8 place-items-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300">
                    <UserRoundCheck className="size-4" />
                  </div>
                </div>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="flex items-baseline gap-2">
                    <p className="text-3xl font-black tracking-[-.05em] text-slate-950 dark:text-white">
                      {loading
                        ? "—"
                        : summary.attendanceToday.toLocaleString("en-PH")}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {summary.attendanceToday === 1
                        ? "employee present"
                        : "employees present"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => router.push("/attendance")}
                    className="apple-glass-control apple-press inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-black text-blue-700 dark:text-blue-300"
                  >
                    Attendance
                    <ChevronRight className="size-3.5" />
                  </button>
                </div>
              </section>

              <section className="flex min-h-[132px] flex-col justify-between gap-3 p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[.14em] text-slate-400 dark:text-slate-500">
                      Needs attention
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Offline workstations or cameras.
                    </p>
                  </div>
                  <div
                    className={`grid size-8 place-items-center rounded-xl ${
                      attentionAgents.length
                        ? "bg-amber-50 text-amber-600 dark:bg-amber-400/10 dark:text-amber-300"
                        : "bg-emerald-50 text-emerald-600 dark:bg-emerald-400/10 dark:text-emerald-300"
                    }`}
                  >
                    {attentionAgents.length ? (
                      <AlertTriangle className="size-4" />
                    ) : (
                      <Check className="size-4" />
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  {attentionAgents.length ? (
                    <div className="min-w-0">
                      <p className="text-sm font-black text-amber-800 dark:text-amber-100">
                        {attentionAgents.length} branch
                        {attentionAgents.length === 1 ? "" : "es"} need review
                      </p>
                      <p className="mt-0.5 truncate text-xs text-amber-700/80 dark:text-amber-200/80">
                        {attentionAgents
                          .slice(0, 2)
                          .map((agent) => agent.branchName)
                          .join(", ")}
                      </p>
                    </div>
                  ) : (
                    <p className="text-sm font-black text-emerald-800 dark:text-emerald-100">
                      All reporting branches look healthy.
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => router.push("/cameras")}
                    className="apple-glass-control apple-press inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-black text-slate-700 hover:text-violet-700 dark:text-slate-200"
                  >
                    Cameras
                    <ChevronRight className="size-3.5" />
                  </button>
                </div>
              </section>
            </div>
          </Surface>

          <footer className="mt-5 flex flex-col gap-2 border-t border-slate-200/80 py-5 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between dark:border-white/10"><p>VisionTime operations overview</p><p>{connected ? "Live workspace data" : "Reconnecting to workspace data"}</p></footer>
        </main>
      </div>
    </div>
  );
}
