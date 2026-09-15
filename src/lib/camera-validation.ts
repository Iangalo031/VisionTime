export type CameraPayload = {
  branchId: string;
  edgeAgentId: string | null;
  name: string;
  location: string;
  deviceModel: string;
  protocol: "RTSP" | "ONVIF";
  hostname: string;
  port: number;
  streamPath: string;
  previewUrl: string;
  username: string;
  password: string;
  recognitionEnabled: boolean;
  attendanceEnabled: boolean;
};

type ParseResult =
  | { ok: true; data: CameraPayload }
  | { ok: false; message: string };

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function text(value: unknown, maximum: number) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

export function parseCameraPayload(value: unknown, credentialsRequired: boolean): ParseResult {
  if (typeof value !== "object" || value === null) {
    return { ok: false, message: "The camera form data is invalid." };
  }

  const body = value as Record<string, unknown>;
  const branchId = text(body.branchId, 36);
  const agentText = text(body.edgeAgentId, 36);
  const edgeAgentId = agentText || null;
  const name = text(body.name, 120);
  const location = text(body.location, 200);
  const deviceModel = text(body.deviceModel, 120);
  const protocol = text(body.protocol, 10).toUpperCase() as "RTSP" | "ONVIF";
  const hostname = text(body.hostname, 253);
  const port = Number(body.port);
  const streamPath = text(body.streamPath, 240);
  const previewUrl = text(body.previewUrl, 500);
  const username = text(body.username, 128);
  const password = typeof body.password === "string" ? body.password.slice(0, 256) : "";

  if (!uuidPattern.test(branchId)) {
    return { ok: false, message: "Select a valid branch." };
  }
  if (edgeAgentId && !uuidPattern.test(edgeAgentId)) {
    return { ok: false, message: "Select a valid edge agent." };
  }
  if (name.length < 2 || deviceModel.length < 2) {
    return { ok: false, message: "Camera name and model are required." };
  }
  if (protocol !== "RTSP" && protocol !== "ONVIF") {
    return { ok: false, message: "Select RTSP or ONVIF." };
  }
  if (!/^[A-Za-z0-9.-]+$/.test(hostname) || hostname.includes("..")) {
    return { ok: false, message: "Enter only the camera hostname or local IP address." };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, message: "Enter a valid camera port." };
  }
  if (!streamPath.startsWith("/") || streamPath.includes("@") || streamPath.includes("\\")) {
    return { ok: false, message: "Enter a valid stream path beginning with /." };
  }
  if ((credentialsRequired || username || password) && (!username || password.length < 1)) {
    return { ok: false, message: "Enter both the camera username and password." };
  }

  if (previewUrl) {
    try {
      const parsed = new URL(previewUrl);
      if (
        !["http:", "https:"].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password
      ) {
        throw new Error("unsafe preview URL");
      }
    } catch {
      return {
        ok: false,
        message: "Preview URL must be HTTP/HTTPS and must not contain credentials.",
      };
    }
  }

  return {
    ok: true,
    data: {
      branchId,
      edgeAgentId,
      name,
      location,
      deviceModel,
      protocol,
      hostname,
      port,
      streamPath,
      previewUrl,
      username,
      password,
      recognitionEnabled: body.recognitionEnabled !== false,
      attendanceEnabled: body.attendanceEnabled !== false,
    },
  };
}
