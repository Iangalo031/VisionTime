/**
 * Per-agent Cloudflare Tunnel provisioning for VisionTime Agent v3.
 *
 * Credentials for the tunnel are returned only to the authenticated installer
 * and are never stored in Postgres. The agent protects them with Windows DPAPI.
 * When the Cloudflare environment is not configured, setup still succeeds.
 * The local Agent then starts its own temporary no-domain HLS relay instead
 * of exposing a LAN address.
 */

type CloudflareResult<T> = {
  success: boolean;
  errors?: Array<{ message?: string }>;
  result?: T;
};

type Tunnel = { id: string; name: string };

export type AgentTunnel = {
  id: string;
  provider: "cloudflare";
  token: string;
  publicBaseUrl: string;
};

function config() {
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const zoneId = process.env.CLOUDFLARE_ZONE_ID?.trim();
  const baseDomain = process.env.VISIONTIME_CAMERA_BASE_DOMAIN?.trim().toLowerCase();
  if (!apiToken || !accountId || !zoneId || !baseDomain) return null;
  if (!/^[a-z0-9.-]+$/.test(baseDomain) || baseDomain.includes("..")) return null;
  return { apiToken, accountId, zoneId, baseDomain };
}

async function cloudflare<T>(
  path: string,
  init: RequestInit,
  apiToken: string,
): Promise<T> {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiToken}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({})) as CloudflareResult<T>;
  if (!response.ok || !body.success || !body.result) {
    const message = body.errors?.[0]?.message || `Cloudflare request failed (${response.status}).`;
    throw new Error(message.slice(0, 300));
  }
  return body.result;
}

function hostFor(agentId: string, baseDomain: string) {
  // UUID dashes are valid in a hostname. The fixed prefix keeps it clear that
  // this is a non-interactive, managed workstation endpoint.
  return `vt-${agentId}.${baseDomain}`;
}

export async function provisionAgentTunnel(agentId: string, existingTunnelId?: string | null): Promise<AgentTunnel | null> {
  const values = config();
  if (!values) return null;
  const hostname = hostFor(agentId, values.baseDomain);
  const tunnel = existingTunnelId
    ? { id: existingTunnelId, name: `visiontime-${agentId}` }
    : await cloudflare<Tunnel>(
      `/accounts/${values.accountId}/cfd_tunnel`,
      {
        method: "POST",
        body: JSON.stringify({ name: `visiontime-${agentId}`, config_src: "cloudflare" }),
      },
      values.apiToken,
    );

  try {
    await cloudflare<Record<string, unknown>>(
      `/accounts/${values.accountId}/cfd_tunnel/${tunnel.id}/configurations`,
      {
        method: "PUT",
        body: JSON.stringify({
          config: {
            ingress: [
              // VisionTime Agent v3 isolates its managed HLS server from
              // any previous/manual MediaMTX install on the branch PC.
              { hostname, service: "http://127.0.0.1:18888" },
              { service: "http_status:404" },
            ],
          },
        }),
      },
      values.apiToken,
    );
    await cloudflare<Record<string, unknown>>(
      `/zones/${values.zoneId}/dns_records`,
      {
        method: "POST",
        body: JSON.stringify({
          type: "CNAME",
          name: hostname,
          content: `${tunnel.id}.cfargotunnel.com`,
          proxied: true,
          comment: `VisionTime Agent ${agentId}`,
        }),
      },
      values.apiToken,
    );
  } catch (error) {
    // DNS can already exist after a safe reprovision. Keep the tunnel usable;
    // the endpoint URL is deterministic and Cloudflare's error is not a reason
    // to return camera credentials or fall back to an unsafe LAN URL.
    const message = error instanceof Error ? error.message : "Cloudflare configuration failed.";
    if (!/already exists|duplicate|record/i.test(message)) throw error;
  }

  const token = await cloudflare<string>(
    `/accounts/${values.accountId}/cfd_tunnel/${tunnel.id}/token`,
    { method: "GET" },
    values.apiToken,
  );
  return { id: tunnel.id, provider: "cloudflare", token, publicBaseUrl: `https://${hostname}` };
}
