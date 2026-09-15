import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const required = [
  "src/app/api/inventory/employee-access/route.ts",
  "src/app/api/inventory/employee-activate/route.ts",
  "src/app/api/stock-scan/route.ts",
  "src/app/employee-activate/page.tsx",
  "src/app/employee-activate/employee-activate-client.tsx",
  "src/app/stock-scan/page.tsx",
  "src/app/stock-scan/stock-scan-client.tsx",
  "src/app/home/page.tsx",
  "VisionTime_Employee_Stock_Scanner.sql",
  "VisionTime_Employee_Scan_Void_Hotfix.sql",
];
const failures = [];
function read(path) {
  const absolute = resolve(process.cwd(), path);
  if (!existsSync(absolute)) { failures.push(`Missing ${path}`); return ""; }
  return readFileSync(absolute, "utf8");
}
const files = Object.fromEntries(required.map((path) => [path, read(path)]));
const access = files["src/app/api/inventory/employee-access/route.ts"];
const activate = files["src/app/api/inventory/employee-activate/route.ts"];
const scan = files["src/app/api/stock-scan/route.ts"];
const scanClient = files["src/app/stock-scan/stock-scan-client.tsx"];
const home = files["src/app/home/page.tsx"];
const sql = files["VisionTime_Employee_Stock_Scanner.sql"];
const voidSql = files["VisionTime_Employee_Scan_Void_Hotfix.sql"];

const checks = [
  [access.includes("auth.api.getSession") && access.includes('authorization["inventory.manage"]?.companyWide'), "Employee access administration lacks Owner-level authorization."],
  [access.includes("randomBytes(32)") && access.includes("securityHash") && access.includes("interval '24 hours'"), "Activation links are not strong, hashed, and short-lived."],
  [activate.includes("auth.api.getSession") && activate.includes("token_hash") && activate.includes("accepted_at IS NULL"), "Employee activation lacks signed-in one-time token validation."],
  [activate.includes("session.user.email.toLowerCase()") && activate.includes("row.email.toLowerCase()"), "Activation does not enforce the employee email."],
  [activate.includes("Inventory Scanner") && activate.includes("row.branchId"), "Activation does not assign the branch-scoped scanner role."],
  [scan.includes('authorization["inventory.consume"]') && scan.includes("u.employee_id"), "Stock scanner is not restricted to linked employees."],
  [scan.includes("e.branch_id") && scan.includes("canAccessBranch") && scan.includes("employee.branchId"), "Stock scanner does not derive and enforce the employee branch."],
  [scan.includes("quantity = body.quantity === undefined") && scan.includes("? 1 : parseQuantity"), "Default one-unit stock deduction is missing."],
  [scan.includes("800 milliseconds") && scan.includes("DUPLICATE_SCAN"), "Accidental duplicate scan suppression is missing."],
  [scan.includes("FOR UPDATE") && scan.includes('client.query("BEGIN")') && scan.includes("new_quantity"), "Stock deductions are not transaction-safe."],
  [scan.includes("INSERT INTO audit_logs") && scan.includes("inventory.employee_stock_consumed"), "Employee stock deductions lack audit logging."],
  [scan.includes("export async function PATCH") && scan.includes("VOID_REVERSAL") && scan.includes("reversal_of_movement_id"), "Safe stock-scan void API is missing."],
  [scan.includes("5 * 60_000") && scan.includes("m.created_by_user_id = $4") && scan.includes("employee.branchId"), "Void window or employee/branch ownership checks are missing."],
  [scan.includes("inventory.employee_scan_voided") && scan.includes('client.query("BEGIN")'), "Stock-scan void lacks a transactional audit entry."],
  [scanClient.includes('window.addEventListener("keydown"') && scanClient.includes('setQuantity("1")'), "Scanner UI lacks automatic detection or quantity reset."],
  [scanClient.includes("voidScan") && scanClient.includes("Void last scan") && scanClient.includes("entry.canVoid"), "Scanner UI lacks void controls."],
  [home.includes('authorization["inventory.consume"]') && home.includes('redirect("/stock-scan")'), "Employee login routing is missing."],
  [sql.includes("employee_id uuid") && sql.includes("inventory_employee_invites") && sql.includes("sync_inventory_scanner_branch"), "Employee linkage, invite storage, or branch-sync migration is missing."],
  [sql.includes("provision_inventory_scanner_role") && sql.includes("companies_provision_inventory_scanner_role"), "Future-company scanner role provisioning is missing."],
  [sql.includes("inventory.consume") && sql.includes("Inventory Scanner"), "Employee scanner role or permission is missing."],
  [voidSql.includes("reversal_of_movement_id") && voidSql.includes("inventory_movements_one_reversal_uidx") && voidSql.includes("VOID_REVERSAL"), "Void reversal migration is incomplete."],
];
for (const [passed, message] of checks) if (!passed) failures.push(message);
if (failures.length) {
  console.error("VisionTime Employee Stock Scanner audit: FAILED");
  for (const failure of failures) console.error(`  [FAIL] ${failure}`);
  process.exit(1);
}
console.log("VisionTime Employee Stock Scanner audit: PASSED");
console.log("  [PASS] One-time activation and employee-email linkage found.");
console.log("  [PASS] Employee branch lock and scanner-only routing found.");
console.log("  [PASS] Default-one deduction, duplicate suppression, transactions, and audit trail found.");
console.log("  [PASS] Five-minute, own-scan-only, one-time void reversal found.");
