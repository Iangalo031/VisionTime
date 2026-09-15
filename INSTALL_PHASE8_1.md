# VisionTime Phase 8.1 - Multi-tenant Company Gmail

Each company tenant configures its own Gmail sender inside VisionTime. Gmail App Passwords are encrypted before Neon stores them, and one company cannot read or use another company's credential.

## What this adds

- One tenant-scoped Gmail configuration per company
- AES-256-GCM encryption for Gmail App Passwords
- Company-admin Email Settings with Save, Test, and Disconnect controls
- `PRINT`, `EMAIL`, or `BOTH` payslip delivery
- Single or batch PDF payslip email after payroll approval
- Delivery status, retry, audit, approval-permission, and branch-scope checks
- Print remains available even when Gmail is not configured

No extra npm package is required.

## 1. Install the ZIP overlay

Stop `npm run dev`. Open Command Prompt:

```cmd
cd /d "C:\Users\IanSelLocal\VisionTimeProjects\visiontime"
tar -xf "%USERPROFILE%\Downloads\VisionTime_Phase8_1_MultiTenant_Gmail.zip" -C .
```

If the ZIP is somewhere else, replace the ZIP path with its actual full path.

## 2. Run the Neon migration

Open `VisionTime_Phase8_1_MultiTenant_Gmail.sql`, paste all of it into Neon SQL Editor, and click **Run**.

Expected verification:

- `visiontime_table_count` is `37`
- `company_email_settings` appears in the second result
- the `payslip_email_*` columns also appear

The migration is safe if the earlier single-company Phase 8.1 SQL was already run: existing email-tracking columns are reused, and the tenant email table is added.

## 3. Generate the server encryption key

Run this once in Command Prompt:

```cmd
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Copy the generated value. From the project folder:

```cmd
notepad .env.local
```

Add this line:

```dotenv
EMAIL_CREDENTIALS_KEY=PASTE_THE_GENERATED_VALUE_HERE
```

Important:

- This is the only global email-related secret in `.env.local`.
- Do not add tenant Gmail addresses or Gmail App Passwords to `.env.local`.
- Do not use a `NEXT_PUBLIC_*` variable.
- Keep a secure backup of this key. Do not change it after tenants save credentials, or their saved App Passwords cannot be decrypted.
- Do not paste this key into chat or commit `.env.local` to Git.

## 4. Restart VisionTime

```cmd
npm run dev
```

Open `http://localhost:3000/payroll`.

## 5. Configure Gmail for each company tenant

Sign in to the correct company. The user must have company-wide Payroll Approval permission.

1. Open **Payroll > Settings**.
2. Under **Company Gmail sender**, enter that company's:
   - Gmail address
   - sender name
   - Gmail App Password
3. Click **Save & test connection**.
4. Wait for `Verified for this company`.
5. Select `EMAIL` or `BOTH` under Payslip delivery.
6. Save the settings.

Repeat these steps while signed in to each different tenant. Each configuration is saved using that tenant's `company_id`.

## Gmail App Password

The company must enable Google 2-Step Verification and create an App Password named `VisionTime`. Use the generated 16-character App Password, not the normal Gmail password.

Official Google instructions: https://support.google.com/mail/answer/185833?hl=en

The connection test signs in to Gmail and immediately disconnects. It does not send an email.

## 6. Test one payslip

1. Confirm the employee has a valid email under **Employees**.
2. Use a test payroll period first.
3. Submit and approve the payroll.
4. Click the envelope beside one employee.
5. Confirm the employee received the correct PDF.
6. Use **Send payslips** when ready to send every unsent payslip in that approved period.

Already-sent records are skipped by the batch button. The green envelope provides a confirmed resend. Printing always remains available.

## Netlify later

Add the same `EMAIL_CREDENTIALS_KEY` value to the Netlify site's environment variables before deployment. It must match the key that encrypted existing tenant credentials.

Gmail is practical for local testing and smaller delivery volumes. For high-volume SaaS use, a transactional email provider with tenant sender verification is more reliable.
