export class InventoryInputError extends Error {}

export const inventoryUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const movementTypes = new Set(["STOCK_IN", "STOCK_OUT", "ADJUSTMENT_IN", "ADJUSTMENT_OUT"]);
export const stockInTypes = new Set(["STOCK_IN", "ADJUSTMENT_IN", "ORDER_RECEIPT", "OPENING_STOCK", "TRANSFER_IN"]);

export type InventoryItemInput = {
  sku: string;
  barcode: string;
  name: string;
  description: string;
  category: string;
  unit: string;
  cost: number;
  sellingPrice: number | null;
  reorderLevel: number;
  targetStock: number;
};

export type InventoryCsvRow = InventoryItemInput & {
  branchCode: string;
  openingStock: number;
  rowNumber: number;
};

function textValue(value: unknown, label: string, maximum: number, required = false) {
  if (typeof value !== "string") {
    if (required) throw new InventoryInputError(`${label} is required.`);
    return "";
  }
  const trimmed = value.trim();
  if (required && !trimmed) throw new InventoryInputError(`${label} is required.`);
  if (trimmed.length > maximum) throw new InventoryInputError(`${label} is too long.`);
  return trimmed;
}

function decimalValue(value: unknown, label: string, options: { nullable?: boolean } = {}) {
  if ((value === "" || value === null || value === undefined) && options.nullable) return null;
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 999_999_999) {
    throw new InventoryInputError(`${label} must be a non-negative number.`);
  }
  return Math.round(number * 10_000) / 10_000;
}

export function parseItemInput(value: unknown): InventoryItemInput {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const reorderLevel = decimalValue(input.reorderLevel, "Reorder level") ?? 0;
  const targetStock = decimalValue(input.targetStock, "Target stock") ?? 0;
  if (targetStock < reorderLevel) {
    throw new InventoryInputError("Target stock must be equal to or higher than the reorder level.");
  }
  return {
    sku: textValue(input.sku, "SKU", 80, true).toUpperCase(),
    barcode: textValue(input.barcode, "Barcode", 120),
    name: textValue(input.name, "Item name", 180, true),
    description: textValue(input.description, "Description", 500),
    category: textValue(input.category, "Category", 100),
    unit: textValue(input.unit, "Unit", 24, true).toLowerCase(),
    cost: decimalValue(input.cost, "Cost") ?? 0,
    sellingPrice: decimalValue(input.sellingPrice, "Selling price", { nullable: true }),
    reorderLevel,
    targetStock,
  };
}

export function parseQuantity(value: unknown, label = "Quantity") {
  const quantity = decimalValue(value, label);
  if (quantity === null || quantity <= 0) throw new InventoryInputError(`${label} must be greater than zero.`);
  return quantity;
}

export function parseBarcode(value: unknown) {
  const barcode = textValue(value, "Barcode", 120, true);
  if (barcode.length < 3) throw new InventoryInputError("Barcode must contain at least 3 characters.");
  if (!/^[\x20-\x7E]+$/.test(barcode)) throw new InventoryInputError("Barcode contains unsupported characters.");
  return barcode;
}

function parseCsvGrid(csv: string) {
  // Excel uses semicolons in some regional settings even when the file extension is .csv.
  const firstLine = csv.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.includes(",") ? "," : firstLine.includes(";") ? ";" : "\t";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];
    if (quoted) {
      if (character === '"' && csv[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === delimiter) {
      row.push(field);
      field = "";
    } else if (character === "\n") {
      row.push(field.replace(/\r$/, ""));
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }
  if (quoted) throw new InventoryInputError("CSV has an unclosed quoted value.");
  row.push(field.replace(/\r$/, ""));
  if (row.some((cell) => cell.trim())) rows.push(row);
  return rows;
}

export const inventoryCsvHeader = "sku,barcode,name,category,unit,cost,selling_price,reorder_level,target_stock,branch_code,opening_stock,description";

export function parseInventoryCsv(csvText: unknown): InventoryCsvRow[] {
  if (typeof csvText !== "string" || !csvText.trim()) throw new InventoryInputError("Choose a non-empty CSV file.");
  if (new TextEncoder().encode(csvText).byteLength > 1_500_000) throw new InventoryInputError("CSV file must be 1.5 MB or smaller.");
  const parsedGrid = parseCsvGrid(csvText.replace(/^\uFEFF/, ""));
  // Excel may prepend sep=, when a file is edited and saved in some locales.
  const grid = parsedGrid[0]?.length === 1 && /^sep=.$/i.test(parsedGrid[0][0].trim()) ? parsedGrid.slice(1) : parsedGrid;
  if (grid.length < 2) throw new InventoryInputError("CSV must include a header and at least one item row.");
  if (grid.length > 1001) throw new InventoryInputError("CSV import is limited to 1,000 item rows at a time.");

  const headers = grid[0].map((header) => header.trim().toLowerCase());
  for (const required of ["sku", "name"]) {
    if (!headers.includes(required)) throw new InventoryInputError(`CSV is missing the ${required} column.`);
  }
  const read = (cells: string[], name: string) => cells[headers.indexOf(name)]?.trim() ?? "";
  const seenSkus = new Set<string>();
  const seenBarcodes = new Set<string>();

  return grid.slice(1).map((cells, rowIndex) => {
    const rowNumber = rowIndex + 2;
    try {
      const item = parseItemInput({
        sku: read(cells, "sku"), barcode: read(cells, "barcode"), name: read(cells, "name"),
        category: read(cells, "category"), unit: read(cells, "unit") || "pcs",
        cost: read(cells, "cost") || 0, sellingPrice: read(cells, "selling_price"),
        reorderLevel: read(cells, "reorder_level") || 0, targetStock: read(cells, "target_stock") || 0,
        description: read(cells, "description"),
      });
      const openingStock = decimalValue(read(cells, "opening_stock") || 0, "Opening stock") ?? 0;
      const branchCode = textValue(read(cells, "branch_code"), "Branch code", 40).toUpperCase();
      if (openingStock > 0 && !branchCode) throw new InventoryInputError("Branch code is required when opening stock is provided.");
      if (seenSkus.has(item.sku)) throw new InventoryInputError(`Duplicate SKU ${item.sku} in this file.`);
      if (item.barcode && seenBarcodes.has(item.barcode)) throw new InventoryInputError(`Duplicate barcode ${item.barcode} in this file.`);
      seenSkus.add(item.sku);
      if (item.barcode) seenBarcodes.add(item.barcode);
      return { ...item, branchCode, openingStock, rowNumber };
    } catch (error) {
      if (error instanceof InventoryInputError) throw new InventoryInputError(`Row ${rowNumber}: ${error.message}`);
      throw error;
    }
  });
}
