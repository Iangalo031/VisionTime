import { InventoryInputError, inventoryUuidPattern, parseQuantity } from './inventory';

export function parseManualLines(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > 200) throw new InventoryInputError('Choose 1–200 items.');
  const seen = new Set<string>();
  return value.map((raw) => {
    if (!raw || typeof raw !== 'object') throw new InventoryInputError('Invalid order line.');
    const { itemId, quantity, unitCost } = raw as Record<string, unknown>;
    if (typeof itemId !== 'string' || !inventoryUuidPattern.test(itemId) || seen.has(itemId)) throw new InventoryInputError('Invalid or duplicate item.');
    seen.add(itemId);
    if (unitCost === '' || unitCost == null || !['string', 'number'].includes(typeof unitCost)) throw new InventoryInputError('Unit cost is required.');
    const cost = Number(unitCost);
    if (!Number.isFinite(cost) || cost < 0 || cost > 999999) throw new InventoryInputError('Invalid unit cost.');
    if (!['string', 'number'].includes(typeof quantity)) throw new InventoryInputError('Quantity is required.');
    const qty = parseQuantity(quantity);
    if (qty > 999999) throw new InventoryInputError('Quantity is too large.');
    return { itemId, quantity: qty, unitCost: Math.round(cost * 10000) / 10000 };
  });
}
