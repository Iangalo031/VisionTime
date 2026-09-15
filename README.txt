VisionTime Inventory Admin Controls

1. Extract this ZIP into the VisionTime project root.
2. Add this private value to .env.local, choosing your own strong password:
   INVENTORY_DESTRUCTIVE_PASSWORD=your-strong-private-password
3. Restart npm run dev.

Only a user with company-wide inventory.manage permission can use Delete all.
Delete all archives active catalog items and preserves movement and audit history.
The normal green stock movement action remains the supported screen for setting stock adjustments.
