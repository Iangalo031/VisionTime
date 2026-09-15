import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { inventoryCsvHeader, inventoryUuidPattern } from "@/lib/inventory";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders, requestSecurityContext } from "@/lib/security";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ExportItem = {
  sku: string; barcode: string | null; name: string; description: string | null; category: string | null; unit: string;
  cost: number; sellingPrice: number | null; reorderLevel: number; targetStock: number; quantity: number; available: number; status: string;
};

function csvCell(value: string | number | null | undefined) {
  const text = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function filenamePart(value: string) {
  return value.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "branch";
}

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  const branchId = new URL(request.url).searchParams.get("branchId") ?? "";
  const scope = authorization["inventory.view"];
  if (!scope || !inventoryUuidPattern.test(branchId) || !canAccessBranch(scope, branchId)) {
    return NextResponse.json({ ok: false, message: "You cannot export this branch inventory." }, { status: 403 });
  }

  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "inventory-export", limit: 20, windowSeconds: 300 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many inventory exports. Please wait before trying again." }, { status: 429, headers: rateLimitHeaders(rate) });
    const branch = await pool.query<{ code: string; name: string }>(
      `SELECT branch_code AS code, name FROM branches
       WHERE company_id = $1 AND id = $2 AND status = 'ACTIVE' AND deleted_at IS NULL`,
      [tenant.companyId, branchId],
    );
    if (!branch.rows[0]) return NextResponse.json({ ok: false, message: "The selected branch is unavailable." }, { status: 404 });
    const items = await pool.query<ExportItem>(
      `SELECT i.sku, i.barcode, i.name, i.description, c.name AS category, i.unit,
              i.cost::float8 AS cost, i.selling_price::float8 AS "sellingPrice",
              COALESCE(s.reorder_level, i.reorder_level)::float8 AS "reorderLevel",
              COALESCE(s.target_stock, i.target_stock)::float8 AS "targetStock",
              COALESCE(s.quantity, 0)::float8 AS quantity,
              COALESCE(s.quantity - s.reserved_quantity, 0)::float8 AS available,
              CASE WHEN COALESCE(s.quantity - s.reserved_quantity, 0) <= 0 THEN 'OUT_OF_STOCK'
                   WHEN COALESCE(s.quantity - s.reserved_quantity, 0) <= COALESCE(s.reorder_level, i.reorder_level) THEN 'LOW_STOCK'
                   ELSE 'OK' END AS status
       FROM inventory_items i
       LEFT JOIN inventory_categories c ON c.company_id = i.company_id AND c.id = i.category_id
       LEFT JOIN inventory_branch_stocks s ON s.company_id = i.company_id AND s.item_id = i.id AND s.branch_id = $2
       WHERE i.company_id = $1 AND i.active = true AND i.deleted_at IS NULL
       ORDER BY i.name`,
      [tenant.companyId, branchId],
    );
    const rows = (items.rows as ExportItem[]).map((item: ExportItem) => [item.sku, item.barcode, item.name, item.category, item.unit, item.cost, item.sellingPrice, item.reorderLevel, item.targetStock, branch.rows[0].code, item.quantity, item.description].map(csvCell).join(","));
    const csv = `\uFEFF${inventoryCsvHeader}\r\n${rows.join("\r\n")}\r\n`;
    const trace = requestSecurityContext(request);
    await pool.query(
      `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, request_id, ip_hash, metadata)
       VALUES ($1,$2,'inventory.csv_exported','inventory_export',$3,$4,$5::jsonb)`,
      [tenant.companyId, tenant.userId, trace.requestId, trace.ipHash, JSON.stringify({ branchId, branchCode: branch.rows[0].code, rowCount: items.rows.length })],
    );
    return new NextResponse(csv, { headers: { ...rateLimitHeaders(rate), "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="visiontime-${filenamePart(branch.rows[0].name)}-inventory.csv"`, "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Inventory CSV export failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to export inventory CSV." }, { status: 500 });
  }
}
