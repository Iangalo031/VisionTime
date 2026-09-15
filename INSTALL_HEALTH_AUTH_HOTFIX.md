# VisionTime database-health authentication hotfix

This hotfix protects `/api/health/database` with the current Better Auth session and active company tenant context. It also prevents browser caching of database diagnostics.

## Install in CMD

Stop `npm run dev`, then run:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
tar -xf "%USERPROFILE%\Downloads\VisionTime_Phase10_Health_Auth_Hotfix.zip" -C .
node scripts\phase10-security-audit.mjs
node scripts\phase10-5-settings-audit.mjs
```

Both audits should display `PASSED`. No SQL migration or `.env.local` change is required.
