import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";
import PayslipActions from "./payslip-print";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function money(value: number, currency: string) {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency, minimumFractionDigits: 2 }).format(value || 0);
}
function dateLabel(value: string) {
  return new Intl.DateTimeFormat("en-PH", { month: "long", day: "numeric", year: "numeric" }).format(new Date(`${value}T00:00:00Z`));
}

export default async function PayslipPage({ params }: { params: Promise<{ periodId: string; recordId: string }> }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/login");
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) redirect("/onboarding");
  const authorization = await getAuthorizationMap(tenant);
  const viewScope = authorization["payroll.view"];
  if (!viewScope) redirect("/dashboard?denied=payroll");
  const { periodId, recordId } = await params;
  if (!uuidPattern.test(periodId) || !uuidPattern.test(recordId)) notFound();

  const result = await pool.query<{
    recordId: string; branchId: string; companyName: string; companyAddress: string | null;
    employeeName: string; employeeNumber: string; position: string; branchName: string;
    periodName: string; periodStart: string; periodEnd: string; payDate: string; status: string;
    salaryType: string; daysWorked: number; paidLeaveDays: number; hoursWorked: number; overtimeHours: number;
    lateMinutes: number; undertimeMinutes: number; absentDays: number; basicPay: number; grossPay: number;
    totalDeductions: number; netPay: number; createdAt: string;
  }>(
    `SELECT pr.id::text AS "recordId", pr.branch_id::text AS "branchId",
            c.name AS "companyName", c.address AS "companyAddress",
            concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName",
            e.employee_number AS "employeeNumber", e.position, b.name AS "branchName",
            pp.name AS "periodName", pp.period_start::text AS "periodStart",
            pp.period_end::text AS "periodEnd", pp.pay_date::text AS "payDate", pp.status,
            sh.salary_type AS "salaryType", pr.days_worked::float8 AS "daysWorked",
            pr.paid_leave_days::float8 AS "paidLeaveDays", pr.hours_worked::float8 AS "hoursWorked",
            pr.overtime_hours::float8 AS "overtimeHours", pr.late_minutes AS "lateMinutes",
            pr.undertime_minutes AS "undertimeMinutes", pr.absent_days::float8 AS "absentDays",
            pr.basic_pay::float8 AS "basicPay", pr.gross_pay::float8 AS "grossPay",
            pr.total_deductions::float8 AS "totalDeductions", pr.net_pay::float8 AS "netPay",
            pr.created_at::text AS "createdAt"
     FROM payroll_records pr
     JOIN payroll_periods pp ON pp.company_id = pr.company_id AND pp.id = pr.payroll_period_id
     JOIN companies c ON c.id = pr.company_id
     JOIN employees e ON e.company_id = pr.company_id AND e.id = pr.employee_id
     JOIN branches b ON b.company_id = pr.company_id AND b.id = pr.branch_id
     JOIN salary_history sh ON sh.company_id = pr.company_id AND sh.id = pr.salary_history_id
     WHERE pr.company_id = $1 AND pr.payroll_period_id = $2 AND pr.id = $3`,
    [tenant.companyId, periodId, recordId],
  );
  const record = result.rows[0];
  if (!record || !canAccessBranch(viewScope, record.branchId)) notFound();
  const items = await pool.query<{ id: string; itemType: "EARNING" | "DEDUCTION"; description: string; quantity: number | null; rate: number | null; amount: number }>(
    `SELECT id::text AS id, item_type AS "itemType", description,
            quantity::float8 AS quantity, rate::float8 AS rate, amount::float8 AS amount
     FROM payroll_items WHERE company_id = $1 AND payroll_record_id = $2
     ORDER BY item_type DESC, sort_order, created_at`,
    [tenant.companyId, recordId],
  );
  const earnings = items.rows.filter((item) => item.itemType === "EARNING");
  const deductions = items.rows.filter((item) => item.itemType === "DEDUCTION");

  return <main className="min-h-screen bg-slate-100 px-4 py-6 text-slate-950 print:bg-white print:p-0">
    <div className="mx-auto mb-4 flex max-w-4xl items-center justify-between print:hidden"><div><p className="text-sm font-black">Payslip preview</p><p className="text-xs text-slate-500">Use Print / Save PDF for a downloadable copy.</p></div><PayslipActions /></div>
    <article className="mx-auto max-w-4xl rounded-3xl border border-slate-200 bg-white p-7 shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-6 print:shadow-none">
      <header className="flex flex-col justify-between gap-5 border-b-2 border-slate-950 pb-6 sm:flex-row sm:items-end"><div><p className="text-xs font-black uppercase tracking-[.2em] text-blue-600">VisionTime Payroll</p><h1 className="mt-2 text-3xl font-black tracking-[-.04em]">{record.companyName}</h1>{record.companyAddress && <p className="mt-1 text-sm text-slate-500">{record.companyAddress}</p>}</div><div className="sm:text-right"><p className="text-xs font-bold uppercase tracking-wider text-slate-400">Payslip</p><p className="mt-1 font-black">{record.periodName}</p><span className="mt-2 inline-block rounded-full bg-slate-100 px-3 py-1 text-[10px] font-black uppercase tracking-wider">{record.status.replaceAll("_", " ")}</span></div></header>
      <section className="grid gap-5 border-b border-slate-200 py-6 sm:grid-cols-2"><div><p className="text-xs font-bold uppercase tracking-wider text-slate-400">Employee</p><p className="mt-2 text-xl font-black">{record.employeeName}</p><p className="mt-1 text-sm text-slate-500">{record.employeeNumber} · {record.position}</p><p className="text-sm text-slate-500">{record.branchName}</p></div><div className="grid grid-cols-2 gap-4 sm:text-right"><div><p className="text-xs font-bold uppercase tracking-wider text-slate-400">Period</p><p className="mt-2 text-sm font-bold">{dateLabel(record.periodStart)}</p><p className="text-sm text-slate-500">to {dateLabel(record.periodEnd)}</p></div><div><p className="text-xs font-bold uppercase tracking-wider text-slate-400">Pay date</p><p className="mt-2 text-sm font-bold">{dateLabel(record.payDate)}</p><p className="text-sm text-slate-500">{record.salaryType.toLowerCase()} salary</p></div></div></section>
      <section className="grid grid-cols-2 gap-3 border-b border-slate-200 py-5 sm:grid-cols-4">{[["Days worked", record.daysWorked], ["Paid leave", record.paidLeaveDays], ["Regular hours", record.hoursWorked], ["Overtime hours", record.overtimeHours]].map(([label, value]) => <div key={String(label)} className="rounded-2xl bg-slate-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-lg font-black">{value}</p></div>)}</section>
      <section className="grid gap-8 py-6 md:grid-cols-2"><div><h2 className="text-xs font-black uppercase tracking-[.16em] text-slate-400">Earnings</h2><div className="mt-3 divide-y divide-slate-100">{earnings.map((item) => <div key={item.id} className="flex items-start justify-between gap-4 py-3"><div><p className="text-sm font-bold">{item.description}</p>{item.quantity !== null && <p className="text-xs text-slate-400">{item.quantity} × {item.rate === null ? "—" : money(item.rate, tenant.companyCurrency)}</p>}</div><p className="text-sm font-black">{money(item.amount, tenant.companyCurrency)}</p></div>)}</div><div className="mt-3 flex justify-between border-t-2 border-slate-900 pt-3 font-black"><span>Gross pay</span><span>{money(record.grossPay, tenant.companyCurrency)}</span></div></div><div><h2 className="text-xs font-black uppercase tracking-[.16em] text-slate-400">Deductions</h2><div className="mt-3 divide-y divide-slate-100">{deductions.length ? deductions.map((item) => <div key={item.id} className="flex items-start justify-between gap-4 py-3"><div><p className="text-sm font-bold">{item.description}</p>{item.quantity !== null && <p className="text-xs text-slate-400">{item.quantity} × {item.rate === null ? "—" : money(item.rate, tenant.companyCurrency)}</p>}</div><p className="text-sm font-black">{money(item.amount, tenant.companyCurrency)}</p></div>) : <p className="py-4 text-sm text-slate-400">No deductions recorded.</p>}</div><div className="mt-3 flex justify-between border-t-2 border-slate-900 pt-3 font-black"><span>Total deductions</span><span>{money(record.totalDeductions, tenant.companyCurrency)}</span></div></div></section>
      <section className="rounded-3xl bg-slate-950 p-6 text-white"><div className="flex items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-cyan-300">Net pay</p><p className="mt-2 text-sm text-slate-300">Gross less recorded deductions</p></div><p className="text-3xl font-black tracking-tight">{money(record.netPay, tenant.companyCurrency)}</p></div></section>
      <footer className="mt-8 grid gap-8 text-xs text-slate-500 sm:grid-cols-2"><div><p>Late: {record.lateMinutes} min · Undertime: {record.undertimeMinutes} min · Absence: {record.absentDays} day(s)</p><p className="mt-2">This payslip reflects the locked calculation snapshot and recorded adjustments for the selected period.</p></div><div className="sm:text-right"><p>Generated by VisionTime</p><p className="mt-2">Record ID: {record.recordId}</p></div></footer>
    </article>
  </main>;
}
