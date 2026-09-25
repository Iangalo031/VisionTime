import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function read(relative) {
  return readFileSync(resolve(process.cwd(), relative), "utf8");
}

function requireText(text, value, label) {
  if (!text.includes(value)) throw new Error(`Smart Cache audit failed: ${label}`);
}

const edge = read("visiontime-edge/visiontime-edge.mjs");
const edgeIgnore = read("visiontime-edge/.gitignore");
const recognition = read("visiontime-recognition/recognition_service.py");
const workstationInstaller = read("visiontime-branch-workstation/pi-branch-workstation/install-visiontime-branch-workstation.sh");
const cacheModule = read("visiontime-branch-workstation/pi-branch-workstation/visiontime_smart_cache.py");
const privateCache = read("src/lib/private-response-cache.ts");
const attendance = read("src/app/attendance/attendance-client.tsx");
const enrollment = read("src/app/face-enrollment/face-enrollment-client.tsx");
const cameras = read("src/app/cameras/cameras-client.tsx");
const dashboardClient = read("src/app/dashboard/dashboard-client.tsx");
const dashboard = read("src/app/api/dashboard/summary/route.ts");
const dashboardDetails = read("src/app/api/dashboard/details/route.ts");
const inventoryClient = read("src/app/inventory/inventory-client.tsx");
const inventory = read("src/app/api/inventory/route.ts");
const attendanceRoute = read("src/app/api/attendance/route.ts");
const camerasRoute = read("src/app/api/cameras/route.ts");
const enrollmentRoute = read("src/app/api/face-enrollment/route.ts");
const edgeConfigRoute = read("src/app/api/edge/config/route.ts");
const recognitionConfigRoute = read("src/app/api/edge/recognition/config/route.ts");

for (const [value, label] of [
  ['VISIONTIME_EDGE_HEARTBEAT_SECONDS", 300', "five-minute edge heartbeat default is missing"],
  ['VISIONTIME_EDGE_HEALTH_SECONDS", 300', "five-minute local health default is missing"],
  ['VISIONTIME_EDGE_CONFIG_REFRESH_SECONDS", 900', "fifteen-minute edge config refresh is missing"],
  ['VISIONTIME_EDGE_STATUS_SECONDS", 1_800', "thirty-minute edge status interval is missing"],
  ["writeConfigCache", "edge config cache write is missing"],
  ["Camera health is unchanged; cloud status report deferred.", "unchanged camera-status suppression is missing"],
]) {
  requireText(edge, value, label);
}
requireText(edgeIgnore, "data/", "private edge cache directory is not ignored");
if (edge.includes("setInterval(() => void safeCycle(), 30_000)")) {
  throw new Error("Smart Cache audit failed: legacy 30-second combined edge cycle remains");
}

requireText(recognition, 'VISIONTIME_CONFIG_REFRESH_SECONDS", "900"', "fifteen-minute recognition config default is missing");
requireText(recognition, 'VISIONTIME_QUEUE_RETRY_SECONDS", "15"', "offline queue retry must remain fast");
for (const [value, label] of [
  ["visiontime_smart_cache.py", "Pi installer does not install Smart Cache"],
  ['Environment="VISIONTIME_CONFIG_REFRESH_SECONDS=900"', "Pi config interval is not fifteen minutes"],
  ['Environment="VISIONTIME_CONFIG_CACHE_MAX_STALE_SECONDS=86400"', "Pi offline cache retention is missing"],
  ["install_smart_config_cache(state)", "Pi Smart Cache hook is missing"],
]) {
  requireText(workstationInstaller, value, label);
}
for (const [value, label] of [
  ["raw enrollment photos", "Smart Cache privacy boundary is undocumented"],
  ["os.chmod(temporary, 0o600)", "Smart Cache file permission is missing"],
  ["os.chmod(directory, 0o700)", "Smart Cache directory permission is missing"],
  ["force_remote", "enrollment-triggered forced refresh is missing"],
]) {
  requireText(cacheModule, value, label);
}

for (const [name, source] of [
  ["Attendance", attendance],
  ["Face Enrollment", enrollment],
  ["Cameras", cameras],
]) {
  requireText(source, 'cache: force ? "no-store" : "default"', `${name} does not use the private browser cache`);
  requireText(source, "visibilitychange", `${name} does not refresh safely after returning to the tab`);
  if (source.includes("setInterval(")) {
    throw new Error(`Smart Cache audit failed: ${name} still has permanent browser polling`);
  }
}
requireText(dashboardClient, 'cache: "default"', "dashboard does not use the private browser cache");

requireText(privateCache, "private, max-age=", "private browser cache header is missing");
requireText(privateCache, '"Vary": "Cookie, Authorization"', "private cache is not credential-varying");
for (const [name, source, seconds] of [
  ["Dashboard", dashboard, 20],
  ["Attendance", attendanceRoute, 30],
  ["Cameras", camerasRoute, 120],
  ["Face enrollment", enrollmentRoute, 60],
]) {
  requireText(source, "privateResponseCache", `${name} route has no private cache policy`);
  requireText(source, `privateResponseCache(${seconds})`, `${name} route cache lifetime is incorrect`);
  requireText(source, "generatedAt", `${name} route does not identify generated data`);
}
requireText(inventory, "privateResponseCache(300)", "Inventory route cache lifetime is not five minutes");
requireText(inventoryClient, "const inventoryCacheFreshForMs = 300_000", "Inventory client cache lifetime is not five minutes");
if (inventoryClient.includes("const inventoryCacheFreshForMs = 15_000")) {
  throw new Error("Smart Cache audit failed: legacy fifteen-second Inventory cache remains");
}
for (const [name, source] of [
  ["edge configuration", edgeConfigRoute],
  ["recognition configuration", recognitionConfigRoute],
]) {
  requireText(source, "no-store, private", `${name} must not be browser/CDN cached`);
  if (source.includes("privateResponseCache")) {
    throw new Error(`Smart Cache audit failed: protected ${name} incorrectly uses a browser cache helper`);
  }
}

requireText(dashboard, "loadDashboardCore", "dashboard does not use the lightweight core summary query");
requireText(dashboardDetails, "loadDashboardDetails", "dashboard details are not deferred behind a secondary request");
if (dashboard.includes("loadDashboardDetails")) {
  throw new Error("Smart Cache audit failed: dashboard core still blocks on secondary workstation details");
}

console.log("Smart Cache audit passed: browser cache is private, protected config remains local, and attendance event sync stays immediate.");
