import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Tokens are created only during the authenticated VisionTime Agent setup
 * flow. Keeping this legacy endpoint retired means a browser cannot display
 * or manually distribute an edge token.
 */
export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "No active company workspace was found." }, { status: 403 });
  return NextResponse.json(
    { ok: false, message: "Install a branch workstation from VisionTime Agent instead." },
    { status: 410 },
  );
}
