# VisionTime Agent v3.0.9 deployment

This one-time owner deployment makes the Windows customer flow work without
tokens, camera URLs, stream paths, or manual configuration.

1. Apply VisionTime_Agent_V3.sql to the production database.
2. Deploy this web application with the existing authentication and encryption
   environment variables.
3. Deploy the v3.0.9 cloud hotfix before publishing the v3.0.9 Windows Agent.
   No `VISIONTIME_CAMERA_BASE_DOMAIN`, customer domain, RTSP URL, or MediaMTX
   environment variable is required. The Agent automatically starts the local
   HLS service and reports its temporary website relay when a CCTV is online.
4. Build visiontime-agent-windows/VisionTimeAgentSetup.iss with Inno Setup
   6 and publish the resulting VisionTimeAgentSetup.exe.
5. Insert each approved Windows release into agent_releases with its public
   HTTPS download URL and SHA-256. The agent downloads updates only after
   verifying that hash.

Customer instructions are only:

1. Download VisionTime Agent.
2. Install.
3. Sign in.
4. Select branch.
5. Select USB webcam.
6. Add CCTV if needed.

## Operational rules enforced by v3

- USB webcam is the only attendance/recognition input.
- CCTV cameras are monitoring-only and cannot submit attendance events.
- Camera credentials stay in the encrypted local agent vault and never appear
  in a cloud API response or a generated MediaMTX configuration file.
- One hidden logical ATTENDANCE_STATION camera preserves the existing
  attendance audit trail without exposing a camera setup screen to customers.
- The Agent publishes only its private loopback HLS server to the automatic
  website relay; RTSP, MediaMTX API, recognition, and camera credentials stay
  on the branch PC.

## Optional future managed relay

An existing server-owned Cloudflare named-tunnel setup remains compatible, but
it is optional. Do not ask a customer to create a domain or enter any
Cloudflare setting. In the no-domain mode, the temporary preview address can
change after the Agent or PC restarts and VisionTime automatically syncs the
new address to the website.
