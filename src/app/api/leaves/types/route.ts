import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/postgres";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeCode(value: string) {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
}

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["leaves.approve"]?.companyWide) {
    return NextResponse.json({ ok: false, message: "Company-wide leave approval permission is required to manage leave types." }, { status: 403 });
  }
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch {
    return NextResponse.json({ ok: false, message: "Invalid leave type." }, { status: 400 });
  }
  const id = typeof body.id === "string" ? body.id : "";
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
  const code = normalizeCode(typeof body.code === "string" ? body.code : name);
  const color = typeof body.color === "string" && /^#[0-9a-f]{6}$/i.test(body.color) ? body.color : "#2563eb";
  const defaultAnnualBalance = Number(body.defaultAnnualBalance);
  const isPaid = body.isPaid === true;
  const tracksBalance = body.tracksBalance !== false;
  const allowHalfDay = body.allowHalfDay !== false;
  const status = body.status === "INACTIVE" ? "INACTIVE" : "ACTIVE";
  if ((id && !uuidPattern.test(id)) || name.length < 2 || !code ||
      !Number.isFinite(defaultAnnualBalance) || defaultAnnualBalance < 0 || defaultAnnualBalance > 365) {
    return NextResponse.json({ ok: false, message: "Enter a valid name, code, and annual default balance from 0 to 365." }, { status: 400 });
  }
  try {
    const result = id
      ? await pool.query<{ id: string }>(
          `UPDATE leave_types SET name = $3, code = $4, color = $5, is_paid = $6,
             default_annual_balance = $7, tracks_balance = $8, allow_half_day = $9, status = $10
           WHERE company_id = $1 AND id = $2 RETURNING id::text AS id`,
          [tenant.companyId, id, name, code, color, isPaid, defaultAnnualBalance, tracksBalance, allowHalfDay, status],
        )
      : await pool.query<{ id: string }>(
          `INSERT INTO leave_types (
             company_id, name, code, color, is_paid, default_annual_balance,
             tracks_balance, allow_half_day, status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id::text AS id`,
          [tenant.companyId, name, code, color, isPaid, defaultAnnualBalance, tracksBalance, allowHalfDay, status],
        );
    if (!result.rows[0]) return NextResponse.json({ ok: false, message: "Leave type not found." }, { status: 404 });
    await pool.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       VALUES ($1,$2,$3,'leave_type',$4,
         jsonb_build_object('name',$5::text,'code',$6::text,'defaultAnnualBalance',$7::numeric,
           'tracksBalance',$8::boolean,'isPaid',$9::boolean,'status',$10::text))`,
      [tenant.companyId, tenant.userId, id ? "leave.type_updated" : "leave.type_created",
       result.rows[0].id, name, code, defaultAnnualBalance, tracksBalance, isPaid, status],
    );
    return NextResponse.json({ ok: true, id: result.rows[0].id }, { status: id ? 200 : 201 });
  } catch (error) {
    const duplicate = error instanceof Error && error.message.includes("duplicate key");
    console.error("Leave type save failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: duplicate ? "A leave type with the same name or code already exists." : "Unable to save the leave type." }, { status: duplicate ? 409 : 500 });
  }
}
