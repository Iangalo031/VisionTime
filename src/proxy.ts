import { NextRequest, NextResponse } from "next/server";

type MemoryBucket = { count: number; resetAt: number };
const buckets = new Map<string, MemoryBucket>();
let lastCleanup = Date.now();

const unsafeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function clientKey(request: NextRequest) {
  return (
    request.headers.get("x-nf-client-connection-ip") ??
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "local"
  ).slice(0, 120);
}

function policy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path.startsWith("/api/auth/")) return { name: "auth", limit: 30, seconds: 60 };
  if (path === "/api/reports/export") return { name: "export", limit: 20, seconds: 60 };
  if (path === "/api/company-email-settings") return { name: "email-settings", limit: 30, seconds: 300 };
  if (path.startsWith("/api/edge/")) return { name: "edge", limit: 900, seconds: 60 };
  if (unsafeMethods.has(request.method)) return { name: "write", limit: 120, seconds: 60 };
  return { name: "read", limit: 400, seconds: 60 };
}

function useMemoryLimit(request: NextRequest) {
  const selected = policy(request);
  const now = Date.now();
  const resetAt = now + selected.seconds * 1000;
  const key = `${selected.name}:${clientKey(request)}`;
  const current = buckets.get(key);
  const next = !current || current.resetAt <= now
    ? { count: 1, resetAt }
    : { count: current.count + 1, resetAt: current.resetAt };
  buckets.set(key, next);

  if (now - lastCleanup > 5 * 60_000 || buckets.size > 10_000) {
    for (const [bucketKey, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(bucketKey);
    lastCleanup = now;
  }
  return {
    allowed: next.count <= selected.limit,
    limit: selected.limit,
    remaining: Math.max(0, selected.limit - next.count),
    retryAfter: Math.max(1, Math.ceil((next.resetAt - now) / 1000)),
  };
}

function sameOriginMutation(request: NextRequest) {
  if (!unsafeMethods.has(request.method) || !request.nextUrl.pathname.startsWith("/api/")) return true;
  if (request.nextUrl.pathname.startsWith("/api/auth/") || request.nextUrl.pathname.startsWith("/api/edge/")) return true;

  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && !new Set(["same-origin", "same-site", "none"]).has(fetchSite)) return false;
  const origin = request.headers.get("origin");
  if (!origin) return true; // Non-browser clients do not always send Origin; browsers do on unsafe cross-site requests.
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? request.nextUrl.host)
      .split(",")[0].trim().toLowerCase();
    return originHost === requestHost;
  } catch {
    return false;
  }
}

// Next.js 16 renamed the request boundary convention from middleware.ts to proxy.ts.
export function proxy(request: NextRequest) {
  const requestId = request.headers.get("x-request-id")?.slice(0, 80) || crypto.randomUUID();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);

  if (request.nextUrl.pathname.startsWith("/api/")) {
    const contentLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > 2 * 1024 * 1024) {
      return NextResponse.json({ ok: false, message: "Request body is too large." }, {
        status: 413, headers: { "X-Request-ID": requestId },
      });
    }
    if (!sameOriginMutation(request)) {
      return NextResponse.json({ ok: false, message: "Cross-site request blocked." }, {
        status: 403, headers: { "X-Request-ID": requestId },
      });
    }
    const rate = useMemoryLimit(request);
    if (!rate.allowed) {
      return NextResponse.json({ ok: false, message: "Too many requests. Please try again shortly." }, {
        status: 429,
        headers: {
          "Retry-After": String(rate.retryAfter),
          "X-RateLimit-Limit": String(rate.limit),
          "X-RateLimit-Remaining": "0",
          "X-Request-ID": requestId,
        },
      });
    }
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set("X-RateLimit-Limit", String(rate.limit));
    response.headers.set("X-RateLimit-Remaining", String(rate.remaining));
    response.headers.set("X-Request-ID", requestId);
    return response;
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("X-Request-ID", requestId);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)"],
};
