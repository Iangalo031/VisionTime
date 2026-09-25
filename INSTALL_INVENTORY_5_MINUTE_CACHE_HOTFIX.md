# VisionTime Inventory 5-Minute Cache Hotfix

## What this fixes

The Inventory page and its authenticated API response were both configured for
only 15 seconds of browser caching. That is why the inventory request appeared
again after about 20 seconds even after the Netlify Function and Neon database
were moved to Singapore.

This hotfix changes both cache lifetimes to **5 minutes (300 seconds)**.
The cache remains private to the signed-in browser and is never shared between
companies, users, branches, or Netlify/CDN visitors.

## Fresh-stock behavior

- Opening or returning to Inventory within five minutes reuses the saved
  browser-session data instead of calling `/api/inventory` again.
- The Refresh button always performs a live database read.
- Creating, editing, deleting, importing, receiving, or moving stock already
  forces a fresh read after the action succeeds.
- Barcode scan lookup remains live and is not cached.

Inventory changes made by another device can take up to five minutes to appear
on an already-open admin Inventory page. Use the Refresh button whenever an
immediate cross-device count is needed.

## Deploy

No SQL migration or environment-variable change is required. Deploy this
updated VisionTime source with the same Netlify method you already use, then
perform a hard refresh in the browser once.

## Verify

In the browser Network tab, an Inventory response should now contain:

```text
Cache-Control: private, max-age=300, must-revalidate
X-VisionTime-Cache: private-browser
```

After the first Inventory load, returning to Inventory within five minutes
should use the browser-session cache and should not make another live
`/api/inventory` request.
