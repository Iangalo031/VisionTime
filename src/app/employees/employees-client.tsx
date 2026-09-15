"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  ArrowLeft,
  BriefcaseBusiness,
  Building2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleDollarSign,
  Edit3,
  Filter,
  LoaderCircle,
  Mail,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserRound,
  Users,
  X,
} from "lucide-react";

type Branch = { id: string; name: string; code: string };
type PermissionScope = { companyWide: boolean; branchIds: string[] } | null;

type Employee = {
  id: string;
  branchId: string;
  branchName: string;
  branchCode: string;
  employeeNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  birthDate: string | null;
  position: string;
  department: string | null;
  dateHired: string;
  employmentStatus:
    | "PROBATIONARY"
    | "REGULAR"
    | "INACTIVE"
    | "RESIGNED"
    | "TERMINATED";
  employmentType: "FULL_TIME" | "PART_TIME" | "CONTRACT" | "OTHER";
  recognitionEnabled: boolean;
  salaryType: "DAILY" | "HOURLY" | "MONTHLY" | null;
  salaryRate: string | null;
  salaryEffectiveFrom: string | null;
};

type EmployeeResponse = {
  ok: true;
  employees: Employee[];
  branches: Branch[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  capabilities: {
    create: boolean;
    update: boolean;
    delete: boolean;
    viewSalary: boolean;
    manageSalary: boolean;
  };
  scopes: {
    view: PermissionScope;
    create: PermissionScope;
    update: PermissionScope;
    delete: PermissionScope;
    salary: PermissionScope;
  };
};

type EmployeeFormState = {
  branchId: string;
  employeeNumber: string;
  firstName: string;
  middleName: string;
  lastName: string;
  email: string;
  phone: string;
  address: string;
  birthDate: string;
  position: string;
  department: string;
  dateHired: string;
  employmentStatus: Employee["employmentStatus"];
  employmentType: Employee["employmentType"];
  includeSalary: boolean;
  salaryType: "DAILY" | "HOURLY" | "MONTHLY";
  salaryRate: string;
  salaryEffectiveFrom: string;
};

const statusLabels: Record<Employee["employmentStatus"], string> = {
  PROBATIONARY: "Probationary",
  REGULAR: "Regular",
  INACTIVE: "Inactive",
  RESIGNED: "Resigned",
  TERMINATED: "Terminated",
};

const statusStyles: Record<Employee["employmentStatus"], string> = {
  PROBATIONARY: "bg-amber-50 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300",
  REGULAR: "bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300",
  INACTIVE: "bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300",
  RESIGNED: "bg-blue-50 text-blue-700 dark:bg-blue-400/10 dark:text-blue-300",
  TERMINATED: "bg-rose-50 text-rose-700 dark:bg-rose-400/10 dark:text-rose-300",
};

function today() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function canUseBranch(scope: PermissionScope, branchId: string) {
  return Boolean(scope && (scope.companyWide || scope.branchIds.includes(branchId)));
}

function initialForm(branchId = ""): EmployeeFormState {
  return {
    branchId,
    employeeNumber: "",
    firstName: "",
    middleName: "",
    lastName: "",
    email: "",
    phone: "",
    address: "",
    birthDate: "",
    position: "",
    department: "",
    dateHired: today(),
    employmentStatus: "PROBATIONARY",
    employmentType: "FULL_TIME",
    includeSalary: false,
    salaryType: "DAILY",
    salaryRate: "",
    salaryEffectiveFrom: today(),
  };
}

function salaryLabel(employee: Employee, currency: string) {
  if (!employee.salaryType || !employee.salaryRate) return "Not set";
  const rate = Number(employee.salaryRate).toLocaleString("en-PH", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  });
  const period =
    employee.salaryType === "MONTHLY"
      ? "month"
      : employee.salaryType === "HOURLY"
        ? "hour"
        : "day";
  return `${rate} / ${period}`;
}

