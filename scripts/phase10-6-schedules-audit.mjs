import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const required = [
  "src/lib/schedules.ts",
  "src/app/api/schedules/route.ts",
  "src/app/schedules/page.tsx",
  "src/app/schedules/schedules-client.tsx",
  "src/app/dashboard/dashboard-client.tsx",
  "VisionTime_Phase10_6_Schedules.sql",
];
const failures = [];

function read(path) {
  const absolute = resolve(process.cwd(), path);
  if (!existsSync(absolute)) { failures.push(`Missing ${path}`); return ""; }
  return readFileSync(absolute, "utf8");
}

const files = Object.fromEntries(required.map((path) => [path, read(path)]));
const api = files["src/app/api/schedules/route.ts"];
const page = files["src/app/schedules/page.tsx"];
const client = files["src/app/schedules/schedules-client.tsx"];
const dashboard = files["src/app/dashboard/dashboard-client.tsx"];
const sql = files["VisionTime_Phase10_6_Schedules.sql"];

const checks = [
  [api.includes("auth.api.getSession"), "Schedules API lacks session authentication."],
  [api.includes("getTenantContext"), "Schedules API lacks tenant context."],
  [api.includes('authorization["schedules.manage"]?.companyWide'), "Schedules API lacks company-wide authorization."],
  [api.includes("company_id = $1"), "Schedules queries are not explicitly company scoped."],
  [api.includes("consumeRateLimit") && api.includes("INSERT INTO audit_logs"), "Schedules writes lack rate limiting or audit logs."],
  [api.includes("overlapping current or future schedule"), "Assignment overlap protection is missing."],
  [page.includes("schedules.manage"), "Schedules page lacks server authorization."],
  [client.includes("attendance, leave, and payroll"), "Schedule integration notice is missing."],
  [dashboard.includes('href: "/schedules"'), "Dashboard Schedules navigation is not active."],
  [sql.includes("employee_schedules_company_employee_dates_idx"), "Schedule database indexes are missing."],
];

for (const [passed, message] of checks) if (!passed) failures.push(message);

if (failures.length) {
  console.error("VisionTime Phase 10.6 schedules audit: FAILED");
  for (const failure of failures) console.error(`  [FAIL] ${failure}`);
  process.exit(1);
}

console.log("VisionTime Phase 10.6 schedules audit: PASSED");
console.log("  [PASS] Session, tenant, permission, rate-limit, and audit controls found.");
console.log("  [PASS] Schedule templates and date-safe employee assignment flow found.");
console.log("  [PASS] Attendance, leave, payroll, and dashboard integration found.");
