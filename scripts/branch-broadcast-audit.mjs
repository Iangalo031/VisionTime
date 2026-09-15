import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const required = [
  "src/lib/branch-broadcast.ts",
  "src/app/api/branch-broadcast/token/route.ts",
  "src/app/api/branch-broadcast/events/route.ts",
  "src/app/inventory/branch-broadcast-control.tsx",
  "src/app/stock-scan/branch-broadcast-listener.tsx",
  "src/app/inventory/inventory-client.tsx",
  "src/app/stock-scan/stock-scan-client.tsx",
  "VisionTime_Branch_Broadcast.env.example.txt",
];
const failures = [];
function read(path) {
  const absolute = resolve(process.cwd(), path);
  if (!existsSync(absolute)) { failures.push(`Missing ${path}`); return ""; }
  return readFileSync(absolute, "utf8");
}
const files = Object.fromEntries(required.map((path) => [path, read(path)]));
const lib = files["src/lib/branch-broadcast.ts"];
const token = files["src/app/api/branch-broadcast/token/route.ts"];
const events = files["src/app/api/branch-broadcast/events/route.ts"];
const admin = files["src/app/inventory/branch-broadcast-control.tsx"];
const listener = files["src/app/stock-scan/branch-broadcast-listener.tsx"];
const inventory = files["src/app/inventory/inventory-client.tsx"];
const scanner = files["src/app/stock-scan/stock-scan-client.tsx"];

const checks = [
  [lib.includes("companyId}:${branchId}") && lib.includes('createHash("sha256")'), "Room names are not company-and-branch isolated."],
  [lib.includes('role: "broadcaster" | "listener"') && lib.includes("canPublish: input.role === \"broadcaster\"") && lib.includes("canSubscribe: input.role === \"listener\""), "Publish/subscribe token grants are not separated."],
  [lib.includes('ttl: "10m"') && lib.includes("LIVEKIT_API_SECRET") && !lib.includes("NEXT_PUBLIC_LIVEKIT_API_SECRET"), "Short-lived server-only credentials are missing."],
  [token.includes("auth.api.getSession") && token.includes("getTenantContext") && token.includes("consumeRateLimit"), "Broadcast tokens lack authentication, tenant, or rate-limit checks."],
  [token.includes('authorization["inventory.manage"]') && token.includes("canAccessBranch") && token.includes("body.branchId"), "Broadcaster branch authorization is missing."],
  [token.includes("JOIN employees") && token.includes('e.branch_id::text AS "branchId"') && token.includes('authorization["inventory.consume"]'), "Listener branch is not derived securely from the employee record."],
  [events.includes("INSERT INTO audit_logs") && events.includes("broadcast.branch_started") && events.includes("broadcast.branch_stopped"), "Broadcast audit logging is missing."],
  [admin.includes("setMicrophoneEnabled(true)") && admin.includes("onPointerDown") && admin.includes("onPointerUp"), "Admin push-to-talk controls are incomplete."],
  [listener.includes("RoomEvent.TrackSubscribed") && listener.includes("room.startAudio()") && listener.includes("Enable sound"), "Employee announcement listener or browser audio unlock is missing."],
  [inventory.includes("BranchBroadcastControl") && scanner.includes("BranchBroadcastListener"), "Broadcast controls are not mounted in Inventory and Stock Scanner."],
];
for (const [passed, message] of checks) if (!passed) failures.push(message);
if (failures.length) {
  console.error("VisionTime Branch Live Broadcast audit: FAILED");
  for (const failure of failures) console.error(`  [FAIL] ${failure}`);
  process.exit(1);
}
console.log("VisionTime Branch Live Broadcast audit: PASSED");
console.log("  [PASS] Company and branch isolated rooms found.");
console.log("  [PASS] Publish-only admin and listen-only employee grants found.");
console.log("  [PASS] Push-to-talk UI, browser audio unlock, rate limits, and audit logs found.");
