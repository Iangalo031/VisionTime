import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { inventoryUuidPattern, InventoryInputError, parseBarcode, parseQuantity } from "@/lib/inventory";
import { pool } from "@/lib/postgres";
import { consumeRateLimit, rateLimitHeaders, requestSecurityContext } from "@/lib/security";
import { canAccessBranch, getAuthorizationMap, getTenantContext } from "@/lib/tenant";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function scannerContext(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return { error: NextResponse.json({ ok: false, message: "Authentication is required." }, { status: 401 }) };
  const tenant = await getTenantContext(session.user.id);
  if (!tenant) return { error: NextResponse.json({ ok: false, message: "Employee scanner account is not activated." }, { status: 403 }) };
  const authorization = await getAuthorizationMap(tenant);
  const consumeScope = authorization["inventory.consume"];
  if (!consumeScope) return { error: NextResponse.json({ ok: false, message: "Employee stock scanner access is required." }, { status: 403 }) };
  const profile = await pool.query<{
    employeeId: string; employeeNumber: string; employeeName: string; branchId: string; branchName: string;
  }>(
    `SELECT e.id::text AS "employeeId", e.employee_number AS "employeeNumber",
            concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName",
            e.branch_id::text AS "branchId", b.name AS "branchName"
     FROM users u
     JOIN employees e ON e.company_id = u.company_id AND e.id = u.employee_id
     JOIN branches b ON b.company_id = e.company_id AND b.id = e.branch_id
     WHERE u.company_id = $1 AND u.id = $2 AND u.status = 'ACTIVE' AND u.deleted_at IS NULL
       AND e.deleted_at IS NULL AND e.employment_status IN ('PROBATIONARY','REGULAR')
       AND b.status = 'ACTIVE' AND b.deleted_at IS NULL`,
    [tenant.companyId, tenant.userId],
  );
  const employee = profile.rows[0];
  if (!employee || !canAccessBranch(consumeScope, employee.branchId)) {
    return { error: NextResponse.json({ ok: false, message: "Scanner access does not match your current employee branch. Ask the Owner to review your account." }, { status: 403 }) };
  }
  const stationManageScope = authorization["cameras.manage"];
  const branchStationManage = Boolean(stationManageScope && canAccessBranch(stationManageScope, employee.branchId));
  return { tenant, employee, branchStationManage };
}

