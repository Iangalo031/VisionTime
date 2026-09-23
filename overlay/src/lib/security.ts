import { createHash, createHmac, randomUUID } from "node:crypto";
import { pool } from "@/lib/postgres";

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  limit: number;
};

let cleanupCounter = 0;

function securitySecret() {
  const value = process.env.SECURITY_HASH_KEY ?? process.env.BETTER_AUTH_SECRET;
  if (!value || value.length < 32) {
    throw new Error("SECURITY_HASH_KEY or a strong BETTER_AUTH_SECRET is required.");
  }
  return value;
}

export function clientAddress(request: Request) {
  return (
    request.headers.get("x-nf-client-connection-ip") ??
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  ).slice(0, 120);
}

export function securityHash(...parts: string[]) {
  return createHmac("sha256", securitySecret()).update(parts.join("\u001f"), "utf8").digest("hex");
}

export function requestSecurityContext(request: Request) {
  const suppliedId = request.headers.get("x-request-id") ?? "";
  return {
    requestId: /^[a-zA-Z0-9_-]{8,80}$/.test(suppliedId) ? suppliedId : randomUUID(),
    ipHash: securityHash("audit-ip", clientAddress(request)),
  };
}

async function consumeRateLimitKey(
  keyHash: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  const result = await pool.query<{
    allowed: boolean;
    remaining: number;
    retryAfterSeconds: number;
  }>(
    `SELECT allowed, remaining,
            retry_after_seconds AS "retryAfterSeconds"
     FROM consume_security_rate_limit($1, $2, $3)`,
    [keyHash, limit, windowSeconds],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Security rate limiter did not return a result.");

  cleanupCounter += 1;
  if (cleanupCounter % 250 === 0) {
    void pool.query("SELECT cleanup_security_rate_limits()").catch(() => undefined);
  }
  return { ...row, limit };
}

export async function consumeRateLimit(input: {
  request: Request;
  companyId: string;
  subject?: string;
  policy: string;
  limit: number;
  windowSeconds: number;
}): Promise<RateLimitResult> {
  const keyHash = securityHash(
    "rate-limit",
    input.companyId,
    input.policy,
    input.subject ?? clientAddress(input.request),
  );
  return consumeRateLimitKey(keyHash, input.limit, input.windowSeconds);
}

/**
 * Rate-limit a request that has already passed edge-agent token
 * authentication.  It deliberately does not depend on SECURITY_HASH_KEY:
 * a workstation must still be able to report health while a deployment is
 * completing its browser-session security setup. The agent token is verified
 * before this function is called, and the database key contains no token or
 * personal data.
 */
export async function consumeEdgeAgentRateLimit(input: {
  companyId: string;
  agentId: string;
  policy: string;
  limit: number;
  windowSeconds: number;
}): Promise<RateLimitResult> {
  const keyHash = createHash("sha256")
    .update(["edge-agent-rate-limit", input.companyId, input.agentId, input.policy].join("\u001f"), "utf8")
    .digest("hex");
  return consumeRateLimitKey(keyHash, input.limit, input.windowSeconds);
}

export function rateLimitHeaders(result: RateLimitResult) {
  return {
    "Retry-After": String(result.retryAfterSeconds),
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
  };
}

const sensitiveKey = /(password|secret|token|credential|cipher|auth.?tag|private.?key|embedding|rtsp|connection.?string)/i;

export function redactAuditMetadata(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[TRUNCATED]";
  if (Array.isArray(value)) return value.slice(0, 30).map((item) => redactAuditMetadata(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 60).map(([key, item]) => [
      key,
      sensitiveKey.test(key) ? "[REDACTED]" : redactAuditMetadata(item, depth + 1),
    ]));
  }
  if (typeof value === "string") return value.slice(0, 500);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  return undefined;
}
