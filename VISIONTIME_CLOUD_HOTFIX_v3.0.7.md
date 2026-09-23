# VisionTime Cloud Hotfix v3.0.7

Deploy the included `src` files to the same VisionTime website that the Agent
uses (currently the `appUrl` saved during login), then publish the website to
Netlify.

This hotfix keeps the authenticated Agent heartbeat, CCTV catalog sync,
update check, and attendance-event sync rate-limited without depending on the
browser-session `SECURITY_HASH_KEY`. It fixes a workstation that can sync
employees but still show **Cloud connection OFFLINE** because its heartbeat
endpoint was blocked during server security-key setup.

The existing `SECURITY_HASH_KEY` should still remain configured for browser
and staff-facing API security. Generate one with:

```text
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

`VISIONTIME_CAMERA_BASE_DOMAIN` is not needed for the Agent to connect to the
VisionTime Cloud. Leave it unset until a Cloudflare-managed domain exists. It
is only used to create remote CCTV preview addresses such as
`vt-<workstation-id>.your-domain.com`.

After Netlify is deployed, leave the Agent open for up to 30 seconds or press
**Refresh status**. The Cloud connection card should become **CONNECTED**.
