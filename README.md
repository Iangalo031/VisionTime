# VisionTime v3.0

VisionTime v3 is a branch attendance and CCTV-monitoring system designed for a
zero-config customer setup:

1. Install VisionTime Agent on the branch PC.
2. Sign in.
3. Choose the branch and USB attendance webcam.
4. Add CCTV cameras for monitoring.

Customers never need an RTSP URL, MediaMTX setting, edge token, stream path,
or camera ID. USB webcam attendance and CCTV monitoring are intentionally
separate.

## Deliverables

- `VisionTime_Agent_V3.sql` — database migration.
- `VISIONTIME_AGENT_V3_DEPLOYMENT.md` — one-time owner deployment guide.
- `VISIONTIME_AGENT_V3_RELEASE.md` — verified updater ZIP hash and release SQL.
- `visiontime-agent-windows/` — Windows installer source, tray app,
  encrypted local vault, recognition service, MediaMTX manager, and updater.

## Validate the web app

```bash
npm ci
npm run typecheck
npm run audit
npm run build -- --webpack
```

The deployment guide lists the server-only Cloudflare variables needed to
publish secure remote HLS previews. The Windows release is built with Inno
Setup 6 from `visiontime-agent-windows/VisionTimeAgentSetup.iss`.
