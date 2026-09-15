# VisionTime Phase 10.5 — System Settings

Phase 10.5 activates the **Settings** item under **Administration**. It adds tenant-owned controls for company identity, attendance, recognition, payroll, branches, cameras, company Gmail, notifications, retention, and role permissions.

## Requirements

- Phases 1–10 are already installed.
- Your existing `.env.local` remains unchanged.
- Run commands in **Command Prompt (CMD)** from the VisionTime project folder.

## 1. Stop the local website

In the window running `npm run dev`, press `Ctrl+C`, then answer `Y` if Windows asks.

## 2. Extract this ZIP over the project

Example project folder:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
tar -xf "%USERPROFILE%\Downloads\VisionTime_Phase10_5_Settings.zip" -C .
```

If the ZIP was saved somewhere else, use its actual full path.

## 3. Run the Neon migration

Open `VisionTime_Phase10_5_Settings.sql`, copy all of it into the Neon SQL Editor, and click **Run**.

Expected verification:

- `visiontime_table_count` = `38`
- `notification_settings_ready` = `true`
- `settings_permission_ready` = `true`
- `owner_roles_with_settings` = at least `1`

The migration is safe to run again and does not create sample data.

## 4. Run both security checks

```cmd
node scripts\phase10-security-audit.mjs
node scripts\phase10-5-settings-audit.mjs
```

Both commands should end in `PASSED`.

## 5. Restart VisionTime

```cmd
npm run dev
```

Open `http://localhost:3000`, sign in as the company Owner, then use:

**Dashboard → Administration → Settings**

Direct address: `http://localhost:3000/settings`

## Quick checks

1. Change only the company contact phone, save it, then refresh.
2. Open **Recognition** and confirm the current thresholds are shown.
3. Open **Email & Data** and confirm the company Gmail still says **Verified for this company**.
4. Open **Access** and confirm the Owner role is marked **LOCKED**.
5. Open **Audit & Security** and confirm the settings change appears in the audit log.

## Important behavior

- Company data is isolated by `company_id` on the server.
- Only users with company-wide `settings.manage` permission can open or change Settings.
- The Owner role cannot be edited, preventing accidental lockout.
- Saving Attendance creates or updates the **Company Default** schedule and assigns it only to active employees without an existing active schedule.
- Recognition values reach the local worker on its next configuration refresh. Camera values change only when **Apply threshold and cooldown to every camera** is enabled.
- Retention and daily-summary policies are stored now; their scheduled cleanup/delivery workers belong to Phase 11 deployment.
