# VisionTime Phase 2 — Company onboarding

This package adds the first real multi-tenant onboarding flow to the existing
VisionTime Next.js project.

## What it adds

- Company and main branch creation
- Better Auth account link to the `users` table
- Automatic company-wide `Owner` role
- Automatic assignment of every seeded permission
- Audit log entry for onboarding
- Tenant-scoped dashboard queries
- Server-side redirects between login, onboarding, and dashboard

No `.env.local` file or secret is included in this package.

## Install on Windows Command Prompt

1. Stop the development server with `Ctrl+C`.
2. Place the ZIP in your normal Downloads folder.
3. Open **Command Prompt** and run:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
tar -xf "%USERPROFILE%\Downloads\VisionTime_Phase2_Onboarding.zip" -C .
```

The extraction replaces only the included VisionTime source files.

## Run the Phase 2 database migration

Open `VisionTime_Phase2_Onboarding.sql` in Notepad:

```cmd
notepad VisionTime_Phase2_Onboarding.sql
```

Copy all of it into the Neon SQL Editor and click **Run**. The verification
result should show two rows:

- `auth_provider`
- `auth_subject`

Do this before restarting the app, because the new server routes use these
columns.

## Start and use the onboarding page

Back in Command Prompt:

```cmd
npm run dev
```

Open `http://localhost:3000` and sign in with the Better Auth account you
already created. VisionTime will redirect the account to `/onboarding`.

Enter:

- Company name
- Main branch name
- Branch code (the default `MAIN` is fine)
- Branch address (optional)

Click **Create workspace** once. A successful setup redirects to the dashboard.

## Verify in Neon after onboarding

Run this in Neon SQL Editor:

```sql
SELECT
  c.name AS company,
  b.name AS main_branch,
  u.email,
  r.name AS role,
  count(rp.permission_code)::int AS permission_count
FROM users u
JOIN companies c ON c.id = u.company_id
JOIN branches b ON b.company_id = c.id AND b.branch_code = 'MAIN'
JOIN user_roles ur ON ur.company_id = u.company_id AND ur.user_id = u.id
JOIN roles r ON r.id = ur.role_id
JOIN role_permissions rp ON rp.role_id = r.id
WHERE u.auth_provider = 'better-auth'
GROUP BY c.name, b.name, u.email, r.name
ORDER BY c.name;
```

Expected for the first workspace: role `Owner` and permission count `24`.

## Safety notes

- Never post or screenshot `.env.local`, database URLs, or the Better Auth
  secret.
- The onboarding operation uses one PostgreSQL transaction. If any database
  step fails, the company, branch, role, and user records are rolled back.
- Dashboard workforce queries are filtered by the signed-in account's
  `company_id`.
