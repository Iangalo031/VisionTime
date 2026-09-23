# VisionTime Cloud Hotfix v3.0.8.3

Deploy this package over the VisionTime website source, then publish it to
Netlify. It includes all v3.0.8, v3.0.8.1, and v3.0.8.2 cloud fixes.

## Critical CCTV sync fix

The final CCTV catalog cleanup query now explicitly scopes the update to the
authenticated branch. Previously, the query received the branch parameter but
did not reference it in SQL. PostgreSQL then rejected the request with:

```
could not determine data type of parameter $2
```

That error rolled back the entire CCTV synchronization transaction after the
local Agent had already validated the stream. This hotfix fixes the parameter
binding and prevents a Branch Workstation from disabling camera records in a
different branch.

## Fixes included

- Agent-managed CCTV catalog sync does not require `CAMERA_CREDENTIALS_KEY`.
  Camera usernames and passwords remain only in the encrypted Windows vault.
- A saved local CCTV keeps its cloud record after an Agent reinstall or Branch
  Workstation replacement.
- The final stale-camera cleanup is correctly limited to the authenticated
  company, branch, and Branch Workstation.
- Older test/reinstall workstations and their stale camera cards remain hidden
  from normal monitoring and can be removed from **Previous setup records**.

## After Netlify deploys successfully

1. Open VisionTime Agent v3.0.8.
2. Click **Refresh status** once.
3. Wait 10–30 seconds for **Cloud catalog · CONNECTED**.
4. Refresh the Cameras page in VisionTime.

The current camera (for example, **bahay natin**) should appear under the
current Branch Workstation. No Agent reinstall, MediaMTX change, camera
password change, or new Edge Agent token is needed.

The PostgreSQL SSL-mode warning shown in the function log is separate from
this failure. It does not cause the CCTV synchronization rollback. It can be
addressed later by using `sslmode=verify-full` in the database connection URL
when the database provider supports it.

Camera health will work without a Cloudflare domain. Remote browser video still
requires the one-time VisionTime-owned Cloudflare domain setup.