function EmployeeModal({
  employee,
  branches,
  scope,
  salaryScope,
  saving,
  onClose,
  onSave,
}: {
  employee: Employee | null;
  branches: Branch[];
  scope: PermissionScope;
  salaryScope: PermissionScope;
  saving: boolean;
  onClose: () => void;
  onSave: (form: EmployeeFormState) => Promise<void>;
}) {
  const editing = Boolean(employee);
  const allowedBranches = branches.filter((branch) => canUseBranch(scope, branch.id));
  const [form, setForm] = useState<EmployeeFormState>(() =>
    employee
      ? {
          branchId: employee.branchId,
          employeeNumber: employee.employeeNumber,
          firstName: employee.firstName,
          middleName: employee.middleName ?? "",
          lastName: employee.lastName,
          email: employee.email ?? "",
          phone: employee.phone ?? "",
          address: employee.address ?? "",
          birthDate: employee.birthDate ?? "",
          position: employee.position,
          department: employee.department ?? "",
          dateHired: employee.dateHired,
          employmentStatus: employee.employmentStatus,
          employmentType: employee.employmentType,
          includeSalary: false,
          salaryType: employee.salaryType ?? "DAILY",
          salaryRate: "",
          salaryEffectiveFrom: today(),
        }
      : initialForm(allowedBranches[0]?.id),
  );
  const [error, setError] = useState("");
  const salaryAllowed = canUseBranch(salaryScope, form.branchId);

  function field<K extends keyof EmployeeFormState>(key: K, value: EmployeeFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (!form.branchId || !form.employeeNumber || !form.firstName || !form.lastName) {
      setError("Complete all required employee fields.");
      return;
    }

    if (form.includeSalary && (!form.salaryRate || Number(form.salaryRate) <= 0)) {
      setError("Enter a valid salary rate.");
      return;
    }

    try {
      await onSave(form);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save employee.");
    }
  }

  const inputClass =
    "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5 dark:focus:border-blue-400";
  const labelClass = "mb-1.5 block text-[11px] font-bold text-slate-600 dark:text-slate-300";

  return (
    <motion.div
      className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/60 p-3 backdrop-blur-sm sm:p-5"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}
    >
      <motion.div
        initial={{ opacity: 0, y: 20, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.98 }}
        className="max-h-[94vh] w-full max-w-4xl overflow-hidden rounded-[1.75rem] border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-950"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 sm:px-7 dark:border-white/10">
          <div>
            <p className="text-lg font-bold text-slate-950 dark:text-white">
              {editing ? "Edit employee" : "Add employee"}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {editing ? employee?.employeeNumber : "Create a real workforce record"}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="grid size-10 place-items-center rounded-xl text-slate-500 hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-white/5"
          >
            <X className="size-5" />
          </button>
        </div>

        <form onSubmit={submit} className="max-h-[calc(94vh-77px)] overflow-y-auto">
          <div className="space-y-7 p-5 sm:p-7">
            <section>
              <p className="mb-4 text-xs font-black uppercase tracking-[0.16em] text-blue-600 dark:text-cyan-300">
                Employment
              </p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <label>
                  <span className={labelClass}>Branch *</span>
                  <select
                    required
                    value={form.branchId}
                    onChange={(event) => field("branchId", event.target.value)}
                    className={inputClass}
                  >
                    <option value="">Select branch</option>
                    {allowedBranches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name} ({branch.code})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className={labelClass}>Employee number *</span>
                  <input
                    required
                    maxLength={40}
                    value={form.employeeNumber}
                    onChange={(event) =>
                      field(
                        "employeeNumber",
                        event.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""),
                      )
                    }
                    placeholder="EMP-001"
                    className={`${inputClass} font-mono font-bold uppercase`}
                  />
                </label>
                <label>
                  <span className={labelClass}>Position *</span>
                  <input
                    required
                    maxLength={120}
                    value={form.position}
                    onChange={(event) => field("position", event.target.value)}
                    placeholder="Barista"
                    className={inputClass}
                  />
                </label>
                <label>
                  <span className={labelClass}>Department</span>
                  <input
                    maxLength={120}
                    value={form.department}
                    onChange={(event) => field("department", event.target.value)}
                    placeholder="Operations"
                    className={inputClass}
                  />
                </label>
                <label>
                  <span className={labelClass}>Employment type *</span>
                  <select
                    value={form.employmentType}
                    onChange={(event) =>
                      field("employmentType", event.target.value as Employee["employmentType"])
                    }
                    className={inputClass}
                  >
                    <option value="FULL_TIME">Full-time</option>
                    <option value="PART_TIME">Part-time</option>
                    <option value="CONTRACT">Contract</option>
                    <option value="OTHER">Other</option>
                  </select>
                </label>
                <label>
                  <span className={labelClass}>Status *</span>
                  <select
                    value={form.employmentStatus}
                    onChange={(event) =>
                      field("employmentStatus", event.target.value as Employee["employmentStatus"])
                    }
                    className={inputClass}
                  >
                    {Object.entries(statusLabels).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className={labelClass}>Date hired *</span>
                  <input
                    required
                    type="date"
                    value={form.dateHired}
                    onChange={(event) => field("dateHired", event.target.value)}
                    className={inputClass}
                  />
                </label>
              </div>
            </section>

            <section className="border-t border-slate-200 pt-6 dark:border-white/10">
              <p className="mb-4 text-xs font-black uppercase tracking-[0.16em] text-blue-600 dark:text-cyan-300">
                Personal details
              </p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <label>
                  <span className={labelClass}>First name *</span>
                  <input required maxLength={100} value={form.firstName} onChange={(event) => field("firstName", event.target.value)} className={inputClass} />
                </label>
                <label>
                  <span className={labelClass}>Middle name</span>
                  <input maxLength={100} value={form.middleName} onChange={(event) => field("middleName", event.target.value)} className={inputClass} />
                </label>
                <label>
                  <span className={labelClass}>Last name *</span>
                  <input required maxLength={100} value={form.lastName} onChange={(event) => field("lastName", event.target.value)} className={inputClass} />
                </label>
                <label>
                  <span className={labelClass}>Email</span>
                  <input type="email" maxLength={254} value={form.email} onChange={(event) => field("email", event.target.value)} className={inputClass} />
                </label>
                <label>
                  <span className={labelClass}>Phone</span>
                  <input maxLength={40} value={form.phone} onChange={(event) => field("phone", event.target.value)} className={inputClass} />
                </label>
                <label>
                  <span className={labelClass}>Birth date</span>
                  <input type="date" value={form.birthDate} onChange={(event) => field("birthDate", event.target.value)} className={inputClass} />
                </label>
                <label className="sm:col-span-2 lg:col-span-3">
                  <span className={labelClass}>Address</span>
                  <textarea
                    maxLength={500}
                    value={form.address}
                    onChange={(event) => field("address", event.target.value)}
                    className="min-h-20 w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5"
                  />
                </label>
              </div>
            </section>

            {salaryAllowed && (
              <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5 dark:border-white/10 dark:bg-white/[0.03]">
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={form.includeSalary}
                    onChange={(event) => field("includeSalary", event.target.checked)}
                    className="mt-1 size-4 accent-blue-600"
                  />
                  <span>
                    <span className="block text-sm font-bold text-slate-900 dark:text-white">
                      {editing ? "Add a new salary rate" : "Create initial salary profile"}
                    </span>
                    <span className="mt-1 block text-xs leading-5 text-slate-500 dark:text-slate-400">
                      {editing
                        ? "The previous rate remains in salary history."
                        : "Optional now; it can be added later."}
                    </span>
                  </span>
                </label>

                {form.includeSalary && (
                  <div className="mt-4 grid gap-4 sm:grid-cols-3">
                    <label>
                      <span className={labelClass}>Salary type</span>
                      <select value={form.salaryType} onChange={(event) => field("salaryType", event.target.value as EmployeeFormState["salaryType"])} className={inputClass}>
                        <option value="DAILY">Daily</option>
                        <option value="HOURLY">Hourly</option>
                        <option value="MONTHLY">Monthly</option>
                      </select>
                    </label>
                    <label>
                      <span className={labelClass}>Rate</span>
                      <input required type="number" min="0.01" max="999999999999.99" step="0.01" value={form.salaryRate} onChange={(event) => field("salaryRate", event.target.value)} className={inputClass} />
                    </label>
                    <label>
                      <span className={labelClass}>Effective from</span>
                      <input required type="date" value={form.salaryEffectiveFrom} onChange={(event) => field("salaryEffectiveFrom", event.target.value)} className={inputClass} />
                    </label>
                  </div>
                )}
              </section>
            )}

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200">
                <CircleAlert className="mt-0.5 size-4 shrink-0" />
                {error}
              </div>
            )}
          </div>

          <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t border-slate-200 bg-white px-5 py-4 sm:px-7 dark:border-white/10 dark:bg-slate-950">
            <button type="button" disabled={saving} onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-5 text-sm font-bold text-slate-600 disabled:opacity-50 dark:border-white/10 dark:text-slate-300">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-bold text-white shadow-lg shadow-blue-600/20 disabled:cursor-wait disabled:opacity-60">
              {saving && <LoaderCircle className="size-4 animate-spin" />}
              {saving ? "Saving…" : editing ? "Save changes" : "Add employee"}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}

