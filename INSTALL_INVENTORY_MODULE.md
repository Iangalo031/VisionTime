# VisionTime Inventory Module 1.0

This overlay adds company-level items with separate stock, movements, reorder suggestions, and purchase orders for every authorized branch.

## 1. Extract the overlay

Stop the development server with `Ctrl+C`, then run:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
tar -xf "%USERPROFILE%\Downloads\VisionTime_Inventory_Module_1.0.zip" -C .
```

The overlay does not replace `.env.local` and does not create sample inventory.

## 2. Run the Neon migration

Open `VisionTime_Inventory_Module.sql`, copy all content, paste it into Neon SQL Editor, and click **Run**.

Expected on a clean VisionTime database:

- `visiontime_table_count = 44`
- `inventory_items_ready = true`
- `branch_stocks_ready = true`
- `purchase_orders_ready = true`
- `movements_append_only = true`
- `inventory_permission_count = 4`
- `owner_roles_with_inventory` is `1` or higher

If the total is greater than 44, use the individual `*_ready` checks to confirm this module and review whether unrelated tables still exist. Do not drop unknown tables with `CASCADE`.

## 3. Verify and start

```cmd
node scripts\phase10-security-audit.mjs
node scripts\inventory-module-audit.mjs
npm run build
npm run dev
```

Open `http://localhost:3000/inventory` or use **Dashboard → Inventory**.

## Barcode scanners

Use a USB or Bluetooth barcode scanner in keyboard/HID mode configured to send `Enter` after the barcode. Keep the Inventory page active. A fast barcode sequence is detected automatically; scanning only selects an item and opens the stock movement form. Quantity changes require confirmation.

## CSV import

Use `VisionTime_Inventory_Import_Template.csv` or download the template inside the Inventory page. Required columns are `sku` and `name`. `branch_code` is required only when `opening_stock` is greater than zero. Import is atomic: if one row is invalid, no item row is saved.
