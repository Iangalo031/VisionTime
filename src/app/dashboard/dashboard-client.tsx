"use client";

import { useCallback, useEffect, useRef, useState, type ElementType, type ReactNode } from "react";
import { motion } from "motion/react";
import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import {
  clearClientViewCache,
  readClientViewCache,
  writeClientViewCache,
} from "@/lib/client-view-cache";
import { useBrandTheme } from "@/components/theme-provider";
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
  Coffee,
  Download,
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
  id: string;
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
  organization: Organization;
  summary: {
    employees: number;
    cameras: number;
    attendanceToday: number;
    onlineAgents: number;
    agentHealth: AgentHealth[];
    inventoryTracking: InventoryCategoryTracking[];
    companies: number;
  };
  database: {
    status: "connected";
  };
  generatedAt: string;
};

type DashboardCoreResponse = {
  ok: true;
  organization: Organization;
  summary: Pick<
    DashboardData["summary"],
    "employees" | "cameras" | "attendanceToday" | "onlineAgents"
  >;
  database: DashboardData["database"];
  generatedAt: string;
};

type DashboardDetailsResponse = {
  ok: true;
  summary: Pick<
    DashboardData["summary"],
    "agentHealth" | "inventoryTracking"
  >;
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

type InventoryCategoryTracking = {
  id: string;
  name: string;
  itemCount: number;
  availableUnits: number;
  lowStockCount: number;
  stockValue: number;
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
  { label: "Billing & Plan", icon: CircleDollarSign, href: "/billing" },
  { label: "Install VisionTime Agent", icon: Download, href: "/agent-downloads" },
  { label: "Audit & Security", icon: ShieldCheck, href: "/audit-logs" },
];

const emptyDashboard: DashboardData["summary"] = {
  employees: 0,
  cameras: 0,
  attendanceToday: 0,
  onlineAgents: 0,
  agentHealth: [],
  inventoryTracking: [],
  companies: 0,
};

const dashboardCacheFreshForMs = 20_000;

function dashboardCacheKey(userId: string) {
  return `visiontime.dashboard.v2:${userId}`;
}

function mergeDashboardCore(
  core: DashboardCoreResponse,
  previous: DashboardData | null,
): DashboardData {
  return {
    ok: true,
    organization: core.organization,
    summary: {
      ...emptyDashboard,
      ...previous?.summary,
      ...core.summary,
      companies: 1,
    },
    database: core.database,
    generatedAt: core.generatedAt,
  };
}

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

type OverviewFocus = "attendance" | "inventory" | "operations";

function wholeNumber(value: number) {
  return new Intl.NumberFormat("en-PH", {
    maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
  }).format(value);
}

function OverviewTrackingPanel({
  employees,
  attendanceToday,
  inventoryTracking,
  onlineAgents,
  cameras,
  attentionCount,
  loading,
  onOpenAttendance,
  onOpenEmployees,
  onOpenInventory,
  onOpenCameras,
  onOpenHealth,
}: {
  employees: number;
  attendanceToday: number;
  inventoryTracking: InventoryCategoryTracking[];
  onlineAgents: number;
  cameras: number;
  attentionCount: number;
  loading: boolean;
  onOpenAttendance: () => void;
  onOpenEmployees: () => void;
  onOpenInventory: () => void;
  onOpenCameras: () => void;
  onOpenHealth: () => void;
}) {
  const [focus, setFocus] = useState<OverviewFocus>("attendance");
  const tabs: Array<{ id: OverviewFocus; label: string; icon: ElementType }> = [
    { id: "attendance", label: "People", icon: Users },
    { id: "inventory", label: "Inventory", icon: Boxes },
    { id: "operations", label: "Operations", icon: Activity },
  ];

  return (
    <Surface className="mt-4 overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-white/65 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-white/[.07]">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[.14em] text-blue-600 dark:text-cyan-300">
            Dashboard tracker
          </p>
          <h2 className="mt-0.5 font-black tracking-[-0.02em] text-slate-950 dark:text-white">
            Track what matters today
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Switch the focus without adding more dashboard cards.
          </p>
        </div>
        <div className="apple-segment inline-flex w-fit rounded-xl p-1" role="tablist" aria-label="Dashboard tracker">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={focus === id}
              onClick={() => setFocus(id)}
              className={`apple-press inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[10px] font-black uppercase tracking-[.08em] transition sm:px-3 ${
                focus === id
                  ? "apple-segment-active text-slate-900 dark:text-white"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {focus === "attendance" && (
        <div className="grid divide-y divide-white/70 md:grid-cols-[1.15fr_.85fr] md:divide-x md:divide-y-0 dark:divide-white/[.07]">
          <section className="p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[.14em] text-slate-400 dark:text-slate-500">
                  Employee attendance
                </p>
                <p className="mt-1 text-sm font-black text-slate-950 dark:text-white">
                  {loading ? "Loading attendance…" : `${wholeNumber(attendanceToday)} of ${wholeNumber(employees)} employees present`}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Confirmed recognition or approved attendance events for today.
                </p>
              </div>
              <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-400/10 dark:text-emerald-300">
                <UserRoundCheck className="size-4.5" />
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={onOpenAttendance} className="apple-glass-control apple-press inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-black text-blue-700 dark:text-blue-300">
                Open attendance
                <ChevronRight className="size-3.5" />
              </button>
              <button type="button" onClick={onOpenEmployees} className="apple-press inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-bold text-slate-600 hover:bg-white/55 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-white/[.06] dark:hover:text-white">
                View employees
                <ChevronRight className="size-3.5" />
              </button>
            </div>
          </section>
          <section className="flex flex-col justify-between gap-4 p-4 sm:p-5">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[.14em] text-slate-400 dark:text-slate-500">
                Attendance coverage
              </p>
              <p className="mt-1 text-3xl font-black tracking-[-.05em] text-slate-950 dark:text-white">
                {loading || employees === 0
                  ? "—"
                  : `${Math.round((attendanceToday / employees) * 100)}%`}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Of active employee profiles today.
              </p>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-white/[.07]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-500 to-emerald-400 transition-all duration-500"
                style={{ width: `${employees ? Math.min((attendanceToday / employees) * 100, 100) : 0}%` }}
              />
            </div>
          </section>
        </div>
      )}

      {focus === "inventory" && (
        <div className="p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[.14em] text-slate-400 dark:text-slate-500">
                Category stock tracker
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Categories such as Ingredients show their live stock position across your branches.
              </p>
            </div>
            <button type="button" onClick={onOpenInventory} className="apple-glass-control apple-press inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-black text-blue-700 dark:text-blue-300">
              Open inventory
              <ChevronRight className="size-3.5" />
            </button>
          </div>
          {inventoryTracking.length ? (
            <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {inventoryTracking.slice(0, 4).map((category) => (
                <button
                  key={category.id}
                  type="button"
                  onClick={onOpenInventory}
                  className="apple-glass-subtle apple-press rounded-2xl p-3.5 text-left transition hover:-translate-y-0.5 hover:bg-white/65 dark:hover:bg-white/[.06]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="truncate text-sm font-black text-slate-950 dark:text-white">{category.name}</p>
                    {category.lowStockCount > 0 ? (
                      <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-black uppercase tracking-wide text-amber-700 dark:bg-amber-400/10 dark:text-amber-300">
                        {category.lowStockCount} low
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[9px] font-black uppercase tracking-wide text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300">
                        healthy
                      </span>
                    )}
                  </div>
                  <p className="mt-3 text-xl font-black tracking-[-.04em] text-slate-950 dark:text-white">
                    {wholeNumber(category.availableUnits)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    available units · {category.itemCount} item{category.itemCount === 1 ? "" : "s"}
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <div className="mt-4 rounded-2xl border border-dashed border-slate-200 px-4 py-5 text-sm text-slate-500 dark:border-white/10 dark:text-slate-400">
              No active inventory categories yet. Create a category such as Ingredients in Inventory to begin tracking it here.
            </div>
          )}
        </div>
      )}

      {focus === "operations" && (
        <div className="grid divide-y divide-white/70 md:grid-cols-3 md:divide-x md:divide-y-0 dark:divide-white/[.07]">
          <button type="button" onClick={onOpenHealth} className="apple-press flex min-h-28 items-center gap-3 p-4 text-left transition hover:bg-white/45 sm:p-5 dark:hover:bg-white/[.035]">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-400/10 dark:text-emerald-300"><Activity className="size-4.5" /></div>
            <div><p className="text-[10px] font-black uppercase tracking-[.12em] text-slate-400">Workstations</p><p className="mt-1 text-xl font-black tracking-[-.04em] text-slate-950 dark:text-white">{wholeNumber(onlineAgents)} online</p><p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Open branch health</p></div>
          </button>
          <button type="button" onClick={onOpenCameras} className="apple-press flex min-h-28 items-center gap-3 p-4 text-left transition hover:bg-white/45 sm:p-5 dark:hover:bg-white/[.035]">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-400/10 dark:text-violet-300"><Camera className="size-4.5" /></div>
            <div><p className="text-[10px] font-black uppercase tracking-[.12em] text-slate-400">CCTV monitoring</p><p className="mt-1 text-xl font-black tracking-[-.04em] text-slate-950 dark:text-white">{wholeNumber(cameras)} cameras</p><p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Open camera monitoring</p></div>
          </button>
          <button type="button" onClick={onOpenHealth} className="apple-press flex min-h-28 items-center gap-3 p-4 text-left transition hover:bg-white/45 sm:p-5 dark:hover:bg-white/[.035]">
            <div className={`grid size-9 shrink-0 place-items-center rounded-xl ${attentionCount ? "bg-amber-50 text-amber-600 dark:bg-amber-400/10 dark:text-amber-300" : "bg-emerald-50 text-emerald-600 dark:bg-emerald-400/10 dark:text-emerald-300"}`}>{attentionCount ? <AlertTriangle className="size-4.5" /> : <Check className="size-4.5" />}</div>
            <div><p className="text-[10px] font-black uppercase tracking-[.12em] text-slate-400">Needs attention</p><p className="mt-1 text-xl font-black tracking-[-.04em] text-slate-950 dark:text-white">{wholeNumber(attentionCount)} branch{attentionCount === 1 ? "" : "es"}</p><p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">Review health signals</p></div>
          </button>
        </div>
      )}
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
  loading,
  onFilterChange,
}: {
  agents: AgentHealth[];
  filter: HealthFilter;
  loading: boolean;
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
      {loading && !agents.length ? (
        <div className="space-y-3 p-5" aria-live="polite">
          <div className="h-11 animate-pulse rounded-xl bg-slate-100/85 dark:bg-white/[.05]" />
          <div className="h-11 animate-pulse rounded-xl bg-slate-100/70 dark:bg-white/[.04]" />
          <p className="pt-1 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">
            Updating branch workstation health…
          </p>
        </div>
      ) : visibleAgents.length ? (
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
  expanded,
  onExpandedChange,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (href: string) => void;
  onlineAgents: number;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const { brandTheme } = useBrandTheme();
  const isBigBrew = brandTheme === "bigbrew";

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
        className={`apple-glass-sidebar fixed inset-y-0 left-0 z-50 flex w-72 flex-col overflow-hidden border-r transition-[width,transform] duration-300 lg:translate-x-0 ${
          expanded ? "lg:w-72" : "lg:w-20"
        } ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200/80 px-6 dark:border-white/10 lg:px-4">
          <div className="flex items-center gap-3">
            <div className={`relative grid size-11 place-items-center overflow-hidden rounded-2xl text-white shadow-lg shadow-blue-500/20 ${isBigBrew ? "bigbrew-brand-mark" : "bg-gradient-to-br from-blue-600 via-blue-600 to-cyan-400"}`}>
              {isBigBrew ? (
                <Coffee className="size-6" aria-hidden="true" />
              ) : (
                <>
                  <ScanFace className="size-6" aria-hidden="true" />
                  <div className="absolute inset-x-2 top-1/2 h-px bg-cyan-100/70" />
                </>
              )}
            </div>
            <div className={`block ${expanded ? "lg:block" : "lg:hidden"}`}>
              <p className={`text-lg font-black tracking-[-0.04em] text-slate-950 dark:text-white ${isBigBrew ? "bigbrew-wordmark" : ""}`}>
                {isBigBrew ? "BigBrew" : "VisionTime"}
              </p>
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-blue-600 dark:text-cyan-400">
                {isBigBrew ? "Branch operations" : "Workforce AI"}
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

        <nav className={`flex-1 overflow-y-auto px-4 py-4 ${expanded ? "lg:px-4" : "lg:px-3"}`} aria-label="Primary">
          <p className={`px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 ${expanded ? "lg:block" : "lg:hidden"}`}>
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
                    expanded ? "lg:justify-start" : "lg:justify-center"
                  } ${
                    item.current
                      ? "bg-blue-600 text-white shadow-lg shadow-blue-600/20"
                      : item.active
                        ? "text-slate-700 hover:bg-blue-50 hover:text-blue-700 dark:text-slate-200 dark:hover:bg-blue-400/10 dark:hover:text-cyan-300"
                        : "cursor-not-allowed text-slate-500 opacity-70 dark:text-slate-400"
                  }`}
                  >
                    <Icon className="size-5 shrink-0" aria-hidden="true" />
                  <span className={`flex-1 ${expanded ? "lg:block" : "lg:hidden"}`}>{item.label}</span>
                  {item.active ? (
                    <ChevronRight className={`size-4 ${expanded ? "lg:block" : "lg:hidden"}`} aria-hidden="true" />
                  ) : (
                    <span className={`text-[9px] font-bold uppercase tracking-wider ${expanded ? "lg:block" : "lg:hidden"}`}>
                      {item.phase}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              aria-label={expanded ? "Collapse tools menu" : "Expand tools menu"}
              aria-expanded={expanded}
              title={expanded ? "Collapse tools menu" : "More tools"}
              onClick={() => onExpandedChange(!expanded)}
              className={`sidebar-tools-toggle apple-glass-control apple-press mt-2 hidden w-full items-center rounded-2xl px-3 py-3 transition lg:flex ${
                expanded
                  ? "is-expanded"
                  : "text-slate-600 hover:text-blue-700 dark:text-slate-300 dark:hover:text-cyan-300"
              } ${expanded ? "justify-between" : "justify-center"}`}
            >
              {expanded ? (
                <>
                  <span className="text-xs font-black">Collapse tools</span>
                  <X className="size-4" aria-hidden="true" />
                </>
              ) : (
                <MoreHorizontal className="size-5" aria-hidden="true" />
              )}
            </button>
          </div>

          <div className={`mt-1.5 hidden space-y-1.5 ${expanded ? "lg:block" : "lg:hidden"}`}>
            {moreNavigation.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  disabled={!item.active}
                  title={item.active ? item.label : `${item.label} — ${item.phase}`}
                  onClick={item.active ? () => {
                    onClose();
                    if (item.href && !item.current) onNavigate(item.href);
                  } : undefined}
                  className={`apple-press flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-sm font-semibold transition ${
                    item.active
                      ? "text-slate-700 hover:bg-blue-50 hover:text-blue-700 dark:text-slate-200 dark:hover:bg-blue-400/10 dark:hover:text-cyan-300"
                      : "cursor-not-allowed text-slate-400 opacity-70 dark:text-slate-500"
                  }`}
                >
                  <Icon className="size-5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.active ? <ChevronRight className="size-4" aria-hidden="true" /> : <span className="text-[9px] font-bold uppercase tracking-wider">{item.phase}</span>}
                </button>
              );
            })}
          </div>

          <p className={`mt-8 px-3 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 ${expanded ? "lg:block" : "lg:hidden"}`}>
            Administration
          </p>
          <div className={`mt-3 space-y-1.5 ${expanded ? "lg:block" : "lg:hidden"}`}>
            {administrationNavigation.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate(item.href);
                }}
                className="apple-press flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-sm font-semibold text-slate-700 transition hover:bg-violet-50/70 hover:text-violet-700 dark:text-slate-200 dark:hover:bg-violet-400/10 dark:hover:text-violet-300"
              >
                <item.icon className="size-5" aria-hidden="true" />
                <span className={`flex-1 ${expanded ? "lg:block" : "lg:hidden"}`}>{item.label}</span>
                <ChevronRight className={`size-4 ${expanded ? "lg:block" : "lg:hidden"}`} aria-hidden="true" />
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
}: {
  user: AuthenticatedUser;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [currentDate, setCurrentDate] = useState("");
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [detailsRefreshing, setDetailsRefreshing] = useState(false);
  const [healthFilter, setHealthFilter] = useState<HealthFilter>("all");
  const dataRef = useRef<DashboardData | null>(null);
  const { resolvedTheme, setTheme } = useTheme();
  const { brandTheme } = useBrandTheme();
  const router = useRouter();
  const cacheKey = dashboardCacheKey(user.id);

  const initials =
    user.name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "VT";

  const updateDashboard = useCallback(
    (next: DashboardData) => {
      dataRef.current = next;
      setData(next);
      writeClientViewCache(cacheKey, next);
    },
    [cacheKey],
  );

  const handleAccessFailure = useCallback(
    (code?: string) => {
      if (code === "ONBOARDING_REQUIRED") {
        router.replace("/onboarding");
      } else if (code === "SCANNER_ONLY") {
        router.replace("/stock-scan");
      } else if (code === "AUTHENTICATION_REQUIRED") {
        clearClientViewCache(cacheKey);
        router.replace("/login");
      }
    },
    [cacheKey, router],
  );

  async function handleSignOut() {
    setSigningOut(true);
    clearClientViewCache(cacheKey);
    await authClient.signOut();
    router.replace("/login");
    router.refresh();
  }

  const loadDetails = useCallback(async () => {
    setDetailsRefreshing(true);
    try {
      const response = await fetch("/api/dashboard/details", { cache: "default" });
      const result = (await response.json()) as DashboardDetailsResponse | { code?: string; message?: string };
      if (!response.ok || !("ok" in result) || !result.ok) {
        handleAccessFailure("code" in result ? result.code : undefined);
        throw new Error("Dashboard workstation details are unavailable.");
      }

      const current = dataRef.current;
      if (!current) return;
      updateDashboard({
        ...current,
        summary: { ...current.summary, ...result.summary },
        generatedAt: result.generatedAt,
      });
    } catch (caught) {
      // The overview remains usable if a secondary health query is delayed or
      // temporarily unavailable. The next summary refresh retries it.
      console.warn(
        "Dashboard details refresh failed:",
        caught instanceof Error ? caught.message : "Unknown error",
      );
    } finally {
      setDetailsRefreshing(false);
    }
  }, [handleAccessFailure, updateDashboard]);

  const loadSummary = useCallback(async ({ force = false }: { force?: boolean } = {}) => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/dashboard/summary", {
        // The response is private and tenant-scoped. `default` lets the
        // browser reuse its short-lived response cache; manual refreshes opt
        // out so an operator can always request a fresh snapshot.
        cache: force ? "no-store" : "default",
      });
      const result = (await response.json()) as DashboardCoreResponse | { code?: string; message?: string };
      if (!response.ok || !("ok" in result) || !result.ok) {
        handleAccessFailure("code" in result ? result.code : undefined);
        throw new Error("Dashboard data is unavailable.");
      }
      updateDashboard(mergeDashboardCore(result, dataRef.current));
      setError("");
      void loadDetails();
    } catch {
      setError(
        dataRef.current
          ? "Showing your most recent dashboard data. Refresh will retry automatically."
          : "The dashboard could not reach Neon. Check the API terminal output.",
      );
    } finally {
      setRefreshing(false);
    }
  }, [handleAccessFailure, loadDetails, updateDashboard]);

  useEffect(() => {
    setMounted(true);
    setCurrentDate(new Intl.DateTimeFormat("en-PH", { dateStyle: "full", timeZone: "Asia/Manila" }).format(new Date()));
    const cached = readClientViewCache<DashboardData>(cacheKey);
    if (cached) {
      dataRef.current = cached.value;
      setData(cached.value);
      setError("");
    }

    const cacheAge = cached ? Date.now() - cached.savedAt : Number.POSITIVE_INFINITY;
    if (!cached || cacheAge >= dashboardCacheFreshForMs) {
      void loadSummary({ force: Boolean(cached) });
      return;
    }

    const timer = window.setTimeout(
      () => void loadSummary({ force: true }),
      Math.max(1, dashboardCacheFreshForMs - cacheAge),
    );
    return () => window.clearTimeout(timer);
  }, [cacheKey, loadSummary]);

  const summary = data?.summary ?? emptyDashboard;
  const organization = data?.organization ?? {
    name: "VisionTime",
    role: "Workspace",
    timezone: "Asia/Manila",
    currency: "PHP",
  };
  const connected = data?.database.status === "connected";
  const loading = !data && !error;
  const detailsLoading = detailsRefreshing && !summary.agentHealth.length;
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
        expanded={sidebarExpanded}
        onExpandedChange={setSidebarExpanded}
      />

      <div className={`apple-page-content transition-[padding] duration-300 ${sidebarExpanded ? "lg:pl-72" : "lg:pl-20"}`}>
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

            <button type="button" onClick={() => void loadSummary({ force: true })} disabled={refreshing} aria-label="Refresh dashboard" title="Refresh dashboard" className="apple-glass-control apple-press grid size-10 place-items-center rounded-2xl text-slate-600 hover:text-blue-700 disabled:opacity-50 dark:text-slate-300"><RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} /></button>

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
                {brandTheme === "bigbrew" ? "BigBrew branch operations" : "Workspace overview"}
              </p>
              <h1 className="mt-1 text-2xl font-black tracking-[-.04em] text-slate-950 dark:text-white">
                {organization.name}
              </h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Today at a glance: people, attendance, and branch availability.
              </p>
            </div>
            <p className="text-[11px] font-bold text-slate-400 dark:text-slate-500">
              {detailsLoading
                ? "Updating branch workstation health…"
                : summary.agentHealth.length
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

          <OverviewTrackingPanel
            employees={summary.employees}
            attendanceToday={summary.attendanceToday}
            inventoryTracking={summary.inventoryTracking}
            onlineAgents={summary.onlineAgents}
            cameras={summary.cameras}
            attentionCount={attentionAgents.length}
            loading={loading || (detailsRefreshing && !summary.inventoryTracking.length)}
            onOpenAttendance={() => router.push("/attendance")}
            onOpenEmployees={() => router.push("/employees")}
            onOpenInventory={() => router.push("/inventory")}
            onOpenCameras={() => router.push("/cameras")}
            onOpenHealth={() => focusHealth("all")}
          />

          <AgentHealthPanel agents={summary.agentHealth} filter={healthFilter} loading={detailsLoading} onFilterChange={setHealthFilter} />

          <footer className="mt-5 flex flex-col gap-2 border-t border-slate-200/80 py-5 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between dark:border-white/10"><p>VisionTime operations overview</p><p>{connected ? "Live workspace data" : "Reconnecting to workspace data"}</p></footer>
        </main>
      </div>
    </div>
  );
}
