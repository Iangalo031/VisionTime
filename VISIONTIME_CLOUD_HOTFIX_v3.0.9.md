# VisionTime Cloud Hotfix v3.0.9 — automatic no-domain HLS preview

Deploy this cloud hotfix before installing **VisionTime Agent v3.0.9** on a
branch PC.

## What this changes

- No `VISIONTIME_CAMERA_BASE_DOMAIN` is required.
- The Windows Agent starts MediaMTX locally and automatically creates the
  temporary website relay only when the branch has a CCTV.
- The Agent sends the generated relay address to VisionTime Cloud; the cloud
  validates that it is an HTTPS `trycloudflare.com` address before saving it.
- Website camera cards update their HLS preview automatically. No RTSP URL,
  stream key, MediaMTX port, or domain is shown to the customer.
- Existing named-tunnel installations remain compatible.

## Deploy

Copy the files in this hotfix ZIP into the root of the VisionTime web project,
preserving their paths, then deploy the web project to Netlify.

Do **not** add `VISIONTIME_CAMERA_BASE_DOMAIN` for this no-domain setup. If
there are existing optional Cloudflare named-tunnel variables, they may remain;
the v3.0.9 Agent falls back automatically when no managed token is returned.

## After deploy

1. Build and install `VisionTime-Agent-Windows-v3.0.9.zip` using Inno Setup 6.
2. Sign in, choose the branch and USB webcam, then add or reconnect CCTV.
3. Wait about 15–45 seconds while the Agent starts the local HLS relay and
   reports it to VisionTime Cloud.
4. Open **CCTV Monitoring**. The workstation should show **Website preview ·
   ONLINE**, and online camera cards should play automatically.

The no-domain relay URL is temporary and may change after a PC or Agent
restart. This is handled automatically; the customer does not need to perform
any configuration.
