import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  // Resolve the companyId before serving a release; releases themselves are
  // platform-wide but downloads are available only to a real tenant.
  const companyId = tenant.companyId;
  if (!companyId) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const releases = await pool.query(`SELECT platform, version, download_url AS "downloadUrl", sha256, instructions FROM agent_releases WHERE is_active = true ORDER BY platform, created_at DESC`);
  return NextResponse.json({ ok: true, releases: releases.rows });
}
