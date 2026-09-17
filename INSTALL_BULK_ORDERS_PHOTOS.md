# VisionTime — Bulk manual orders and item photos

Overlay for the supplied VisionTime 10.10 inventory source. Back up your current project before replacing files. If you have newer changes in either inventory route or inventory-client.tsx, merge instead of overwriting those files.

## Install

1. Extract this ZIP into the project folder containing package.json (replace the included source files).
2. Run VisionTime_Inventory_Images.sql in the SAME Neon database/branch used by Netlify. This additive migration preserves all inventory data. Run it before deploying the new code.
3. Confirm Netlify has CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET configured for Functions. Keep actual values server-only; do not commit them. No new npm package is required.
4. Commit the source and push to GitHub. Wait for Netlify to publish.

## Use

- Inventory > Items now shows large horizontal rows with photos and stock details.
- Save a new item first, then click Upload / replace photo beside that item. JPEG, PNG and WebP, maximum 1.5 MB. Only company-wide inventory managers can upload.
- Photos belong to the company catalog and are shared across its branches. Stock remains branch-specific. Cloudinary delivery URLs are public: upload product photos only, not private documents.
- Inventory > Purchase orders > Bulk manual order. Search items, select one, choose quantity, Add to order. Edit quantity/cost in the cart and Save draft purchase order.
- All active catalog items can be ordered, including items with sufficient local stock. Maximum 200 unique items per order.
- Draft creation does not change stock. Receive all adds stock through the existing receiving workflow.
- Draft orders have an Edit order button. Each order has Download CSV with item, ordered_quantity, unit_cost, line_total, and OVERALL TOTAL.
- Replacing a photo does not delete the older Cloudinary asset. This update does not alter inventory reset or deletion behavior.

## Verification performed

- Production build completed successfully with dummy build-only settings; no live database mutations.
- node test-inventory-bulk.cjs passed order validation and upload access/format checks using mocks.
- Standalone TypeScript checking still reports the existing project's PostgreSQL typing and related implicit-any errors. The supplied next.config already skips build-time type checking; this update does not change that setting. New upload, manual-order, and bulk UI files produced no TypeScript errors.
- Live Cloudinary upload, actual Neon order persistence and interactive browser behavior require the smoke test below; they were not tested against your credentials.

## Smoke test after deploy

1. Select a test branch and upload a small product photo. Refresh; confirm it persists.
2. Create a draft containing two items, including one not low in stock. Confirm stock did not change.
3. Edit quantities and download CSV; compare line totals and overall total.
4. Receive the test order once; verify branch stock and movements. Do not receive twice.
5. With a branch-restricted account, confirm other branches cannot be selected/accessed and catalog photo management is unavailable.
6. If upload fails, check Cloudinary env settings and Netlify function logs without sharing secrets.

Do not reset inventory to install this update.
