# VisionTime Smart Cache Mode v10.10.5

This release reduces Netlify/API and Neon pressure without turning private
VisionTime data into a shared cache. It does not require a database migration.

## Security boundary

- Attendance, cameras, enrollment, and dashboard reads use a short-lived
  **private browser cache** that varies by the signed-in credentials. Netlify
  and other shared CDNs cannot reuse those responses between users.
- Agent/recognition configuration endpoints stay `no-store, private` because
  they contain camera connection information and face embeddings.
- The optional Windows edge worker and USB-only Pi keep their config cache only
  on their local disk. The Pi file is created with directory mode `0700` and
  file mode `0600`; it contains no raw face photos.
- `TIME_IN`, `TIME_OUT`, `REVIEW`, enrollment submission, and retry-queue posts
  are never cached. A real attendance event still posts to VisionTime
  immediately.

## What changed

| Component | v10.10.4 | Smart Cache v10.10.5 |
| --- | --- | --- |
| Windows edge worker heartbeat | every 2 minutes | every 5 minutes |
| Windows edge config download | every 5 minutes | at most every 15 minutes; protected local fallback for up to 24 hours |
| Windows camera status post | every 5 minutes | only after a health change, otherwise every 30 minutes |
| Pi recognition config | every 5 minutes | at most every 15 minutes; private local fallback for up to 24 hours |
| Attendance / Cameras / Face Enrollment | visible-tab polls | no permanent cloud polling; private browser response is reused until its short expiry |
| Dashboard | live `no-store` read | private browser response reused for 60 seconds |

For a normal active Windows edge worker with unchanged cameras, background
traffic falls from about **1,296 requests/day** in v10.10.4 to roughly
**432 requests/day**: 288 heartbeats, 96 config downloads, and 48 status posts.
The five-minute camera health probe is local and produces no VisionTime request
unless its result changed. Actual camera changes and attendance events naturally
add requests when they occur.

For a USB-webcam-only Pi branch, do not run an unused Windows edge worker at
all. That removes its background traffic entirely.

## 1. Deploy the website

No SQL is required.

```cmd
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime"
npm ci
npm run audit
npm run build
```

Deploy this source to the existing VisionTime Netlify site. Existing users can
continue working while their current browser response expires; a manual page
refresh always reaches the server.

## 2. Update the Raspberry Pi USB-only branch

Install the matching `VisionTime_Branch_Workstation_USB_Only_v1.0.2.zip` after
the site is deployed. The installer preserves the webcam-only attendance flow,
Bluetooth voice, local motion gate, and offline event queue. It adds the private
Pi config cache and sets its normal refresh to 15 minutes.

```bash
cd ~/Downloads
unzip -o VisionTime_Branch_Workstation_USB_Only_v1.0.2.zip
cd VisionTime_Branch_Workstation_USB_Only_v1.0.2/pi-branch-workstation
sudo ./install-visiontime-branch-workstation.sh
```

On first successful configuration sync, the Pi writes:

```text
/opt/visiontime-pi3/visiontime-recognition/data/recognition-config-cache.json
```

Do not copy, upload, or share this file. It is local private worker data.

Expected Pi journal lines:

```text
[smart-cache] Private Pi configuration cache ready (v1.0.0); remote refresh every 900s.
[smart-cache] Configuration refreshed locally; 1 camera(s), 1 employee(s).
[branch-station] USB-only attendance module ready (v1.0.2); CCTV fallback and preview are disabled
```

If the website briefly cannot be reached after a previous successful sync, the
Pi logs that it is using its protected local config cache. Attendance events
continue using the existing immediate-submit/local-retry behavior.

## 3. Optional Windows edge worker

Only do this if the Windows worker is still responsible for a real non-Pi CCTV
camera. Replace its `visiontime-edge.mjs` and `.env.edge.example` from this
release, then restart the worker while keeping its existing `.env.edge` token.

Optional `.env.edge` values:

```ini
VISIONTIME_EDGE_HEARTBEAT_SECONDS=300
VISIONTIME_EDGE_HEALTH_SECONDS=300
VISIONTIME_EDGE_CONFIG_REFRESH_SECONDS=900
VISIONTIME_EDGE_STATUS_SECONDS=1800
VISIONTIME_EDGE_CONFIG_CACHE_MAX_STALE_SECONDS=86400
```

The worker creates `visiontime-edge/data/edge-config-cache.json` locally. The
folder is ignored by source control and must remain private to that workstation.

If the branch only uses the Pi USB webcam, stop the obsolete Windows worker
instead of updating it; it has no attendance role in that deployment.

## Verify safely

On the deployed site, the `GET` response headers for the following authenticated
pages should show `Cache-Control: private` and `X-VisionTime-Cache:
private-browser`:

```text
/api/dashboard/summary
/api/attendance
/api/cameras
/api/face-enrollment
```

The following must remain `Cache-Control: no-store, private`:

```text
/api/edge/config
/api/edge/recognition/config
```

On the Pi, use:

```bash
sudo journalctl -fu visiontime-recognition -o cat
```

An accepted attendance event still logs an attendance result immediately. Do
not confuse a cached configuration refresh with cached attendance: the event
submission is intentionally live.
