import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const VERSION = "phase5-smart-cache-1.0.0";
const directory = dirname(fileURLToPath(import.meta.url));

function loadEnvFile() {
  const path = join(directory, ".env.edge");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim().replace(/^['"]|['"]$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

loadEnvFile();

const appUrl = (process.env.VISIONTIME_APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
const token = process.env.VISIONTIME_AGENT_TOKEN ?? "";
const ffprobePath = process.env.VISIONTIME_FFPROBE_PATH ?? "ffprobe";

function intervalMs(name, fallbackSeconds, minimumSeconds) {
  const configured = Number(process.env[name] ?? fallbackSeconds);
  if (!Number.isFinite(configured) || configured <= 0) {
    console.warn(`[edge] ${name} is invalid; using ${fallbackSeconds} seconds.`);
    return fallbackSeconds * 1_000;
  }
  return Math.max(minimumSeconds, Math.floor(configured)) * 1_000;
}

// Smart Cache Mode: prove locally that cameras work every five minutes, while
// downloading protected config much less frequently and publishing unchanged
// health only as a periodic confirmation. All configuration remains on the
// workstation's local disk; it is never sent to a cache/CDN.
const heartbeatIntervalMs = intervalMs("VISIONTIME_EDGE_HEARTBEAT_SECONDS", 300, 60);
const healthIntervalMs = intervalMs("VISIONTIME_EDGE_HEALTH_SECONDS", 300, 60);
const configRefreshIntervalMs = intervalMs("VISIONTIME_EDGE_CONFIG_REFRESH_SECONDS", 900, 300);
const statusIntervalMs = intervalMs("VISIONTIME_EDGE_STATUS_SECONDS", 1_800, 300);
const maxConfigStaleMs = intervalMs("VISIONTIME_EDGE_CONFIG_CACHE_MAX_STALE_SECONDS", 86_400, 300);
const configuredCachePath = process.env.VISIONTIME_EDGE_CONFIG_CACHE_PATH ?? "data/edge-config-cache.json";
const configCachePath = resolve(directory, configuredCachePath);

if (!/^vta_[A-Za-z0-9_-]{40,60}$/.test(token)) {
  throw new Error("VISIONTIME_AGENT_TOKEN is missing or invalid in .env.edge");
}

const target = new URL(appUrl);
if (target.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(target.hostname)) {
  throw new Error("VISIONTIME_APP_URL must use HTTPS outside localhost.");
}

async function api(path, options = {}) {
  const response = await fetch(`${appUrl}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers ?? {}),
    },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message ?? `VisionTime API returned ${response.status}`);
  return body;
}

function isEdgeConfig(value) {
  return Boolean(value && typeof value === "object" && Array.isArray(value.cameras));
}

function readConfigCache() {
  try {
    const record = JSON.parse(readFileSync(configCachePath, "utf8"));
    if (!Number.isFinite(record.savedAt) || !isEdgeConfig(record.config)) {
      throw new Error("cache record is incomplete");
    }
    return { savedAt: record.savedAt, config: record.config };
  } catch (caught) {
    if (existsSync(configCachePath)) {
      const message = caught instanceof Error ? caught.message : "unknown cache error";
      console.warn(`[edge] Ignoring invalid local config cache: ${message}`);
    }
    return null;
  }
}

function writeConfigCache(record) {
  const cacheDirectory = dirname(configCachePath);
  mkdirSync(cacheDirectory, { recursive: true, mode: 0o700 });
  const temporaryPath = `${configCachePath}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, JSON.stringify(record), { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(temporaryPath, 0o600);
  } catch {
    // The write still works on filesystems that do not support POSIX modes.
  }
  renameSync(temporaryPath, configCachePath);
  try {
    chmodSync(configCachePath, 0o600);
  } catch {
    // See the note above. Do not fail camera attendance because chmod is absent.
  }
}

let cachedConfig = readConfigCache();
let lastConfigAttemptAt = cachedConfig?.savedAt ?? 0;
let lastStatusSentAt = 0;
let lastStatusSignature = "";

function cacheStillUsable(now) {
  return Boolean(cachedConfig && now - cachedConfig.savedAt <= maxConfigStaleMs);
}

async function getConfig() {
  const now = Date.now();
  if (cachedConfig && now - lastConfigAttemptAt < configRefreshIntervalMs) {
    return cachedConfig.config;
  }

  lastConfigAttemptAt = now;
  try {
    const config = await api("/api/edge/config");
    if (!isEdgeConfig(config)) throw new Error("VisionTime edge configuration is invalid");
    cachedConfig = { savedAt: Date.now(), config };
    lastConfigAttemptAt = cachedConfig.savedAt;
    writeConfigCache(cachedConfig);
    console.log(`[edge] Config refreshed locally; ${config.cameras.length} camera(s) assigned.`);
    return config;
  } catch (caught) {
    if (cacheStillUsable(now)) {
      const ageSeconds = Math.floor((now - cachedConfig.savedAt) / 1_000);
      console.warn(`[edge] Config refresh failed; using protected local cache (${ageSeconds}s old).`);
      return cachedConfig.config;
    }
    throw caught;
  }
}

function tcpCheck(hostname, port) {
  return new Promise((resolveCheck) => {
    const socket = createConnection({ host: hostname, port, timeout: 5_000 });
    const finish = (ok, detail) => {
      socket.destroy();
      resolveCheck({ ok, detail });
    };
    socket.once("connect", () => finish(true, "RTSP port reachable (TCP check)"));
    socket.once("timeout", () => finish(false, "RTSP port connection timed out"));
    socket.once("error", (error) => finish(false, `RTSP port unavailable: ${error.code ?? "connection error"}`));
  });
}

function ffprobeCheck(rtspUrl) {
  return new Promise((resolveCheck) => {
    let finished = false;
    const child = spawn(
      ffprobePath,
      [
        "-v", "error", "-rtsp_transport", "tcp", "-select_streams", "v:0",
        "-show_entries", "stream=codec_name,width,height", "-of", "json", rtspUrl,
      ],
      { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
    );
    let output = "";
    const done = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolveCheck(result);
    };
    child.stdout.on("data", (chunk) => { output += String(chunk).slice(0, 8_000); });
    child.once("error", (error) => done({ available: false, ok: false, detail: error.code === "ENOENT" ? "ffprobe not installed" : "ffprobe could not start" }));
    child.once("close", (code) => {
      if (code !== 0) return done({ available: true, ok: false, detail: "RTSP stream or credentials rejected" });
      try {
        const stream = JSON.parse(output).streams?.[0];
        done({ available: true, ok: Boolean(stream), detail: stream ? `RTSP verified: ${stream.codec_name ?? "video"} ${stream.width ?? "?"}x${stream.height ?? "?"}` : "No video stream found" });
      } catch { done({ available: true, ok: false, detail: "Invalid ffprobe response" }); }
    });
    const timer = setTimeout(() => { child.kill(); done({ available: true, ok: false, detail: "RTSP verification timed out" }); }, 10_000);
  });
}

async function checkCamera(camera) {
  const probe = await ffprobeCheck(camera.rtspUrl);
  const result = probe.available ? probe : await tcpCheck(camera.hostname, camera.port);
  return { id: camera.id, status: result.ok ? "ONLINE" : "ERROR", detail: result.detail };
}

function statusSignature(reports) {
  return JSON.stringify(reports.map((report) => [report.id, report.status, report.detail]));
}

async function runHealthCycle() {
  const config = await getConfig();
  const reports = [];
  for (const camera of config.cameras ?? []) {
    const report = await checkCamera(camera);
    reports.push(report);
    console.log(`[camera] ${camera.name}: ${report.status}`);
  }

  const now = Date.now();
  const signature = statusSignature(reports);
  const statusIsDue = now - lastStatusSentAt >= statusIntervalMs;
  if (signature === lastStatusSignature && !statusIsDue) {
    console.log("[edge] Camera health is unchanged; cloud status report deferred.");
    return;
  }

  await api("/api/edge/cameras/status", { method: "POST", body: JSON.stringify({ cameras: reports }) });
  lastStatusSignature = signature;
  lastStatusSentAt = now;
  console.log(`[edge] Camera health reported (${reports.length} camera(s)).`);
}

async function heartbeat(error = "") {
  await api("/api/edge/heartbeat", { method: "POST", body: JSON.stringify({ version: VERSION, error }) });
}

let heartbeatRunning = false;
async function safeHeartbeat(error = "") {
  if (heartbeatRunning) return;
  heartbeatRunning = true;
  try {
    await heartbeat(error);
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "Unknown edge error";
    console.error(`[edge] ${message}`);
  } finally {
    heartbeatRunning = false;
  }
}

let healthCycleRunning = false;
async function safeHealthCycle() {
  if (healthCycleRunning) return;
  healthCycleRunning = true;
  try {
    await runHealthCycle();
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "Unknown edge error";
    console.error(`[edge] ${message}`);
    // Surface a real failure promptly, but do not add any config/camera retry
    // loop; the next local health cycle will retry at its normal cadence.
    await safeHeartbeat(message);
  } finally {
    healthCycleRunning = false;
  }
}

console.log(`[edge] VisionTime ${VERSION} connecting to ${target.origin}`);
console.log(
  `[edge] smart cache: heartbeat ${heartbeatIntervalMs / 1_000}s; local health ${healthIntervalMs / 1_000}s; config download ≤ every ${configRefreshIntervalMs / 1_000}s; status post on change or every ${statusIntervalMs / 1_000}s.`,
);
if (cachedConfig) console.log("[edge] Protected local edge configuration cache loaded.");
await safeHeartbeat();
await safeHealthCycle();
setInterval(() => void safeHeartbeat(), heartbeatIntervalMs);
setInterval(() => void safeHealthCycle(), healthIntervalMs);
