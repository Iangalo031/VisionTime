import { randomUUID, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { auth } from "@/lib/auth";
import { parseManualLines } from '@/lib/manual-order';
import {
  InventoryInputError,
  inventoryUuidPattern,
  movementTypes,
  parseItemInput,
  parseQuantity,
  stockInTypes,
} from "@/lib/inventory";
import { pool } from "@/lib/postgres";
import { privateResponseCache } from "@/lib/private-response-cache";
import {
  consumeRateLimit,
  rateLimitHeaders,
  redactAuditMetadata,
  requestSecurityContext,
} from "@/lib/security";
import {
  canAccessBranch,
  getTenantAuthorizationContext,
  type AuthorizationMap,
  type PermissionScope,
  type TenantContext,
} from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

class InventoryRequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

async function requestContext(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return { error: NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 }) };
  const access = await getTenantAuthorizationContext(session.user.id);
  if (!access) return { error: NextResponse.json({ ok: false, message: "Company setup is required." }, { status: 403 }) };
  return { tenant: access.tenant, authorization: access.authorization };
}

function textValue(value: unknown, maximum: number) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

function destructivePasswordIsValid(value: unknown) {
  const expected = process.env.INVENTORY_DESTRUCTIVE_PASSWORD;
  if (!expected || typeof value !== "string") return false;
  const left = Buffer.from(value);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function requiredUuid(value: unknown, label: string) {
  if (typeof value !== "string" || !inventoryUuidPattern.test(value)) throw new InventoryRequestError(`${label} is invalid.`);
  return value;
}

function branchPermission(authorization: AuthorizationMap, code: string, branchId: string) {
  const scope = authorization[code];
  if (!scope || !canAccessBranch(scope, branchId)) throw new InventoryRequestError("You cannot use this inventory action for the selected branch.", 403);
  return scope;
}

async function confirmBranch(companyId: string, branchId: string, scope: PermissionScope) {
  if (!canAccessBranch(scope, branchId)) throw new InventoryRequestError("The selected branch is unavailable.", 403);
  const branch = await pool.query<{ id: string }>(
    `SELECT id::text AS id FROM branches
     WHERE company_id = $1 AND id = $2 AND status = 'ACTIVE' AND deleted_at IS NULL`,
    [companyId, branchId],
  );
  if (!branch.rows[0]) throw new InventoryRequestError("The selected branch is unavailable.", 404);
}

function scopeSql(scope: PermissionScope, alias: string, parameters: unknown[]) {
  if (scope.companyWide) return "";
  parameters.push(scope.branchIds);
  return `AND ${alias}.branch_id = ANY($${parameters.length}::uuid[])`;
}

function duration(startedAt: number) {
  return Math.max(0, performance.now() - startedAt).toFixed(1);
}

export async function GET(request: Request) {
  const requestStartedAt = performance.now();
  const accessStartedAt = performance.now();
  const context = await requestContext(request);
  const accessDuration = duration(accessStartedAt);
  if ("error" in context) return context.error;
  const { tenant, authorization } = context;
  const viewScope = authorization["inventory.view"];
  if (!viewScope) return NextResponse.json({ ok: false, message: "You cannot view inventory." }, { status: 403 });

  const requestedView = new URL(request.url).searchParams.get("view");
  const view = requestedView === "orders" || requestedView === "movements" ? requestedView : "items";

  try {
    const rateStartedAt = performance.now();
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, policy: "inventory-read", limit: 240, windowSeconds: 60 });
    const rateDuration = duration(rateStartedAt);
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many inventory requests." }, { status: 429, headers: rateLimitHeaders(rate) });

    const branchStartedAt = performance.now();
    const categoriesPromise = pool.query(
      `SELECT id::text AS id, name FROM inventory_categories
       WHERE company_id = $1 AND active = true ORDER BY name`,
      [tenant.companyId],
    );
    const branchParameters: unknown[] = [tenant.companyId];
    const branchScope = scopeSql(viewScope, "b", branchParameters);
    const branches = await pool.query(
      `SELECT b.id::text AS id, b.branch_code AS code, b.name
       FROM branches b WHERE b.company_id = $1 AND b.status = 'ACTIVE' AND b.deleted_at IS NULL ${branchScope}
       ORDER BY b.name`,
      branchParameters,
    );
    const branchDuration = duration(branchStartedAt);
    const branchRows = branches.rows as Array<{ id: string; code: string; name: string }>;
    const requestedBranch = new URL(request.url).searchParams.get("branchId") ?? "";
    const selectedBranchId = branchRows.some((branch) => branch.id === requestedBranch)
      ? requestedBranch : branchRows[0]?.id ?? "";
    const timingHeaders = {
      ...rateLimitHeaders(rate),
      // This is an authenticated, browser-only cache. It is never shared by
      // Netlify/CDNs, and inventory writes use a forced no-store refresh.
      ...privateResponseCache(300),
      "Server-Timing": `access;dur=${accessDuration}, rate;dur=${rateDuration}, branches;dur=${branchDuration}, total;dur=${duration(requestStartedAt)}`,
    };

    if (!selectedBranchId) {
      return NextResponse.json({
        ok: true, organization: { name: tenant.companyName, currency: tenant.companyCurrency }, branches: [], selectedBranchId: "",
        categories: [], items: [], movements: [], orders: [], summary: { items: 0, units: 0, lowStock: 0, stockValue: 0 },
        capabilities: { manageStock: false, manageCatalog: false, import: false, order: false, broadcast: false },
      }, { headers: timingHeaders });
    }

    const dataStartedAt = performance.now();
    const itemsPromise = pool.query(
      `SELECT i.id::text AS id, i.sku, i.barcode, i.name, i.description, i.image_url AS "imageUrl",
              i.category_id::text AS "categoryId", c.name AS category, i.unit,
              i.cost::float8 AS cost, i.selling_price::float8 AS "sellingPrice",
              i.active, COALESCE(s.quantity, 0)::float8 AS quantity,
              COALESCE(s.reserved_quantity, 0)::float8 AS "reservedQuantity",
              COALESCE(s.quantity - s.reserved_quantity, 0)::float8 AS available,
              COALESCE(s.reorder_level, i.reorder_level)::float8 AS "reorderLevel",
              COALESCE(s.target_stock, i.target_stock)::float8 AS "targetStock",
              GREATEST(COALESCE(s.target_stock, i.target_stock) - COALESCE(s.quantity - s.reserved_quantity, 0), 0)::float8 AS "suggestedQuantity",
              CASE WHEN COALESCE(s.quantity - s.reserved_quantity, 0) <= 0 THEN 'OUT_OF_STOCK'
                   WHEN COALESCE(s.quantity - s.reserved_quantity, 0) <= COALESCE(s.reorder_level, i.reorder_level) THEN 'LOW_STOCK'
                   ELSE 'OK' END AS "stockStatus"
       FROM inventory_items i
       LEFT JOIN inventory_categories c ON c.company_id = i.company_id AND c.id = i.category_id
       LEFT JOIN inventory_branch_stocks s ON s.company_id = i.company_id AND s.item_id = i.id AND s.branch_id = $2
       WHERE i.company_id = $1 AND i.deleted_at IS NULL
       ORDER BY i.active DESC, i.name`,
      [tenant.companyId, selectedBranchId],
    );
    const movementsPromise = view === "movements"
      ? pool.query(
          `SELECT m.id::text AS id, m.item_id::text AS "itemId", i.sku, i.name AS "itemName",
                  m.movement_type AS "movementType", m.quantity::float8 AS quantity,
                  m.previous_quantity::float8 AS "previousQuantity", m.new_quantity::float8 AS "newQuantity",
                  m.reference, m.note, m.source, m.created_at::text AS "createdAt", u.full_name AS "createdBy"
           FROM inventory_movements m
           JOIN inventory_items i ON i.company_id = m.company_id AND i.id = m.item_id
           LEFT JOIN users u ON u.company_id = m.company_id AND u.id = m.created_by_user_id
           WHERE m.company_id = $1 AND m.branch_id = $2
           ORDER BY m.created_at DESC LIMIT 30`,
          [tenant.companyId, selectedBranchId],
        )
      : Promise.resolve({ rows: [] });
    const ordersPromise = view === "orders"
      ? pool.query(
          `SELECT po.id::text AS id, po.order_number AS "orderNumber", po.supplier_name AS "supplierName",
                  po.status, po.note, po.total_cost::float8 AS "totalCost",
                  po.created_at::text AS "createdAt", po.submitted_at::text AS "submittedAt",
                  po.received_at::text AS "receivedAt", creator.full_name AS "createdBy",
                  COALESCE(json_agg(json_build_object(
                    'id', poi.id::text, 'itemId', i.id::text, 'sku', i.sku, 'name', i.name,
                    'orderedQuantity', poi.ordered_quantity::float8,
                    'receivedQuantity', poi.received_quantity::float8,
                    'unitCost', poi.unit_cost::float8
                  ) ORDER BY i.name) FILTER (WHERE poi.id IS NOT NULL), '[]'::json) AS items
           FROM inventory_purchase_orders po
           LEFT JOIN users creator ON creator.company_id = po.company_id AND creator.id = po.created_by_user_id
           LEFT JOIN inventory_purchase_order_items poi ON poi.company_id = po.company_id AND poi.purchase_order_id = po.id
           LEFT JOIN inventory_items i ON i.company_id = poi.company_id AND i.id = poi.item_id
           WHERE po.company_id = $1 AND po.branch_id = $2
           GROUP BY po.id, creator.full_name ORDER BY po.created_at DESC LIMIT 30`,
          [tenant.companyId, selectedBranchId],
        )
      : Promise.resolve({ rows: [] });

    const [categories, items, movements, orders] = await Promise.all([
      categoriesPromise,
      itemsPromise,
      movementsPromise,
      ordersPromise,
    ]);
    const dataDuration = duration(dataStartedAt);

    const itemRows = items.rows as Array<{ active: boolean; quantity: number; available: number; cost: number; stockStatus: string }>;
    const activeItems = itemRows.filter((item) => item.active);
    return NextResponse.json({
      ok: true,
      organization: { name: tenant.companyName, currency: tenant.companyCurrency },
      branches: branchRows,
      selectedBranchId,
      categories: categories.rows,
      items: itemRows,
      movements: movements.rows,
      orders: orders.rows,
      summary: {
        items: activeItems.length,
        units: activeItems.reduce((total, item) => total + item.quantity, 0),
        lowStock: activeItems.filter((item) => item.stockStatus !== "OK").length,
        stockValue: activeItems.reduce((total, item) => total + item.quantity * item.cost, 0),
      },
      capabilities: {
        manageStock: canAccessBranch(authorization["inventory.manage"], selectedBranchId),
        manageCatalog: Boolean(authorization["inventory.manage"]?.companyWide),
        import: Boolean(authorization["inventory.import"]?.companyWide),
        order: canAccessBranch(authorization["inventory.order"], selectedBranchId),
        broadcast: canAccessBranch(authorization["inventory.manage"], selectedBranchId),
      },
    }, {
      headers: {
        ...timingHeaders,
        "Server-Timing": `access;dur=${accessDuration}, rate;dur=${rateDuration}, branches;dur=${branchDuration}, data;dur=${dataDuration}, total;dur=${duration(requestStartedAt)}`,
      },
    });
  } catch (error) {
    console.error("Inventory load failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load inventory. Run the Inventory SQL migration first." }, { status: 500 });
  }
}

