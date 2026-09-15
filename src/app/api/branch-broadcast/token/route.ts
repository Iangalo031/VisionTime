import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { BroadcastConfigurationError, createBranchBroadcastToken } from "@/lib/branch-broadcast";
import { inventoryUuidPattern } from "@/lib/inventory";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders } from "@/lib/security";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company access is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  let body: { mode?: unknown; branchId?: unknown };
  try { body = await request.json() as typeof body; }
  catch { return NextResponse.json({ ok: false, message: "Invalid broadcast request." }, { status: 400 }); }

  const mode = body.mode === "broadcast" ? "broadcast" : body.mode === "listen" ? "listen" : null;
  if (!mode) return NextResponse.json({ ok: false, message: "Broadcast mode is invalid." }, { status: 400 });
  const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: `branch-broadcast-${mode}`, limit: 30, windowSeconds: 300 });
  if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many broadcast connection requests." }, { status: 429, headers: rateLimitHeaders(rate) });

  try {
    let branchId = "";
    let displayName = session.user.name || tenant.roleName || "VisionTime user";
    if (mode === "broadcast") {
      if (typeof body.branchId !== "string" || !inventoryUuidPattern.test(body.branchId)) {
        return NextResponse.json({ ok: false, message: "Select a valid branch." }, { status: 400 });
      }
      branchId = body.branchId;
      const manageScope = authorization["inventory.manage"];
      if (!canAccessBranch(manageScope, branchId)) {
        return NextResponse.json({ ok: false, message: "You cannot broadcast to this branch." }, { status: 403 });
      }
      const branch = await pool.query<{ id: string }>(
        `SELECT id::text AS id FROM branches WHERE company_id = $1 AND id = $2 AND status = 'ACTIVE' AND deleted_at IS NULL`,
        [tenant.companyId, branchId],
      );
      if (!branch.rows[0]) return NextResponse.json({ ok: false, message: "The selected branch is unavailable." }, { status: 404 });
    } else {
      if (!authorization["inventory.consume"]) {
        return NextResponse.json({ ok: false, message: "Employee scanner access is required." }, { status: 403 });
      }
      const employee = await pool.query<{ branchId: string; employeeName: string }>(
        `SELECT e.branch_id::text AS "branchId", concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName"
         FROM users u
         JOIN employees e ON e.company_id = u.company_id AND e.id = u.employee_id
         JOIN branches b ON b.company_id = e.company_id AND b.id = e.branch_id
         WHERE u.company_id = $1 AND u.id = $2 AND u.status = 'ACTIVE' AND u.deleted_at IS NULL
           AND e.deleted_at IS NULL AND e.employment_status IN ('PROBATIONARY','REGULAR')
           AND b.status = 'ACTIVE' AND b.deleted_at IS NULL`,
        [tenant.companyId, tenant.userId],
      );
      const profile = employee.rows[0];
      if (!profile || !canAccessBranch(authorization["inventory.consume"], profile.branchId)) {
        return NextResponse.json({ ok: false, message: "Your scanner branch assignment is unavailable." }, { status: 403 });
      }
      branchId = profile.branchId;
      displayName = profile.employeeName;
    }

    const credentials = await createBranchBroadcastToken({
      companyId: tenant.companyId, branchId, userId: tenant.userId, displayName,
      role: mode === "broadcast" ? "broadcaster" : "listener",
    });
    return NextResponse.json({ ok: true, ...credentials }, { headers: { ...rateLimitHeaders(rate), "Cache-Control": "no-store, private" } });
  } catch (error) {
    if (error instanceof BroadcastConfigurationError) return NextResponse.json({ ok: false, message: error.message }, { status: 503 });
    console.error("Branch broadcast token failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to connect branch broadcast." }, { status: 500 });
  }
}
