import { headers } from "next/headers";
import { NextResponse } from "next/server";
import {
  dashboardOrganization,
  getDashboardAccess,
  loadDashboardCore,
} from "@/lib/dashboard-data";
import { privateResponseCache } from "@/lib/private-response-cache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function duration(startedAt: number) {
  return Math.max(0, performance.now() - startedAt).toFixed(1);
}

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
    const coreStartedAt = performance.now();
    const summary = await loadDashboardCore(access.context.tenant);
    const coreDuration = duration(coreStartedAt);

    return NextResponse.json(
      {
        ok: true,
        organization: dashboardOrganization(access.context.tenant),
        summary,
        database: { status: "connected" },
        generatedAt: new Date().toISOString(),
      },
      {
        headers: {
          ...privateResponseCache(20),
          "Server-Timing": `access;dur=${accessDuration}, core;dur=${coreDuration}, total;dur=${duration(requestStartedAt)}`,
        },
      },
    );
  } catch (error) {
    console.error(
      "Dashboard core query failed:",
      error instanceof Error ? error.message : "Unknown database error",
    );

    return NextResponse.json(
      { ok: false, message: "Unable to load the dashboard summary." },
      { status: 503 },
    );
  }
}
