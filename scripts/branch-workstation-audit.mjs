import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function read(relative) {
  return readFileSync(resolve(process.cwd(), relative), "utf8");
}

function requireText(text, value, label) {
  if (!text.includes(value)) throw new Error(`Branch Workstation audit failed: ${label}`);
}

const panel = read("src/app/stock-scan/branch-attendance-status.tsx");
const scanner = read("src/app/stock-scan/stock-scan-client.tsx");
const route = read("src/app/api/stock-scan/route.ts");
const station = read("visiontime-branch-workstation/pi-branch-workstation/visiontime_branch_station.py");
const cache = read("visiontime-branch-workstation/pi-branch-workstation/visiontime_smart_cache.py");
const installer = read("visiontime-branch-workstation/pi-branch-workstation/install-visiontime-branch-workstation.sh");

requireText(panel, 'const LOCAL_STATION_API = "http://127.0.0.1:8787/api/branch-station"', "local-only station endpoint is missing");
requireText(panel, "No camera preview", "no-preview assurance is missing from Stock Scanner");
requireText(panel, "confirmationFrames", "three-frame station status is missing");
requireText(panel, "canManage", "manager-only local controls are not gated in the client");
if (panel.includes("preview.jpg") || panel.includes("<img")) {
  throw new Error("Branch Workstation audit failed: the Stock Scanner panel must not request or render webcam frames");
}
requireText(scanner, "BranchAttendanceStatus", "Stock Scanner does not render the station panel");
requireText(scanner, "branchStationManage", "Stock Scanner does not pass manager capability to the station panel");
requireText(route, "branchStationManage", "Stock Scanner API does not gate station controls by branch camera permission");
requireText(station, '"mode": "USB_ONLY"', "Pi runtime is not marked USB-only");
requireText(station, 'STATION_VERSION = "1.0.2"', "Pi Branch Workstation version is not current");
requireText(station, '"previewEnabled"] = False', "Pi runtime does not explicitly disable preview");
requireText(station, "CCTV fallback is disabled", "Pi runtime does not report the safe no-fallback state");
if (station.includes("self.state.capture_for") || station.includes("stream_candidates(") || station.includes("mediamtx")) {
  throw new Error("Branch Workstation audit failed: the USB-only attendance runtime contains a CCTV/RTSP fallback path");
}
requireText(installer, "install_smart_config_cache(state)", "Smart Cache is not installed before the branch workstation runtime");
requireText(cache, "raw enrollment photos", "Smart Cache must not store raw biometric samples");
requireText(cache, "recognition-config-cache.json", "Smart Cache local file is missing");
requireText(cache, "0o600", "Smart Cache local file is not private");

console.log("Branch Workstation audit passed: Stock Scanner uses status-only USB attendance with a private local config cache.");