export async function GET(request: Request) {
  const context = await scannerContext(request);
  if ("error" in context) return context.error;
  const { tenant, employee, branchStationManage } = context;
  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "employee-stock-scan-read", limit: 180, windowSeconds: 60 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many scanner requests." }, { status: 429, headers: rateLimitHeaders(rate) });
    const history = await pool.query(
      `SELECT m.id::text AS id, i.sku, i.barcode, i.name AS "itemName", i.unit,
              m.quantity::float8 AS quantity, m.new_quantity::float8 AS "remainingQuantity",
              m.created_at::text AS "createdAt",
              EXISTS (
                SELECT 1 FROM inventory_movements reversal
                WHERE reversal.company_id = m.company_id
                  AND reversal.reversal_of_movement_id = m.id
              ) AS voided,
              (m.created_at > now() - interval '5 minutes' AND NOT EXISTS (
                SELECT 1 FROM inventory_movements reversal
                WHERE reversal.company_id = m.company_id
                  AND reversal.reversal_of_movement_id = m.id
              )) AS "canVoid"
       FROM inventory_movements m
       JOIN inventory_items i ON i.company_id = m.company_id AND i.id = m.item_id
       WHERE m.company_id = $1 AND m.branch_id = $2 AND m.created_by_user_id = $3
         AND m.movement_type = 'STOCK_OUT' AND m.source = 'BARCODE'
         AND m.reference = 'Employee stock scanner'
       ORDER BY m.created_at DESC LIMIT 20`,
      [tenant.companyId, employee.branchId, tenant.userId],
    );
    return NextResponse.json({
      ok: true,
      organization: { name: tenant.companyName },
      employee,
      capabilities: { branchStationManage },
      history: history.rows,
    }, { headers: { ...rateLimitHeaders(rate), "Cache-Control": "no-store, private" } });
  } catch (error) {
    console.error("Employee stock scan page failed:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to load the stock scanner." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const context = await scannerContext(request);
  if ("error" in context) return context.error;
  const { tenant, employee } = context;
  let body: { movementId?: unknown };
  try { body = await request.json() as typeof body; }
  catch { return NextResponse.json({ ok: false, message: "Invalid void request." }, { status: 400 }); }
  if (typeof body.movementId !== "string" || !inventoryUuidPattern.test(body.movementId)) {
    return NextResponse.json({ ok: false, message: "The stock scan is invalid." }, { status: 400 });
  }

  try {
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "employee-stock-scan-void", limit: 20, windowSeconds: 300 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Too many void attempts. Please wait before trying again." }, { status: 429, headers: rateLimitHeaders(rate) });
    const trace = requestSecurityContext(request);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const originalResult = await client.query<{
        id: string; itemId: string; quantity: number; barcode: string | null; createdAt: string; reversalId: string | null;
      }>(
        `SELECT m.id::text AS id, m.item_id::text AS "itemId", m.quantity::float8 AS quantity,
                m.barcode, m.created_at::text AS "createdAt", reversal.id::text AS "reversalId"
         FROM inventory_movements m
         LEFT JOIN inventory_movements reversal
           ON reversal.company_id = m.company_id AND reversal.reversal_of_movement_id = m.id
         WHERE m.company_id = $1 AND m.branch_id = $2 AND m.id = $3
           AND m.created_by_user_id = $4 AND m.movement_type = 'STOCK_OUT'
           AND m.source = 'BARCODE' AND m.reference = 'Employee stock scanner'
         FOR UPDATE OF m`,
        [tenant.companyId, employee.branchId, body.movementId, tenant.userId],
      );
      const original = originalResult.rows[0];
      if (!original) throw new Error("VOID_NOT_ALLOWED");
      if (original.reversalId) throw new Error("ALREADY_VOIDED");
      if (Date.now() - new Date(original.createdAt).getTime() > 5 * 60_000) throw new Error("VOID_EXPIRED");
      const stockResult = await client.query<{ quantity: number }>(
        `SELECT quantity::float8 AS quantity FROM inventory_branch_stocks
         WHERE company_id = $1 AND branch_id = $2 AND item_id = $3 FOR UPDATE`,
        [tenant.companyId, employee.branchId, original.itemId],
      );
      const previous = stockResult.rows[0]?.quantity;
      if (previous === undefined) throw new Error("STOCK_NOT_FOUND");
      const next = Math.round((previous + original.quantity) * 10_000) / 10_000;
      await client.query(
        `UPDATE inventory_branch_stocks SET quantity = $4, updated_at = now()
         WHERE company_id = $1 AND branch_id = $2 AND item_id = $3`,
        [tenant.companyId, employee.branchId, original.itemId, next],
      );
      const reversal = await client.query<{ id: string }>(
        `INSERT INTO inventory_movements (
           company_id, branch_id, item_id, movement_type, quantity, previous_quantity,
           new_quantity, reference, note, barcode, source, created_by_user_id, reversal_of_movement_id
         ) VALUES ($1,$2,$3,'VOID_REVERSAL',$4,$5,$6,$7,'Employee voided accidental scan',$8,'BARCODE',$9,$10)
         RETURNING id::text AS id`,
        [tenant.companyId, employee.branchId, original.itemId, original.quantity, previous, next,
          `Void of ${original.id}`, original.barcode, tenant.userId, original.id],
      );
      await client.query(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
         VALUES ($1,$2,'inventory.employee_scan_voided','inventory_movement',$3,$4,$5,
                 jsonb_build_object('branchId',$6::text,'employeeId',$7::text,'originalMovementId',$8::text,'quantity',$9::numeric,'restoredQuantity',$10::numeric))`,
        [tenant.companyId, tenant.userId, reversal.rows[0].id, trace.requestId, trace.ipHash,
          employee.branchId, employee.employeeId, original.id, original.quantity, next],
      );
      await client.query("COMMIT");
      return NextResponse.json({ ok: true, voidedMovementId: original.id, reversalMovementId: reversal.rows[0].id, restoredQuantity: original.quantity, currentQuantity: next }, { headers: rateLimitHeaders(rate) });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "VOID_NOT_ALLOWED") return NextResponse.json({ ok: false, message: "You can only void your own stock scan from this branch." }, { status: 403 });
    if (message === "ALREADY_VOIDED" || (error && typeof error === "object" && "code" in error && error.code === "23505")) return NextResponse.json({ ok: false, message: "This stock scan has already been voided." }, { status: 409 });
    if (message === "VOID_EXPIRED") return NextResponse.json({ ok: false, message: "The 5-minute void period has expired. Ask an inventory administrator to make an adjustment." }, { status: 409 });
    if (message === "STOCK_NOT_FOUND") return NextResponse.json({ ok: false, message: "The branch stock record is unavailable." }, { status: 409 });
    console.error("Employee stock scan void failed:", message || "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to void this stock scan." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const context = await scannerContext(request);
  if ("error" in context) return context.error;
  const { tenant, employee } = context;
  try {
    const body = await request.json() as { barcode?: unknown; quantity?: unknown };
    const barcode = parseBarcode(body.barcode);
    const quantity = body.quantity === undefined || body.quantity === "" ? 1 : parseQuantity(body.quantity);
    if (quantity > 1000) return NextResponse.json({ ok: false, message: "Quantity cannot exceed 1,000 in one scan." }, { status: 400 });
    const rate = await consumeRateLimit({ request, companyId: tenant.companyId, subject: tenant.userId, policy: "employee-stock-scan-write", limit: 180, windowSeconds: 60 });
    if (!rate.allowed) return NextResponse.json({ ok: false, message: "Scanner is sending too quickly. Pause briefly and try again." }, { status: 429, headers: rateLimitHeaders(rate) });
    const trace = requestSecurityContext(request);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const item = await client.query<{ id: string; sku: string; name: string; unit: string }>(
        `SELECT id::text AS id, sku, name, unit FROM inventory_items
         WHERE company_id = $1 AND barcode = $2 AND active = true AND deleted_at IS NULL
         LIMIT 1`,
        [tenant.companyId, barcode],
      );
      const selected = item.rows[0];
      if (!selected) throw new Error("BARCODE_NOT_FOUND");
      const duplicate = await client.query(
        `SELECT id FROM inventory_movements
         WHERE company_id = $1 AND branch_id = $2 AND item_id = $3
           AND created_by_user_id = $4 AND barcode = $5
           AND movement_type = 'STOCK_OUT' AND source = 'BARCODE'
           AND created_at > clock_timestamp() - interval '800 milliseconds'
         LIMIT 1`,
        [tenant.companyId, employee.branchId, selected.id, tenant.userId, barcode],
      );
      if (duplicate.rowCount) throw new Error("DUPLICATE_SCAN");
      await client.query(
        `INSERT INTO inventory_branch_stocks (company_id, branch_id, item_id)
         VALUES ($1,$2,$3) ON CONFLICT (company_id, branch_id, item_id) DO NOTHING`,
        [tenant.companyId, employee.branchId, selected.id],
      );
      const stock = await client.query<{ quantity: number }>(
        `SELECT quantity::float8 AS quantity FROM inventory_branch_stocks
         WHERE company_id = $1 AND branch_id = $2 AND item_id = $3 FOR UPDATE`,
        [tenant.companyId, employee.branchId, selected.id],
      );
      const previous = stock.rows[0]?.quantity ?? 0;
      const next = Math.round((previous - quantity) * 10_000) / 10_000;
      if (next < 0) throw new Error("INSUFFICIENT_STOCK");
      await client.query(
        `UPDATE inventory_branch_stocks SET quantity = $4, updated_at = now()
         WHERE company_id = $1 AND branch_id = $2 AND item_id = $3`,
        [tenant.companyId, employee.branchId, selected.id, next],
      );
      const movement = await client.query<{ id: string }>(
        `INSERT INTO inventory_movements (
           company_id, branch_id, item_id, movement_type, quantity, previous_quantity,
           new_quantity, reference, barcode, source, created_by_user_id
         ) VALUES ($1,$2,$3,'STOCK_OUT',$4,$5,$6,'Employee stock scanner',$7,'BARCODE',$8)
         RETURNING id::text AS id`,
        [tenant.companyId, employee.branchId, selected.id, quantity, previous, next, barcode, tenant.userId],
      );
      await client.query(
        `INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, request_id, ip_hash, metadata)
         VALUES ($1,$2,'inventory.employee_stock_consumed','inventory_movement',$3,$4,$5,
                 jsonb_build_object('branchId',$6::text,'employeeId',$7::text,'itemId',$8::text,'quantity',$9::numeric,'remainingQuantity',$10::numeric))`,
        [tenant.companyId, tenant.userId, movement.rows[0].id, trace.requestId, trace.ipHash,
          employee.branchId, employee.employeeId, selected.id, quantity, next],
      );
      await client.query("COMMIT");
      return NextResponse.json({ ok: true, item: { ...selected, barcode }, deductedQuantity: quantity, remainingQuantity: next, movementId: movement.rows[0].id }, { headers: rateLimitHeaders(rate) });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  } catch (error) {
    if (error instanceof InventoryInputError) return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    const message = error instanceof Error ? error.message : "";
    if (message === "BARCODE_NOT_FOUND") return NextResponse.json({ ok: false, message: "Barcode is not registered in your company inventory." }, { status: 404 });
    if (message === "DUPLICATE_SCAN") return NextResponse.json({ ok: false, code: "DUPLICATE_SCAN", message: "Duplicate scan ignored. Scan again after a moment if you need another unit." }, { status: 409 });
    if (message === "INSUFFICIENT_STOCK") return NextResponse.json({ ok: false, message: "Not enough stock is available in your assigned branch." }, { status: 409 });
    console.error("Employee stock deduction failed:", message || "Unknown error");
    return NextResponse.json({ ok: false, message: "Unable to deduct this stock item." }, { status: 500 });
  }
}
