import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { InventoryInputError, parseInventoryCsv } from "@/lib/inventory";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders, requestSecurityContext } from "@/lib/security";
import { getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 });
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 });
  const authorization = await getAuthorizationMap(tenant);
  if (!authorization["inventory.import"]?.companyWide) {
    return NextResponse.json({ ok: false, message: "Company-wide inventory import permission is required." }, { status: 403 });
  }

  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "inventory-import", limit: 10, windowSeconds: 300 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many CSV imports. Please wait before trying again." }, { status: 429, headers: rateLimitHeaders(rate) });
    const body = await request.json() as { csvText?: unknown };
    const rows = parseInventoryCsv(body.csvText);
    const branchCodes = [...new Set(rows.flatMap((row) => row.branchCode ? [row.branchCode] : []))];
    const branches = branchCodes.length
      ? await pool.query<{ id: string; code: string }>(
          `SELECT id::text AS id, upper(branch_code) AS code FROM branches
           WHERE company_id = $1 AND upper(branch_code) = ANY($2::text[]) AND status = 'ACTIVE' AND deleted_at IS NULL`,
          [tenant.companyId, branchCodes],
        )
      : { rows: [] as Array<{ id: string; code: string }> };
    const branchMap = new Map(branches.rows.map((branch) => [branch.code, branch.id]));
    const missingBranch = branchCodes.find((code) => !branchMap.has(code));
    if (missingBranch) return NextResponse.json({ ok: false, message: `Branch code ${missingBranch} was not found in this company.` }, { status: 400 });

    const trace = requestSecurityContext(request);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      let created = 0;
      let updated = 0;
      let openingStocks = 0;
      let skippedOpeningStocks = 0;

      for (const row of rows) {
        let categoryId: string | null = null;
        if (row.category) {
          const category = await client.query<{ id: string }>(
            `INSERT INTO inventory_categories (company_id, name) VALUES ($1, $2)
             ON CONFLICT (company_id, name) DO UPDATE SET active = true, updated_at = now()
             RETURNING id::text AS id`,
            [tenant.companyId, row.category],
          );
          categoryId = category.rows[0].id;
        }
        const item = await client.query<{ id: string; inserted: boolean }>(
          `INSERT INTO inventory_items (
             company_id, category_id, sku, barcode, name, description, unit, cost, selling_price, reorder_level, target_stock
           ) VALUES ($1,$2,$3,NULLIF($4,''),$5,NULLIF($6,''),$7,$8,$9,$10,$11)
           ON CONFLICT (company_id, sku) DO UPDATE SET
             category_id = EXCLUDED.category_id, barcode = EXCLUDED.barcode, name = EXCLUDED.name,
             description = EXCLUDED.description, unit = EXCLUDED.unit, cost = EXCLUDED.cost,
             selling_price = EXCLUDED.selling_price, reorder_level = EXCLUDED.reorder_level,
             target_stock = EXCLUDED.target_stock, active = true, deleted_at = NULL, updated_at = now()
           RETURNING id::text AS id, (xmax = 0) AS inserted`,
          [tenant.companyId, categoryId, row.sku, row.barcode, row.name, row.description,
            row.unit, row.cost, row.sellingPrice, row.reorderLevel, row.targetStock],
        );
        if (item.rows[0].inserted) created += 1;
        else updated += 1;

        if (row.openingStock > 0 && row.branchCode) {
          const branchId = branchMap.get(row.branchCode)!;
          const stock = await client.query<{ id: string }>(
            `INSERT INTO inventory_branch_stocks (company_id, branch_id, item_id, quantity)
             VALUES ($1,$2,$3,$4)
             ON CONFLICT (company_id, branch_id, item_id) DO NOTHING
             RETURNING id::text AS id`,
            [tenant.companyId, branchId, item.rows[0].id, row.openingStock],
          );
          if (stock.rows[0]) {
            openingStocks += 1;
            await client.query(
              `INSERT INTO inventory_movements (
                 company_id, branch_id, item_id, movement_type, quantity, previous_quantity, new_quantity,
                 unit_cost, reference, source, created_by_user_id
               ) VALUES ($1,$2,$3,'OPENING_STOCK',$4,0,$4,$5,'CSV import','CSV',$6)`,
              [tenant.companyId, branchId, item.rows[0].id, row.openingStock, row.cost, tenant.userId],
            );
          } else {
            skippedOpeningStocks += 1;
          }
        }
      }

      await client.query(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, request_id, ip_hash, metadata)
         VALUES ($1,$2,'inventory.csv_imported','inventory_import',$3,$4,$5::jsonb)`,
        [tenant.companyId, tenant.userId, trace.requestId, trace.ipHash, JSON.stringify({
          rowCount: rows.length, created, updated, openingStocks, skippedOpeningStocks, branchCodes,
        })],
      );
      await client.query("COMMIT");
      return NextResponse.json({ ok: true, rowCount: rows.length, created, updated, openingStocks, skippedOpeningStocks }, { headers: rateLimitHeaders(rate) });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (error instanceof InventoryInputError) return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "23505") return NextResponse.json({ ok: false, message: "A barcode in this CSV is already assigned to another item." }, { status: 409 });
    console.error("Inventory CSV import failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to import the CSV. No rows were saved." }, { status: 500 });
  }
}
