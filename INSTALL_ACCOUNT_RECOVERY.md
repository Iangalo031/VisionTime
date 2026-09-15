# VisionTime Account Recovery Update

This overlay adds a secure Forgot Password and Reset Password flow to the existing Better Auth installation.

## Included

- Forgot password link on the login page
- Generic reset-request response to prevent account discovery
- Gmail-delivered reset link from the VisionTime system account
- One-time token with a 15-minute expiration
- Minimum 10-character password
- Existing session revocation after reset
- Database-backed Better Auth rate limits
- No tenant credential exposure and no new SQL migration

## 1. Extract

Stop the development server, then run:

```cmd
cd /d C:\Users\IanSelLocal\VisionTimeProjects\visiontime
tar -xf "%USERPROFILE%\Downloads\VisionTime_Account_Recovery_Update.zip" -C .
```

## 2. Configure the system Gmail

Open the existing environment file:

```cmd
notepad .env.local
```

Add these variables without removing the existing values:

```dotenv
AUTH_GMAIL_USER=YOUR_VISIONTIME_SYSTEM_GMAIL
AUTH_GMAIL_APP_PASSWORD=YOUR_16_CHARACTER_GOOGLE_APP_PASSWORD
AUTH_EMAIL_FROM_NAME=VisionTime Security
```

Use a Google App Password, not the normal Gmail password. Do not share the App Password or include it in screenshots.

The system Gmail is used only for account recovery. Company Gmail settings inside Payroll remain tenant-specific and unchanged.

## 3. Verify and start

```cmd
node scripts\account-recovery-audit.mjs
npm run dev
```

Expected audit result:

```text
VisionTime account recovery audit: PASSED
```

Open `http://localhost:3000/login`, select **Forgot password?**, and test with a registered account email.

No Neon SQL migration is required because Better Auth already stores one-time tokens in `auth_verification`.
