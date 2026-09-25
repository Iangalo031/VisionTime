import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const required = [
  "src/lib/inventory.ts",
  "src/app/api/inventory/route.ts",
  "src/app/api/inventory/scan/route.ts",
  "src/app/api/inventory/import/route.ts",
  "src/app/inventory/page.tsx",
  "src/app/inventory/inventory-client.tsx",
  "src/app/dashboard/dashboard-client.tsx",
  "VisionTime_Inventory_Module.sql",
];
const failures = [];

function read(path) {
  const absolute = resolve(process.cwd(), path);
  if (!existsSync(absolute)) { failures.push(`Missing ${path}`); return ""; }
  return readFileSync(absolute, "utf8");
}

const files = Object.fromEntries(required.map((path) => [path, read(path)]));
const api = files["src/app/api/inventory/route.ts"];
const scan = files["src/app/api/inventory/scan/route.ts"];
const importer = files["src/app/api/inventory/import/route.ts"];
const page = files["src/app/inventory/page.tsx"];
const client = files["src/app/inventory/inventory-client.tsx"];
const dashboard = files["src/app/dashboard/dashboard-client.tsx"];
const sql = files["VisionTime_Inventory_Module.sql"];

const checks = [
  [api.includes("auth.api.getSession") && scan.includes("auth.api.getSession") && importer.includes("auth.api.getSession"), "Inventory APIs lack session authentication."],
  [(api.includes("getTenantContext") || api.includes("getTenantAuthorizationContext")) && scan.includes("getTenantContext") && importer.includes("getTenantContext"), "Inventory APIs lack tenant context."],
  [api.includes("canAccessBranch") && scan.includes("canAccessBranch"), "Inventory APIs lack branch-scope authorization."],
  [api.includes("company_id = $1") && scan.includes("company_id = $1") && importer.includes("company_id = $1"), "Inventory queries are not explicitly company-scoped."],
  [api.includes("consumeRateLimit") && scan.includes("consumeRateLimit") && importer.includes("consumeRateLimit"), "Inventory APIs lack durable rate limiting."],
  [api.includes("INSERT INTO audit_logs") && importer.includes("INSERT INTO audit_logs"), "Inventory writes or imports lack audit logging."],
  [api.includes("CREATE_LOW_STOCK_ORDER") && api.includes("RECEIVE_ORDER"), "Suggested-order or receive-order workflow is missing."],
  [importer.includes('client.query("BEGIN")') && importer.includes('client.query("ROLLBACK")'), "CSV import is not atomic."],
  [client.includes('window.addEventListener("keydown"') && client.includes('event.key === "Enter"') && client.includes("scannerLastKey"), "Automatic keyboard-wedge barcode detection is missing."],
  [client.includes("Opening stock is applied only") && client.includes("Download template"), "CSV safety guidance or template is missing."],
  [page.includes('authorization["inventory.view"]'), "Inventory page lacks server authorization."],
  [dashboard.includes('href: "/inventory"'), "Dashboard Inventory navigation is not active."],
  [sql.includes("inventory_items") && sql.includes("inventory_branch_stocks") && sql.includes("inventory_purchase_orders"), "Inventory database tables are missing."],
  [sql.includes("inventory_movements_append_only"), "Append-only stock movement protection is missing."],
  [["inventory.view", "inventory.manage", "inventory.import", "inventory.order"].every((code) => sql.includes(code)), "Inventory permissions are incomplete."],
];

for (const [passed, message] of checks) if (!passed) failures.push(message);

if (failures.length) {
  console.error("VisionTime Inventory module audit: FAILED");
  for (const failure of failures) console.error(`  [FAIL] ${failure}`);
  process.exit(1);
}

console.log("VisionTime Inventory module audit: PASSED");
console.log("  [PASS] Tenant, company, branch, permission, rate-limit, and audit controls found.");
console.log("  [PASS] Barcode scan, CSV import, low-stock suggestions, and purchase-order workflow found.");
console.log("  [PASS] Append-only movements and transaction-safe stock updates found.");
