import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requireSession(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const tenant = await getTenantContext(session.user.id);
  return tenant ? session : null;
}

/**
 * v3 deliberately has no browser camera mutation API. The local VisionTime
 * Agent owns CCTV provisioning so RTSP credentials never pass through this UI.
 */
export async function PATCH(request: Request) {
  const session = await requireSession(request);
  if (!session) {
    return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  }
  return NextResponse.json(
    { ok: false, message: "CCTV is managed by the VisionTime Agent at its branch." },
    { status: 410 },
  );
}

export async function DELETE(request: Request) {
  const session = await requireSession(request);
  if (!session) {
    return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  }
  return NextResponse.json(
    { ok: false, message: "CCTV is managed by the VisionTime Agent at its branch." },
    { status: 410 },
  );
}
