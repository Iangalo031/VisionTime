import { existsSync, readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const VERSION = "phase5-1.0.0";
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

function tcpCheck(hostname, port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: hostname, port, timeout: 5_000 });
    const finish = (ok, detail) => {
      socket.destroy();
      resolve({ ok, detail });
    };
    socket.once("connect", () => finish(true, "RTSP port reachable (TCP check)"));
    socket.once("timeout", () => finish(false, "RTSP port connection timed out"));
    socket.once("error", (error) => finish(false, `RTSP port unavailable: ${error.code ?? "connection error"}`));
  });
}

function ffprobeCheck(rtspUrl) {
  return new Promise((resolve) => {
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
      resolve(result);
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

async function runHealthCycle() {
  const config = await api("/api/edge/config");
  const reports = [];
  for (const camera of config.cameras ?? []) {
    const report = await checkCamera(camera);
    reports.push(report);
    console.log(`[camera] ${camera.name}: ${report.status}`);
  }
  await api("/api/edge/cameras/status", { method: "POST", body: JSON.stringify({ cameras: reports }) });
}

async function heartbeat(error = "") {
  await api("/api/edge/heartbeat", { method: "POST", body: JSON.stringify({ version: VERSION, error }) });
}

let cycleRunning = false;
async function safeCycle() {
  if (cycleRunning) return;
  cycleRunning = true;
  try {
    await heartbeat();
    await runHealthCycle();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown edge error";
    console.error(`[edge] ${message}`);
    await heartbeat(message).catch(() => undefined);
  } finally {
    cycleRunning = false;
  }
}

console.log(`[edge] VisionTime ${VERSION} connecting to ${target.origin}`);
await safeCycle();
setInterval(() => void safeCycle(), 30_000);
