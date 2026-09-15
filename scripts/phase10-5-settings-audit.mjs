import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const requiredFiles = [
  "src/lib/settings.ts",
  "src/app/api/settings/route.ts",
  "src/app/settings/page.tsx",
  "src/app/settings/settings-client.tsx",
  "src/app/dashboard/dashboard-client.tsx",
  "VisionTime_Phase10_5_Settings.sql",
];

const failures = [];

function read(relativePath) {
  try {
    return readFileSync(resolve(process.cwd(), relativePath), "utf8");
  } catch {
    failures.push(`Missing ${relativePath}`);
    return "";
  }
}

const contents = Object.fromEntries(requiredFiles.map((file) => [file, read(file)]));
const api = contents["src/app/api/settings/route.ts"];
const page = contents["src/app/settings/page.tsx"];
const client = contents["src/app/settings/settings-client.tsx"];
const dashboard = contents["src/app/dashboard/dashboard-client.tsx"];
const sql = contents["VisionTime_Phase10_5_Settings.sql"];

const checks = [
  [api.includes("auth.api.getSession"), "Settings API must authenticate every request."],
  [api.includes("getTenantContext"), "Settings API must resolve the active tenant."],
  [api.includes("settings.manage"), "Settings API must enforce settings.manage."],
  [api.includes("company_id = $1"), "Settings writes must be scoped by company_id."],
  [api.includes("consumeRateLimit"), "Settings API must use durable rate limiting."],
  [api.includes("INSERT INTO audit_logs"), "Settings changes must be audit logged."],
  [page.includes("settings.manage"), "Settings page must enforce settings.manage on the server."],
  [client.includes("Company Gmail") && client.includes("Roles and permissions"), "Settings control center is incomplete."],
  [dashboard.includes('href: "/settings"'), "Dashboard Settings navigation is not enabled."],
  [sql.includes("notification_settings") && sql.includes("settings.manage"), "Phase 10.5 SQL migration is incomplete."],
  [!api.includes("SELECT *"), "Settings API should use explicit database columns."],
];

for (const [passed, message] of checks) {
  if (!passed) failures.push(message);
}

if (failures.length) {
  console.error("VisionTime Phase 10.5 settings audit: FAILED");
  for (const failure of failures) console.error(`  [FAIL] ${failure}`);
  process.exitCode = 1;
} else {
  console.log("VisionTime Phase 10.5 settings audit: PASSED");
  console.log("  [PASS] Tenant authentication and settings.manage authorization found.");
  console.log("  [PASS] Company-scoped queries, rate limiting, and audit logging found.");
  console.log("  [PASS] Settings navigation, control center, and database migration found.");
}