export default function EmployeesClient({
  organization,
}: {
  organization: { name: string; currency: string };
}) {
  const [data, setData] = useState<EmployeeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [branchId, setBranchId] = useState("");
  const [page, setPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [deletingEmployee, setDeletingEmployee] = useState<Employee | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadEmployees = useCallback(async () => {
    setLoading(true);
    setError("");
    const parameters = new URLSearchParams({ page: String(page), status });
    if (debouncedSearch) parameters.set("search", debouncedSearch);
    if (branchId) parameters.set("branchId", branchId);

    try {
      const response = await fetch(`/api/employees?${parameters}`, { cache: "no-store" });
      const result = (await response.json()) as EmployeeResponse | { message?: string };
      if (!response.ok || !("ok" in result) || !result.ok) {
        throw new Error("message" in result ? result.message : "Unable to load employees.");
      }
      setData(result);
      if (result.pagination.page !== page) setPage(result.pagination.page);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load employees.");
    } finally {
      setLoading(false);
    }
  }, [branchId, debouncedSearch, page, status]);

  useEffect(() => {
    void loadEmployees();
  }, [loadEmployees]);

  useEffect(() => setPage(1), [branchId, debouncedSearch, status]);

  const visibleBranches = useMemo(
    () => data?.branches.filter((branch) => canUseBranch(data.scopes.view, branch.id)) ?? [],
    [data],
  );

  function openCreate() {
    setEditingEmployee(null);
    setModalOpen(true);
  }

  function openEdit(employee: Employee) {
    setEditingEmployee(employee);
    setModalOpen(true);
  }

  async function saveEmployee(form: EmployeeFormState) {
    setSaving(true);
    setError("");
    const payload = {
      ...form,
      salary: form.includeSalary
        ? {
            type: form.salaryType,
            rate: Number(form.salaryRate),
            effectiveFrom: form.salaryEffectiveFrom,
          }
        : null,
    };

    try {
      const response = await fetch(
        editingEmployee ? `/api/employees/${editingEmployee.id}` : "/api/employees",
        {
          method: editingEmployee ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const result = (await response.json()) as { ok?: boolean; message?: string };
      if (!response.ok) throw new Error(result.message ?? "Unable to save employee.");
      setModalOpen(false);
      setEditingEmployee(null);
      await loadEmployees();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save employee.");
      throw caught;
    } finally {
      setSaving(false);
    }
  }

  async function deactivateEmployee() {
    if (!deletingEmployee) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/employees/${deletingEmployee.id}`, { method: "DELETE" });
      const result = (await response.json()) as { message?: string };
      if (!response.ok) throw new Error(result.message ?? "Unable to deactivate employee.");
      setDeletingEmployee(null);
      await loadEmployees();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to deactivate employee.");
    } finally {
      setSaving(false);
    }
  }

  const total = data?.pagination.total ?? 0;

  return (
    <main className="min-h-screen bg-[#f6f8fc] text-slate-900 dark:bg-[#070b14] dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-[#f6f8fc]/90 backdrop-blur-xl dark:border-white/10 dark:bg-[#070b14]/85">
        <div className="mx-auto flex h-20 max-w-[1500px] items-center gap-3 px-4 sm:px-6 lg:px-8">
          <Link href="/dashboard" className="grid size-10 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:-translate-x-0.5 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
            <ArrowLeft className="size-5" />
          </Link>
          <div className="grid size-11 place-items-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-600/20">
            <Users className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-black tracking-[-0.025em] text-slate-950 dark:text-white">Employees</p>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">{organization.name}</p>
          </div>
          {data?.capabilities.create && (
            <button onClick={openCreate} className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-bold text-white shadow-lg shadow-blue-600/20 hover:bg-blue-700">
              <Plus className="size-4.5" />
              <span className="hidden sm:inline">Add employee</span>
            </button>
          )}
        </div>
      </header>

      <div className="mx-auto max-w-[1500px] px-4 py-7 sm:px-6 lg:px-8 lg:py-9">
        <section className="relative overflow-hidden rounded-[2rem] bg-slate-950 p-6 text-white shadow-[0_30px_80px_-38px_rgba(15,23,42,0.75)] sm:p-8">
          <div className="absolute -right-24 -top-28 size-80 rounded-full bg-blue-600/30 blur-3xl" />
          <div className="relative flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-300">Phase 3 · Live data</p>
              <h1 className="mt-3 text-3xl font-semibold tracking-[-0.045em] sm:text-4xl">Your workforce directory.</h1>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">Employee profiles, employment status, branches, and salary history are stored securely in Neon.</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.06] px-5 py-4 backdrop-blur">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Employees</p>
              <p className="mt-1 text-3xl font-semibold">{loading && !data ? "—" : total}</p>
            </div>
          </div>
        </section>

        <section className="mt-6 rounded-3xl border border-slate-200/80 bg-white p-4 shadow-[0_18px_55px_-40px_rgba(15,23,42,0.45)] sm:p-5 dark:border-white/10 dark:bg-slate-900/70">
          <div className="grid gap-3 md:grid-cols-[1fr_190px_220px_auto]">
            <label className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4.5 -translate-y-1/2 text-slate-400" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, number, position…" className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 dark:border-white/10 dark:bg-white/5" />
            </label>
            <label className="relative">
              <Filter className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <select value={status} onChange={(event) => setStatus(event.target.value)} className="h-11 w-full appearance-none rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm outline-none dark:border-white/10 dark:bg-white/5">
                <option value="ALL">All statuses</option>
                {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="relative">
              <Building2 className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <select value={branchId} onChange={(event) => setBranchId(event.target.value)} className="h-11 w-full appearance-none rounded-xl border border-slate-200 bg-white pl-10 pr-3 text-sm outline-none dark:border-white/10 dark:bg-white/5">
                <option value="">All branches</option>
                {visibleBranches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
              </select>
            </label>
            <button onClick={() => void loadEmployees()} disabled={loading} className="grid h-11 place-items-center rounded-xl border border-slate-200 bg-white px-3 text-slate-500 disabled:opacity-50 dark:border-white/10 dark:bg-white/5">
              <RefreshCw className={`size-4.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </section>

        {error && (
          <div className="mt-5 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/10 dark:text-rose-200">
            <CircleAlert className="mt-0.5 size-4 shrink-0" />{error}
          </div>
        )}

        <section className="mt-5 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_18px_55px_-40px_rgba(15,23,42,0.45)] dark:border-white/10 dark:bg-slate-900/70">
          {loading && !data ? (
            <div className="grid min-h-72 place-items-center"><LoaderCircle className="size-7 animate-spin text-blue-600" /></div>
          ) : !data?.employees.length ? (
            <div className="grid min-h-72 place-items-center p-8 text-center">
              <div>
                <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-300"><Users className="size-6" /></div>
                <p className="mt-4 font-bold text-slate-900 dark:text-white">No employees found</p>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Add your first employee or change the filters.</p>
              </div>
            </div>
          ) : (
            <>
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full border-collapse text-left">
                  <thead><tr className="border-b border-slate-200 text-[10px] font-black uppercase tracking-[0.15em] text-slate-400 dark:border-white/10">
                    <th className="px-6 py-4">Employee</th><th className="px-4 py-4">Work</th><th className="px-4 py-4">Branch</th><th className="px-4 py-4">Status</th>{data.capabilities.viewSalary && <th className="px-4 py-4">Current salary</th>}<th className="px-6 py-4 text-right">Actions</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {data.employees.map((employee) => {
                      const name = [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(" ");
                      const canEdit = canUseBranch(data.scopes.update, employee.branchId);
                      const canDelete = canUseBranch(data.scopes.delete, employee.branchId);
                      return <tr key={employee.id} className="transition hover:bg-slate-50/70 dark:hover:bg-white/[0.025]">
                        <td className="px-6 py-4"><div className="flex items-center gap-3"><div className="grid size-10 place-items-center rounded-xl bg-slate-100 text-xs font-black text-slate-600 dark:bg-white/5 dark:text-slate-300">{employee.firstName[0]}{employee.lastName[0]}</div><div><p className="text-sm font-bold text-slate-900 dark:text-white">{name}</p><p className="mt-0.5 font-mono text-[10px] font-bold text-blue-600 dark:text-cyan-300">{employee.employeeNumber}</p></div></div></td>
                        <td className="px-4 py-4"><p className="text-sm font-semibold">{employee.position}</p><p className="mt-0.5 text-xs text-slate-500">{employee.department || "No department"}</p></td>
                        <td className="px-4 py-4"><p className="text-sm font-semibold">{employee.branchName}</p><p className="mt-0.5 text-[10px] font-bold text-slate-400">{employee.branchCode}</p></td>
                        <td className="px-4 py-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold ${statusStyles[employee.employmentStatus]}`}>{statusLabels[employee.employmentStatus]}</span></td>
                        {data.capabilities.viewSalary && <td className="px-4 py-4"><p className="text-sm font-semibold">{salaryLabel(employee, organization.currency)}</p>{employee.salaryEffectiveFrom && <p className="mt-0.5 text-[10px] text-slate-400">from {employee.salaryEffectiveFrom}</p>}</td>}
                        <td className="px-6 py-4"><div className="flex justify-end gap-2">{canEdit && <button onClick={() => openEdit(employee)} className="grid size-9 place-items-center rounded-xl border border-slate-200 text-slate-500 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-600 dark:border-white/10 dark:hover:bg-blue-400/10"><Edit3 className="size-4" /></button>}{canDelete && <button onClick={() => setDeletingEmployee(employee)} className="grid size-9 place-items-center rounded-xl border border-slate-200 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-white/10 dark:hover:bg-rose-400/10"><Trash2 className="size-4" /></button>}</div></td>
                      </tr>;
                    })}
                  </tbody>
                </table>
              </div>

              <div className="divide-y divide-slate-100 lg:hidden dark:divide-white/5">
                {data.employees.map((employee) => (
                  <div key={employee.id} className="p-4 sm:p-5">
                    <div className="flex items-start gap-3"><div className="grid size-11 shrink-0 place-items-center rounded-xl bg-slate-100 text-xs font-black dark:bg-white/5">{employee.firstName[0]}{employee.lastName[0]}</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{employee.firstName} {employee.lastName}</p><p className="mt-0.5 font-mono text-[10px] font-bold text-blue-600">{employee.employeeNumber}</p></div><span className={`rounded-full px-2.5 py-1 text-[9px] font-bold ${statusStyles[employee.employmentStatus]}`}>{statusLabels[employee.employmentStatus]}</span></div>
                    <div className="mt-4 grid grid-cols-2 gap-3 text-xs"><div><p className="text-slate-400">Position</p><p className="mt-1 font-semibold">{employee.position}</p></div><div><p className="text-slate-400">Branch</p><p className="mt-1 font-semibold">{employee.branchName}</p></div></div>
                    <div className="mt-4 flex gap-2">{canUseBranch(data.scopes.update, employee.branchId) && <button onClick={() => openEdit(employee)} className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 text-xs font-bold dark:border-white/10"><Edit3 className="size-3.5" />Edit</button>}{canUseBranch(data.scopes.delete, employee.branchId) && <button onClick={() => setDeletingEmployee(employee)} className="grid size-9 place-items-center rounded-xl border border-slate-200 text-rose-500 dark:border-white/10"><Trash2 className="size-3.5" /></button>}</div>
                  </div>
                ))}
              </div>
            </>
          )}

          {data && data.pagination.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-slate-200 px-5 py-4 text-xs dark:border-white/10">
              <p className="text-slate-500">Page {data.pagination.page} of {data.pagination.totalPages}</p>
              <div className="flex gap-2"><button disabled={page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))} className="grid size-9 place-items-center rounded-xl border border-slate-200 disabled:opacity-30 dark:border-white/10"><ChevronLeft className="size-4" /></button><button disabled={page >= data.pagination.totalPages || loading} onClick={() => setPage((current) => current + 1)} className="grid size-9 place-items-center rounded-xl border border-slate-200 disabled:opacity-30 dark:border-white/10"><ChevronRight className="size-4" /></button></div>
            </div>
          )}
        </section>
      </div>

      <AnimatePresence>
        {modalOpen && data && (
          <EmployeeModal
            key={editingEmployee?.id ?? "new"}
            employee={editingEmployee}
            branches={data.branches}
            scope={editingEmployee ? data.scopes.update : data.scopes.create}
            salaryScope={data.scopes.salary}
            saving={saving}
            onClose={() => !saving && setModalOpen(false)}
            onSave={saveEmployee}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {deletingEmployee && (
          <motion.div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/60 p-4 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 10, opacity: 0 }} className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-slate-950">
              <div className="grid size-12 place-items-center rounded-2xl bg-rose-50 text-rose-600 dark:bg-rose-400/10 dark:text-rose-300"><AlertTriangle className="size-5" /></div>
              <h2 className="mt-5 text-xl font-bold">Deactivate employee?</h2>
              <p className="mt-2 text-sm leading-6 text-slate-500 dark:text-slate-400">{deletingEmployee.firstName} {deletingEmployee.lastName} will disappear from the active employee directory. Existing audit and payroll history will remain.</p>
              <div className="mt-6 flex justify-end gap-3"><button disabled={saving} onClick={() => setDeletingEmployee(null)} className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-bold dark:border-white/10">Cancel</button><button disabled={saving} onClick={() => void deactivateEmployee()} className="inline-flex h-11 items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-bold text-white disabled:opacity-60">{saving && <LoaderCircle className="size-4 animate-spin" />}Deactivate</button></div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
