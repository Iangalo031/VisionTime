# VisionTime Cloud Hotfix v3.0.8.2

Deploy this package over the VisionTime website source, then publish to
Netlify. It includes the complete v3.0.8 and v3.0.8.1 cloud fixes.

## Fixes included

- The CCTV catalog sync no longer requires `CAMERA_CREDENTIALS_KEY` for an
  Agent-managed camera. Camera usernames and passwords stay only in the
  encrypted Windows vault on the branch PC.
- A saved local CCTV can keep its ID after a reinstall or branch workstation
  replacement. The cloud now safely reclaims that same camera row for the
  current authenticated Branch Workstation instead of failing with a duplicate
  record error.
- Older test/reinstall workstations and their stale camera cards remain hidden
  from normal monitoring and can be removed from **Previous setup records**.

No change is needed to the CCTV camera, its password, MediaMTX process, or
VisionTime Agent v3.0.8 installer.

## After Netlify deploys successfully

1. Open VisionTime Agent v3.0.8.
2. Click **Refresh status** once.
3. Wait 10–30 seconds for **Cloud catalog · CONNECTED**.
4. Refresh the Cameras page in VisionTime.

The current CCTV should appear under the current Branch Workstation. It can
show camera health without a Cloudflare domain; remote browser video still
requires the one-time VisionTime-owned Cloudflare domain setup.