async function categoryIdFor(client: PoolClient, companyId: string, category: string) {
  if (!category) return null;
  const result = await client.query<{ id: string }>(
    `INSERT INTO inventory_categories (company_id, name) VALUES ($1, $2)
     ON CONFLICT (company_id, name) DO UPDATE SET active = true, updated_at = now()
     RETURNING id::text AS id`,
    [companyId, category],
  );
  return result.rows[0].id;
}

async function audit(client: PoolClient, tenant: TenantContext, trace: ReturnType<typeof requestSecurityContext>, input: {
  action: string; entityType: string; entityId?: string | null; metadata?: Record<string, unknown>;
}) {
  await client.query(
    `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [tenant.companyId, tenant.userId, input.action, input.entityType, input.entityId ?? null,
      trace.requestId, trace.ipHash, JSON.stringify(redactAuditMetadata(input.metadata ?? {}))],
  );
}

async function applyStockMovement(client: PoolClient, input: {
  tenant: TenantContext; branchId: string; itemId: string; movementType: string; quantity: number;
  source: "MANUAL" | "BARCODE" | "CSV" | "PURCHASE_ORDER"; reference?: string; note?: string; barcode?: string;
}) {
  const item = await client.query<{ id: string; cost: number; barcode: string | null }>(
    `SELECT id::text AS id, cost::float8 AS cost, barcode FROM inventory_items
     WHERE company_id = $1 AND id = $2 AND active = true AND deleted_at IS NULL`,
    [input.tenant.companyId, input.itemId],
  );
  if (!item.rows[0]) throw new InventoryRequestError("Inventory item was not found.", 404);
  await client.query(
    `INSERT INTO inventory_branch_stocks (company_id, branch_id, item_id)
     VALUES ($1, $2, $3) ON CONFLICT (company_id, branch_id, item_id) DO NOTHING`,
    [input.tenant.companyId, input.branchId, input.itemId],
  );
  const stock = await client.query<{ quantity: number }>(
    `SELECT quantity::float8 AS quantity FROM inventory_branch_stocks
     WHERE company_id = $1 AND branch_id = $2 AND item_id = $3 FOR UPDATE`,
    [input.tenant.companyId, input.branchId, input.itemId],
  );
  const previous = stock.rows[0]?.quantity ?? 0;
  const incoming = stockInTypes.has(input.movementType);
  const next = Math.round((incoming ? previous + input.quantity : previous - input.quantity) * 10_000) / 10_000;
  if (next < 0) throw new InventoryRequestError(`Only ${previous} unit(s) are available for stock-out.`);
  await client.query(
    `UPDATE inventory_branch_stocks SET quantity = $4, updated_at = now()
     WHERE company_id = $1 AND branch_id = $2 AND item_id = $3`,
    [input.tenant.companyId, input.branchId, input.itemId, next],
  );
  const movement = await client.query<{ id: string }>(
    `INSERT INTO inventory_movements (
       company_id, branch_id, item_id, movement_type, quantity, previous_quantity, new_quantity,
       unit_cost, reference, note, barcode, source, created_by_user_id
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULLIF($9,''),NULLIF($10,''),NULLIF($11,''),$12,$13)
     RETURNING id::text AS id`,
    [input.tenant.companyId, input.branchId, input.itemId, input.movementType, input.quantity, previous, next,
      item.rows[0].cost, input.reference ?? "", input.note ?? "", input.barcode ?? item.rows[0].barcode ?? "", input.source, input.tenant.userId],
  );
  return { movementId: movement.rows[0].id, previous, next };
}

function orderNumber(timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date()).replaceAll("-", "");
  return `PO-${parts}-${randomUUID().slice(0, 6).toUpperCase()}`;
}

export async function POST(request: Request) {
  const context = await requestContext(request);
  if ("error" in context) return context.error;
  const { tenant, authorization } = context;
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return NextResponse.json({ ok: false, message: "Invalid inventory request." }, { status: 400 }); }
  const action = textValue(body.action, 40).toUpperCase();

  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "inventory-write", limit: 100, windowSeconds: 300 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many inventory changes. Please wait before trying again." }, { status: 429, headers: rateLimitHeaders(rate) });
    const trace = requestSecurityContext(request);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      let response: Record<string, unknown> = { ok: true };

      if (action === "CREATE_ITEM" || action === "UPDATE_ITEM") {
        if (!authorization["inventory.manage"]?.companyWide) throw new InventoryRequestError("Company-wide inventory management permission is required.", 403);
        const values = parseItemInput(body.item);
        const categoryId = await categoryIdFor(client, tenant.companyId, values.category);
        if (action === "CREATE_ITEM") {
          const created = await client.query<{ id: string }>(
            `INSERT INTO inventory_items (
               company_id, category_id, sku, barcode, name, description, unit, cost, selling_price, reorder_level, target_stock
             ) VALUES ($1,$2,$3,NULLIF($4,''),$5,NULLIF($6,''),$7,$8,$9,$10,$11) RETURNING id::text AS id`,
            [tenant.companyId, categoryId, values.sku, values.barcode, values.name, values.description,
              values.unit, values.cost, values.sellingPrice, values.reorderLevel, values.targetStock],
          );
          response = { ok: true, itemId: created.rows[0].id };
          await audit(client, tenant, trace, { action: "inventory.item_created", entityType: "inventory_item", entityId: created.rows[0].id, metadata: { sku: values.sku, barcode: values.barcode || null } });
        } else {
          const itemId = requiredUuid(body.itemId, "Item");
          const updated = await client.query(
            `UPDATE inventory_items SET category_id = $3, sku = $4, barcode = NULLIF($5,''), name = $6,
                    description = NULLIF($7,''), unit = $8, cost = $9, selling_price = $10,
                    reorder_level = $11, target_stock = $12, updated_at = now()
             WHERE company_id = $1 AND id = $2 AND deleted_at IS NULL`,
            [tenant.companyId, itemId, categoryId, values.sku, values.barcode, values.name, values.description,
              values.unit, values.cost, values.sellingPrice, values.reorderLevel, values.targetStock],
          );
          if (!updated.rowCount) throw new InventoryRequestError("Inventory item was not found.", 404);
          response = { ok: true, itemId };
          await audit(client, tenant, trace, { action: "inventory.item_updated", entityType: "inventory_item", entityId: itemId, metadata: { sku: values.sku } });
        }
      } else if (action === "REMOVE_ITEM") {
        if (!authorization["inventory.manage"]?.companyWide) throw new InventoryRequestError("Company-wide inventory management permission is required.", 403);
        const itemId = requiredUuid(body.itemId, "Item");
        const item = await client.query<{ id: string; sku: string }>(
          `SELECT id::text AS id, sku FROM inventory_items
           WHERE company_id = $1 AND id = $2 AND deleted_at IS NULL FOR UPDATE`,
          [tenant.companyId, itemId],
        );
        if (!item.rows[0]) throw new InventoryRequestError("Inventory item was not found.", 404);
        const dependencies = await client.query<{ movementCount: number; orderItemCount: number }>(
          `SELECT
             (SELECT count(*)::int FROM inventory_movements WHERE company_id = $1 AND item_id = $2) AS "movementCount",
             (SELECT count(*)::int FROM inventory_purchase_order_items WHERE company_id = $1 AND item_id = $2) AS "orderItemCount"`,
          [tenant.companyId, itemId],
        );
        const hasHistory = (dependencies.rows[0]?.movementCount ?? 0) > 0 || (dependencies.rows[0]?.orderItemCount ?? 0) > 0;
        if (hasHistory) {
          await client.query(
            `UPDATE inventory_items SET active = false, deleted_at = now(), updated_at = now()
             WHERE company_id = $1 AND id = $2`,
            [tenant.companyId, itemId],
          );
          response = { ok: true, itemId, removal: "archived" };
          await audit(client, tenant, trace, { action: "inventory.item_archived", entityType: "inventory_item", entityId: itemId, metadata: { sku: item.rows[0].sku, movementCount: dependencies.rows[0]?.movementCount ?? 0, orderItemCount: dependencies.rows[0]?.orderItemCount ?? 0 } });
        } else {
          await client.query(`DELETE FROM inventory_branch_stocks WHERE company_id = $1 AND item_id = $2`, [tenant.companyId, itemId]);
          await client.query(`DELETE FROM inventory_items WHERE company_id = $1 AND id = $2`, [tenant.companyId, itemId]);
          response = { ok: true, itemId, removal: "deleted" };
          await audit(client, tenant, trace, { action: "inventory.item_deleted", entityType: "inventory_item", entityId: itemId, metadata: { sku: item.rows[0].sku } });
        }
      } else if (action === "ARCHIVE_ALL_ITEMS") {
        if (!authorization["inventory.manage"]?.companyWide) throw new InventoryRequestError("Company-wide inventory management permission is required.", 403);
        if (textValue(body.confirmation, 30) !== "DELETE ALL") throw new InventoryRequestError("Type DELETE ALL to confirm.");
        if (!destructivePasswordIsValid(body.password)) throw new InventoryRequestError("The inventory deletion password is incorrect.", 403);
        const archived = await client.query(
          `UPDATE inventory_items SET active = false, deleted_at = now(), updated_at = now()
           WHERE company_id = $1 AND deleted_at IS NULL`, [tenant.companyId],
        );
        response = { ok: true, archived: archived.rowCount ?? 0 };
        await audit(client, tenant, trace, { action: "inventory.all_items_archived", entityType: "inventory_catalog", metadata: { archived: archived.rowCount ?? 0 } });
      } else if (action === "RESET_INVENTORY_WORKSPACE") {
        if (!authorization["inventory.manage"]?.companyWide) throw new InventoryRequestError("Company-wide inventory management permission is required.", 403);
        if (textValue(body.confirmation, 40) !== "RESET INVENTORY") throw new InventoryRequestError("Type RESET INVENTORY to confirm.");
        if (!destructivePasswordIsValid(body.password)) throw new InventoryRequestError("The inventory deletion password is incorrect.", 403);
        // The migration grants this controlled reset path permission to clear append-only movement rows.
        await client.query(`ALTER TABLE inventory_movements DISABLE TRIGGER inventory_movements_append_only`);
        const deletedMovements = await client.query(`DELETE FROM inventory_movements WHERE company_id = $1`, [tenant.companyId]);
        await client.query(`ALTER TABLE inventory_movements ENABLE TRIGGER inventory_movements_append_only`);
        const deletedLines = await client.query(`DELETE FROM inventory_purchase_order_items WHERE company_id = $1`, [tenant.companyId]);
        const deletedOrders = await client.query(`DELETE FROM inventory_purchase_orders WHERE company_id = $1`, [tenant.companyId]);
        const deletedStocks = await client.query(`DELETE FROM inventory_branch_stocks WHERE company_id = $1`, [tenant.companyId]);
        const archivedItems = await client.query(`UPDATE inventory_items SET active = false, deleted_at = now(), updated_at = now() WHERE company_id = $1 AND deleted_at IS NULL`, [tenant.companyId]);
        const deletedCategories = await client.query(`UPDATE inventory_categories SET active = false, updated_at = now() WHERE company_id = $1`, [tenant.companyId]);
        response = { ok: true, reset: true };
        await audit(client, tenant, trace, { action: "inventory.workspace_reset", entityType: "inventory_workspace", metadata: { deletedMovements: deletedMovements.rowCount ?? 0, deletedLines: deletedLines.rowCount ?? 0, deletedOrders: deletedOrders.rowCount ?? 0, deletedStocks: deletedStocks.rowCount ?? 0, archivedItems: archivedItems.rowCount ?? 0, deletedCategories: deletedCategories.rowCount ?? 0 } });
      } else if (action === "SET_CURRENT_STOCK") {
        const branchId = requiredUuid(body.branchId, "Branch");
        const itemId = requiredUuid(body.itemId, "Item");
        const scope = branchPermission(authorization, "inventory.manage", branchId);
        await confirmBranch(tenant.companyId, branchId, scope);
        const desired = Number(body.quantity);
        if (!Number.isFinite(desired) || desired < 0 || desired > 1_000_000) throw new InventoryRequestError("Current stock must be a number from 0 to 1,000,000.");
        await client.query(`INSERT INTO inventory_branch_stocks (company_id, branch_id, item_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [tenant.companyId, branchId, itemId]);
        const current = await client.query<{ quantity: number }>(`SELECT quantity::float8 AS quantity FROM inventory_branch_stocks WHERE company_id=$1 AND branch_id=$2 AND item_id=$3 FOR UPDATE`, [tenant.companyId, branchId, itemId]);
        const previous = current.rows[0]?.quantity ?? 0;
        const difference = Math.round((desired - previous) * 10000) / 10000;
        if (difference !== 0) {
          const result = await applyStockMovement(client, { tenant, branchId, itemId, movementType: difference > 0 ? "ADJUSTMENT_IN" : "ADJUSTMENT_OUT", quantity: Math.abs(difference), source: "MANUAL", note: `Set current stock to ${desired}` });
          await audit(client, tenant, trace, { action: "inventory.stock_set", entityType: "inventory_movement", entityId: result.movementId, metadata: { branchId, itemId, previous, newQuantity: desired } });
        }
        response = { ok: true, previous, quantity: desired };
      } else if (action === "STOCK_MOVEMENT") {
        const branchId = requiredUuid(body.branchId, "Branch");
        const itemId = requiredUuid(body.itemId, "Item");
        const scope = branchPermission(authorization, "inventory.manage", branchId);
        await confirmBranch(tenant.companyId, branchId, scope);
        const movementType = textValue(body.movementType, 30).toUpperCase();
        if (!movementTypes.has(movementType)) throw new InventoryRequestError("Stock movement type is invalid.");
        const quantity = parseQuantity(body.quantity);
        const result = await applyStockMovement(client, {
          tenant, branchId, itemId, movementType, quantity,
          source: body.source === "BARCODE" ? "BARCODE" : "MANUAL",
          reference: textValue(body.reference, 120), note: textValue(body.note, 500), barcode: textValue(body.barcode, 120),
        });
        response = { ok: true, ...result };
        await audit(client, tenant, trace, { action: "inventory.stock_moved", entityType: "inventory_movement", entityId: result.movementId, metadata: { branchId, itemId, movementType, quantity, newQuantity: result.next } });
      } else if (action === "CREATE_MANUAL_ORDER") {
        const branchId = requiredUuid(body.branchId, 'Branch');
        const scope = branchPermission(authorization, 'inventory.order', branchId);
        await confirmBranch(tenant.companyId, branchId, scope);
        const lines = parseManualLines(body.lines);
        const found = await client.query(`SELECT id FROM inventory_items WHERE company_id=$1 AND id=ANY($2::uuid[]) AND active=true AND deleted_at IS NULL FOR SHARE`, [tenant.companyId, lines.map(line => line.itemId)]);
        if (found.rows.length !== lines.length) throw new InventoryRequestError('One or more items are unavailable. Refresh the catalog.');
        const total = lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0);
        if (total > 99999999999) throw new InventoryRequestError('Order total is too large.');
        const created = await client.query<{id:string; orderNumber:string}>(`INSERT INTO inventory_purchase_orders (company_id,branch_id,order_number,supplier_name,note,total_cost,created_by_user_id) VALUES ($1,$2,$3,NULLIF($4,''),NULLIF($5,''),$6,$7) RETURNING id::text AS id, order_number AS "orderNumber"`, [tenant.companyId,branchId,orderNumber(tenant.companyTimezone),textValue(body.supplierName,180),textValue(body.note,500),total,tenant.userId]);
        for (const line of lines) await client.query(`INSERT INTO inventory_purchase_order_items (company_id,purchase_order_id,item_id,suggested_quantity,ordered_quantity,unit_cost) VALUES ($1,$2,$3,0,$4,$5)`, [tenant.companyId,created.rows[0].id,line.itemId,line.quantity,line.unitCost]);
        await audit(client,tenant,trace,{action:'inventory.manual_order_created',entityType:'inventory_purchase_order',entityId:created.rows[0].id,metadata:{branchId,lineCount:lines.length}});
        response = {ok:true,orderNumber:created.rows[0].orderNumber};
      } else if (action === "CREATE_LOW_STOCK_ORDER") {
        const branchId = requiredUuid(body.branchId, "Branch");
        const scope = branchPermission(authorization, "inventory.order", branchId);
        await confirmBranch(tenant.companyId, branchId, scope);
        const itemIds = Array.isArray(body.itemIds)
          ? [...new Set(body.itemIds.filter((value): value is string => typeof value === "string" && inventoryUuidPattern.test(value)))].slice(0, 200)
          : [];
        if (!itemIds.length) throw new InventoryRequestError("Select at least one low-stock item.");
        const suggestions = await client.query<{ id: string; suggestedQuantity: number; cost: number }>(
          `SELECT i.id::text AS id,
                  GREATEST(COALESCE(s.target_stock, i.target_stock) - COALESCE(s.quantity - s.reserved_quantity, 0), 0)::float8 AS "suggestedQuantity",
                  i.cost::float8 AS cost
           FROM inventory_items i
           LEFT JOIN inventory_branch_stocks s ON s.company_id = i.company_id AND s.item_id = i.id AND s.branch_id = $2
           WHERE i.company_id = $1 AND i.id = ANY($3::uuid[]) AND i.active = true AND i.deleted_at IS NULL
             AND COALESCE(s.quantity - s.reserved_quantity, 0) <= COALESCE(s.reorder_level, i.reorder_level)`,
          [tenant.companyId, branchId, itemIds],
        );
        const validSuggestions = suggestions.rows.filter((row) => row.suggestedQuantity > 0);
        if (!validSuggestions.length) throw new InventoryRequestError("The selected items are no longer below their reorder levels.");
        const totalCost = validSuggestions.reduce((sum, item) => sum + item.suggestedQuantity * item.cost, 0);
        const created = await client.query<{ id: string; orderNumber: string }>(
          `INSERT INTO inventory_purchase_orders (
             company_id, branch_id, order_number, supplier_name, note, total_cost, created_by_user_id
           ) VALUES ($1,$2,$3,NULLIF($4,''),NULLIF($5,''),$6,$7)
           RETURNING id::text AS id, order_number AS "orderNumber"`,
          [tenant.companyId, branchId, orderNumber(tenant.companyTimezone), textValue(body.supplierName, 180),
            textValue(body.note, 500), totalCost, tenant.userId],
        );
        for (const item of validSuggestions) {
          await client.query(
            `INSERT INTO inventory_purchase_order_items (
               company_id, purchase_order_id, item_id, suggested_quantity, ordered_quantity, unit_cost
             ) VALUES ($1,$2,$3,$4,$4,$5)`,
            [tenant.companyId, created.rows[0].id, item.id, item.suggestedQuantity, item.cost],
          );
        }
        response = { ok: true, orderId: created.rows[0].id, orderNumber: created.rows[0].orderNumber, itemCount: validSuggestions.length };
        await audit(client, tenant, trace, { action: "inventory.order_created", entityType: "inventory_purchase_order", entityId: created.rows[0].id, metadata: { branchId, orderNumber: created.rows[0].orderNumber, itemCount: validSuggestions.length, source: "LOW_STOCK_SUGGESTIONS" } });
      } else if (action === "UPDATE_ORDER") {
        const orderId = requiredUuid(body.orderId, "Purchase order");
        const order = await client.query<{ branchId: string; status: string }>(`SELECT branch_id::text AS "branchId", status FROM inventory_purchase_orders WHERE company_id=$1 AND id=$2 FOR UPDATE`, [tenant.companyId, orderId]);
        if (!order.rows[0]) throw new InventoryRequestError("Purchase order was not found.", 404);
        branchPermission(authorization, "inventory.order", order.rows[0].branchId);
        if (order.rows[0].status !== "DRAFT") throw new InventoryRequestError("Only draft purchase orders can be edited.");
        const lines = Array.isArray(body.lines) ? body.lines.slice(0, 200) : [];
        if (!lines.length) throw new InventoryRequestError("A purchase order needs at least one item.");
        let totalCost = 0;
        for (const raw of lines) {
          if (!raw || typeof raw !== "object") throw new InventoryRequestError("Purchase order line is invalid.");
          const line = raw as Record<string, unknown>;
          const lineId = requiredUuid(line.id, "Purchase order line");
          const quantity = parseQuantity(line.orderedQuantity, "Ordered quantity");
          const unitCost = Number(line.unitCost);
          if (!Number.isFinite(unitCost) || unitCost < 0) throw new InventoryRequestError("Unit cost is invalid.");
          const updated = await client.query(`UPDATE inventory_purchase_order_items SET ordered_quantity=$4, suggested_quantity=$4, unit_cost=$5 WHERE company_id=$1 AND purchase_order_id=$2 AND id=$3`, [tenant.companyId, orderId, lineId, quantity, unitCost]);
          if (!updated.rowCount) throw new InventoryRequestError("Purchase order line was not found.", 404);
          totalCost += quantity * unitCost;
        }
        await client.query(`UPDATE inventory_purchase_orders SET supplier_name=NULLIF($3,''), note=NULLIF($4,''), total_cost=$5, updated_at=now() WHERE company_id=$1 AND id=$2`, [tenant.companyId, orderId, textValue(body.supplierName,180), textValue(body.note,500), totalCost]);
        response = { ok: true, orderId, totalCost };
        await audit(client, tenant, trace, { action: "inventory.order_updated", entityType: "inventory_purchase_order", entityId: orderId, metadata: { branchId: order.rows[0].branchId, lineCount: lines.length } });
      } else if (action === "SUBMIT_ORDER" || action === "CANCEL_ORDER" || action === "RECEIVE_ORDER") {
        const orderId = requiredUuid(body.orderId, "Purchase order");
        const order = await client.query<{ id: string; branchId: string; status: string; orderNumber: string }>(
          `SELECT id::text AS id, branch_id::text AS "branchId", status, order_number AS "orderNumber"
           FROM inventory_purchase_orders WHERE company_id = $1 AND id = $2 FOR UPDATE`,
          [tenant.companyId, orderId],
        );
        if (!order.rows[0]) throw new InventoryRequestError("Purchase order was not found.", 404);
        branchPermission(authorization, "inventory.order", order.rows[0].branchId);
        if (action === "SUBMIT_ORDER") {
          if (order.rows[0].status !== "DRAFT") throw new InventoryRequestError("Only draft orders can be submitted.");
          await client.query(`UPDATE inventory_purchase_orders SET status = 'SUBMITTED', submitted_at = now(), updated_at = now() WHERE company_id = $1 AND id = $2`, [tenant.companyId, orderId]);
          await audit(client, tenant, trace, { action: "inventory.order_submitted", entityType: "inventory_purchase_order", entityId: orderId, metadata: { branchId: order.rows[0].branchId, orderNumber: order.rows[0].orderNumber } });
        } else if (action === "CANCEL_ORDER") {
          if (!new Set(["DRAFT", "SUBMITTED"]).has(order.rows[0].status)) throw new InventoryRequestError("This purchase order can no longer be cancelled.");
          await client.query(`UPDATE inventory_purchase_orders SET status = 'CANCELLED', updated_at = now() WHERE company_id = $1 AND id = $2`, [tenant.companyId, orderId]);
          await audit(client, tenant, trace, { action: "inventory.order_cancelled", entityType: "inventory_purchase_order", entityId: orderId, metadata: { branchId: order.rows[0].branchId, orderNumber: order.rows[0].orderNumber } });
        } else {
          if (!new Set(["DRAFT", "SUBMITTED"]).has(order.rows[0].status)) throw new InventoryRequestError("This purchase order cannot be received.");
          const lines = await client.query<{ itemId: string; orderedQuantity: number; receivedQuantity: number }>(
            `SELECT item_id::text AS "itemId", ordered_quantity::float8 AS "orderedQuantity",
                    received_quantity::float8 AS "receivedQuantity"
             FROM inventory_purchase_order_items WHERE company_id = $1 AND purchase_order_id = $2 FOR UPDATE`,
            [tenant.companyId, orderId],
          );
          for (const line of lines.rows) {
            const remaining = Math.max(0, line.orderedQuantity - line.receivedQuantity);
            if (remaining > 0) {
              await applyStockMovement(client, { tenant, branchId: order.rows[0].branchId, itemId: line.itemId,
                movementType: "ORDER_RECEIPT", quantity: remaining, source: "PURCHASE_ORDER", reference: order.rows[0].orderNumber });
            }
          }
          await client.query(
            `UPDATE inventory_purchase_order_items SET received_quantity = ordered_quantity
             WHERE company_id = $1 AND purchase_order_id = $2`, [tenant.companyId, orderId],
          );
          await client.query(
            `UPDATE inventory_purchase_orders SET status = 'RECEIVED', received_by_user_id = $3,
                    received_at = now(), updated_at = now() WHERE company_id = $1 AND id = $2`,
            [tenant.companyId, orderId, tenant.userId],
          );
          await audit(client, tenant, trace, { action: "inventory.order_received", entityType: "inventory_purchase_order", entityId: orderId, metadata: { branchId: order.rows[0].branchId, orderNumber: order.rows[0].orderNumber, itemCount: lines.rows.length } });
        }
        response = { ok: true, orderId };
      } else {
        throw new InventoryRequestError("Inventory action is not supported.");
      }

      await client.query("COMMIT");
      return NextResponse.json(response, { headers: rateLimitHeaders(rate) });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    if (error instanceof InventoryRequestError || error instanceof InventoryInputError) {
      return NextResponse.json({ ok: false, message: error.message }, { status: error instanceof InventoryRequestError ? error.status : 400 });
    }
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "23505") return NextResponse.json({ ok: false, message: "That SKU or barcode is already used by another item." }, { status: 409 });
    console.error("Inventory write failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to save the inventory change." }, { status: 500 });
  }
}
