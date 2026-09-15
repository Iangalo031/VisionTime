# VisionTime Phase 10 — Security

Phase 10 adds:

- a company-scoped Audit Logs screen;
- append-only protection for audit logs;
- durable Neon rate limiting for sensitive API routes;
- CSRF/origin and request-size protection;
- secure browser headers and request IDs;
- tenant, authorization, and embedded-secret checks.

No sample records are created.

## 1. Stop the local website

In the CMD window running `npm run dev`, press `Ctrl+C`. If CMD asks:

```text
Terminate batch job (Y/N)?
```

type `Y` and press Enter.

## 2. Extract Phase 10 into the project

Open CMD and run:

```bat
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime"
tar -xf "%USERPROFILE%\Downloads\VisionTime_Phase10_Security.zip" -C .
```

If the ZIP was saved in another folder, replace the ZIP path with its actual location.

## 3. Run the Neon migration

Open `VisionTime_Phase10_Security.sql`, copy everything, paste it into the Neon SQL Editor, then click **Run**.

Expected verification results:

```text
visiontime_table_count = 38
rate_limit_table_ready = true
rate_limit_function_ready = true
audit_logs_append_only = true
```

The migration is safe to run again if necessary.

## 4. Create the security hashing key

In CMD, run:

```bat
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Copy the generated value. Open `.env.local` in the project and add:

```dotenv
SECURITY_HASH_KEY=paste-the-generated-value-here
```

Important:

- Keep this value private, just like the database password and encryption keys.
- Do not add quotation marks or spaces around it.
- Do not replace the existing `BETTER_AUTH_SECRET`, `CAMERA_CREDENTIALS_KEY`, or `EMAIL_CREDENTIALS_KEY`.
- The same key will be added to Netlify environment variables during Phase 11.

## 5. Run the security audit

Still inside the project folder, run:

```bat
node scripts\phase10-security-audit.mjs
```

The first line should be:

```text
VisionTime Phase 10 security audit: PASSED
```

## 6. Start VisionTime

```bat
npm run dev
```

Open:

```text
http://localhost:3000
```

Sign in, then click **Audit Logs** on the dashboard. You can also open:

```text
http://localhost:3000/audit-logs
```

## 7. Quick checks

1. The Audit Logs page loads without an error.
2. Date, action, entity, and search filters work.
3. Click a log row to inspect its safe metadata.
4. Open Reports and export a report. Refresh Audit Logs and look for `reports.exported`.
5. A branch-scoped manager must not see another branch's branch-tagged logs.
6. Users without `audit_logs.view` must receive an access-denied response.

Audit logs are intentionally append-only. Ordinary application users and routes cannot edit or delete them.

## Troubleshooting

### `Unable to load audit logs. Run the Phase 10 SQL migration first.`

Run `VisionTime_Phase10_Security.sql` in Neon, then restart `npm run dev`.

### `SECURITY_HASH_KEY or a strong BETTER_AUTH_SECRET is required.`

Check that `SECURITY_HASH_KEY` is present in `.env.local`, has no surrounding quotes, and then restart the website.

### `Too many requests`

Wait for the displayed retry period. This is the new rate limiter protecting the application.

### Audit Logs is not visible on the dashboard

Refresh the page after restarting the dev server. The account also needs the `audit_logs.view` permission.
