import { createHash } from "node:crypto";
import { AccessToken } from "livekit-server-sdk";

export class BroadcastConfigurationError extends Error {}

function configuration() {
  const url = process.env.LIVEKIT_URL?.trim() ?? "";
  const apiKey = process.env.LIVEKIT_API_KEY?.trim() ?? "";
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim() ?? "";
  if (!url || !apiKey || !apiSecret) {
    throw new BroadcastConfigurationError("Live branch broadcast is not configured yet.");
  }
  if (!/^wss:\/\//i.test(url)) {
    throw new BroadcastConfigurationError("LIVEKIT_URL must use a secure wss:// address.");
  }
  return { url, apiKey, apiSecret };
}

export function branchBroadcastRoom(companyId: string, branchId: string) {
  return `visiontime-${createHash("sha256").update(`${companyId}:${branchId}`).digest("hex").slice(0, 32)}`;
}

export async function createBranchBroadcastToken(input: {
  companyId: string;
  branchId: string;
  userId: string;
  displayName: string;
  role: "broadcaster" | "listener";
}) {
  const { url, apiKey, apiSecret } = configuration();
  const room = branchBroadcastRoom(input.companyId, input.branchId);
  // LiveKit limits participant identities to 64 characters. UUID-based tenant
  // and user IDs together exceed that limit, so use a stable opaque identity.
  const identity = `${input.role}-${createHash("sha256").update(`${input.companyId}:${input.userId}`).digest("hex").slice(0, 32)}`;
  const token = new AccessToken(apiKey, apiSecret, {
    identity,
    name: input.displayName,
    ttl: "10m",
    metadata: JSON.stringify({ role: input.role, branchId: input.branchId }),
  });
  token.addGrant({
    roomJoin: true,
    room,
    canPublish: input.role === "broadcaster",
    canSubscribe: input.role === "listener",
    canPublishData: false,
  });
  return { url, token: await token.toJwt(), expiresInSeconds: 600 };
}
