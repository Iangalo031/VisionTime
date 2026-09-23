# VisionTime Cloud Hotfix v3.0.8

Deploy the included source files into the same VisionTime website that the
branch Agent uses, then publish that website to Netlify. This update is needed
even when no Cloudflare camera domain exists yet.

## What it changes

- A branch now has one visible **Branch workstation**. The secure internal
  `edge_agents` record still exists for authentication, but customers do not
  need to manage tokens or technical agent IDs.
- A new installation automatically retires older active test/reinstall
  records for that branch and disables their old camera rows.
- The Cameras page lists old records under **Previous setup records**. Use
  **Remove** or **Remove all** to clean up existing records made before this
  update. The current branch workstation cannot be removed by mistake.
- Camera cards are shown only for the current workstation, so an old test
  camera cannot be mistaken for the current branch camera.
- The current workstation card reports a separate **CCTV sync** state. This
  distinguishes an authenticated workstation heartbeat from delivery of the
  CCTV catalog to the website.
- The Cloudflare relay now targets the Agent's isolated local HLS port used by
  VisionTime Agent v3.0.8.

## Important: remote live video needs one VisionTime-owned domain

The camera catalog and health status can sync without a camera domain. Actual
live video on `visiontime.netlify.app` cannot connect directly to a CCTV or a
PC inside a branch network. For remote preview, configure Cloudflare once for
the VisionTime business—not once per customer:

```text
VISIONTIME_CAMERA_BASE_DOMAIN=cameras.your-visiontime-domain.com
CLOUDFLARE_API_TOKEN=...
CLOUDFLARE_ACCOUNT_ID=...
CLOUDFLARE_ZONE_ID=...
```

`VISIONTIME_CAMERA_BASE_DOMAIN` must be a subdomain of a domain/zone that
VisionTime owns and has added to Cloudflare. Do **not** enter
`visiontime.netlify.app` there. If there is no VisionTime-owned domain yet,
leave `VISIONTIME_CAMERA_BASE_DOMAIN` unset. The Agent and CCTV catalog still
work; website video will show that secure preview setup is pending.

Once the domain exists, reselect the same branch in the Agent (Change branch
→ sign in → choose the same branch). VisionTime refreshes the secure relay
configuration automatically; no customer needs to enter RTSP, HLS, tokens, or
camera paths.

Keep `SECURITY_HASH_KEY` configured for normal browser/staff API security.
The authenticated workstation routes in this hotfix use their own safe
agent-specific rate limits.

## After publishing

1. Install VisionTime Agent v3.0.8 at the branch.
2. In the Agent, click **Refresh status** and wait until **Cloud catalog ·
   CONNECTED** is shown.
3. On the website Cameras page, click **Refresh**.
4. Remove the old setup records shown under **Previous setup records**.

At that point the current branch camera card and health status should appear
on the website. Remote HLS playback will become available after the one-time
Cloudflare-domain setup above.
