import { headers } from "next/headers";
import { NextResponse } from "next/server";
import {
  getDashboardAccess,
  loadDashboardDetails,
} from "@/lib/dashboard-data";
import { privateResponseCache } from "@/lib/private-response-cache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function duration(startedAt: number) {
  return Math.max(0, performance.now() - startedAt).toFixed(1);
}

/**
 * Secondary dashboard data intentionally lives behind a separate endpoint so
 * the main overview can render before workstation and inventory aggregation
 * finish. It uses the same permission gate as the core summary.
 */
export async function GET() {
  const requestStartedAt = performance.now();
  const accessStartedAt = performance.now();
  const access = await getDashboardAccess(await headers());
  const accessDuration = duration(accessStartedAt);

  if (!("context" in access)) {
    const status = access.code === "AUTHENTICATION_REQUIRED" ? 401 : 403;
    return NextResponse.json(
      { ok: false, code: access.code, message: access.message },
      { status },
    );
  }

  try {
    const detailsStartedAt = performance.now();
    const summary = await loadDashboardDetails(access.context.tenant);
    const detailsDuration = duration(detailsStartedAt);

    return NextResponse.json(
      { ok: true, summary, generatedAt: new Date().toISOString() },
      {
        headers: {
          ...privateResponseCache(30),
          "Server-Timing": `access;dur=${accessDuration}, details;dur=${detailsDuration}, total;dur=${duration(requestStartedAt)}`,
        },
      },
    );
  } catch (error) {
    console.error(
      "Dashboard details query failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );
    return NextResponse.json(
      { ok: false, message: "Unable to load workstation details." },
      { status: 503 },
    );
  }
}
