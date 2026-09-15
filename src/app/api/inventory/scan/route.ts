import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { inventoryUuidPattern, InventoryInputError, parseBarcode } from "@/lib/inventory";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders } from "@/lib/security";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const viewScope = authorization["inventory.view"];
  if (!viewScope) return NextResponse.json({ ok: false, message: "You cannot view inventory." }, { status: 403 });

  try {
    const body = await request.json() as { branchId?: unknown; barcode?: unknown };
    if (typeof body.branchId !== "string" || !inventoryUuidPattern.test(body.branchId) || !canAccessBranch(viewScope, body.branchId)) {
      return NextResponse.json({ ok: false, message: "The selected branch is unavailable." }, { status: 403 });
    }
    const barcode = parseBarcode(body.barcode);
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "inventory-scan", limit: 300, windowSeconds: 60 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Scanner is sending too quickly. Please pause briefly." }, { status: 429, headers: rateLimitHeaders(rate) });

    const result = await pool.query(
      `SELECT i.id::text AS id, i.sku, i.barcode, i.name, i.unit,
              COALESCE(s.quantity, 0)::float8 AS quantity,
              COALESCE(s.quantity - s.reserved_quantity, 0)::float8 AS available,
              COALESCE(s.reorder_level, i.reorder_level)::float8 AS "reorderLevel",
              COALESCE(s.target_stock, i.target_stock)::float8 AS "targetStock"
       FROM inventory_items i
       LEFT JOIN inventory_branch_stocks s
         ON s.company_id = i.company_id AND s.item_id = i.id AND s.branch_id = $3
       WHERE i.company_id = $1 AND i.barcode = $2 AND i.active = true AND i.deleted_at IS NULL
       LIMIT 1`,
      [tenant.companyId, barcode, body.branchId],
    );
    const item = result.rows[0];
    if (!item) return NextResponse.json({ ok: false, code: "BARCODE_NOT_FOUND", message: "No active item uses this barcode." }, { status: 404, headers: rateLimitHeaders(rate) });
    return NextResponse.json({ ok: true, item }, { headers: { ...rateLimitHeaders(rate), "Cache-Control": "no-store, private" } });
  } catch (error) {
    if (error instanceof InventoryInputError) return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    console.error("Inventory barcode lookup failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to read this barcode." }, { status: 500 });
  }
}
