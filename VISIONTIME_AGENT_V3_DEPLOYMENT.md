# VisionTime Agent v3.0 deployment

This one-time owner deployment makes the Windows customer flow work without
tokens, camera URLs, stream paths, or manual configuration.

1. Apply VisionTime_Agent_V3.sql to the production database.
2. Deploy this web application with the existing authentication and encryption
   environment variables.
3. Configure the server-owned Cloudflare credentials below for remote CCTV
   monitoring. They are never entered by a customer:

    CLOUDFLARE_API_TOKEN=
    CLOUDFLARE_ACCOUNT_ID=
    CLOUDFLARE_ZONE_ID=
    VISIONTIME_CAMERA_BASE_DOMAIN=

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
