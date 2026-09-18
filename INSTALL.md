# VisionTime PH loading overlay

Baseline: `visiontime-source.zip` uploaded September 14, 2026; SHA-256 `402faf630f227aaedaa295b4a510ade8ce819a8e390c5baf8e2b9c03db6a6e0d`. This is a patch to that source, not a full website ZIP. Install on a project with the same original files. If your deployed source is newer, merge the edits by hand rather than forcing this patch.

## Install on Windows (PowerShell)

1. Back up your current VisionTime folder or make a git commit. Extract this ZIP into a separate folder.
2. Open PowerShell in the extracted overlay folder. Run:

   ```powershell
   py -3 install_overlay.py "C:\path\to\visiontime"
   ```

   The installer checks the SHA-256 of each file it will replace, saves originals under `.visiontime-loading-backup-<timestamp>` inside your project, then installs the overlay. It stops if an existing file differs from the uploaded baseline. Review changed files before deploying.
3. Run `npm ci`, `npm run audit`, `npm run typecheck`, and `npm run build` inside the project. These last two checks require its npm dependencies.
4. In Neon SQL Editor, apply `VisionTime_Load_Performance.sql` **one statement at a time**, with autocommit, outside busy hours. `CREATE INDEX CONCURRENTLY` cannot run inside a transaction. Existing tables/data are not changed. The application works without the migration, but index-dependent queries can remain slow.
5. Deploy with your existing Netlify deployment method. Compare an authenticated dashboard and Attendance first load in your browser's Network tab before and after; inspect `/api/dashboard/summary`, `/api/dashboard/agents`, and `/api/attendance?page=1`. Test a scanner login, Void, inventory, and another tenant as regression checks.

## Changes

- Dashboard loading shell appears while session/tenant authorization resolves. The metrics endpoint reads fresh attendance and caches the company counts for 45 seconds on the current server instance. It does not cache shared HTTP responses. Each request still performs session, tenant and permission checks.
- Online edge-agent presence loads independently and refreshes every 30 seconds while the tab is visible. No camera, tunnel, Pi, or LiveKit HTTP call is made by the dashboard. The supplied source contains no LiveKit dashboard call to delay.
- Attendance returns 50 employees per page, plus complete roster totals, and avoids a per-event timezone conversion in the event count query. Attendance polling occurs every 30 seconds while visible. Actions and audit paths are unchanged.
- The Cameras page starts HLS only when a user clicks Play live preview.

## Verification and limits

`npm run audit`: six existing VisionTime audits passed, including scanner and Inventory. Targeted mocked route tests passed for anonymous/tenant/scanner denial and company filters. Changed TypeScript/TSX files passed syntax transpilation. A full `npm run typecheck` / `npm run build` and live Neon latency test could not run in this environment because the source archive has no `node_modules` and the required npm packages are unavailable from the configured registry. Test those against your actual deployment before publishing. Instance-local count caching is best effort on Netlify; it cannot guarantee a global cache hit or a fixed speed improvement. This overlay does not alter schedule/settings endpoint caching because they are not called by the supplied dashboard, and auth/tenant/permission checks still necessarily reach Neon.

Rollback: restore files from the installer-created backup directory (or your git commit) and redeploy. Indexes can be kept; to remove them, run `DROP INDEX CONCURRENTLY IF EXISTS <index_name>;` for each index in the migration, outside a transaction.
