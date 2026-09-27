# VisionTime subscriptions, payments, and agent downloads

## 1. Apply the database migration

Run `VisionTime_Subscriptions.sql` once in Neon after the existing VisionTime migrations.

Then register your owner login as a platform administrator, or set the
`VISIONTIME_SUPER_ADMIN_EMAILS` environment variable to a comma-separated list
of owner email addresses.

## 2. Add the production environment variables

```env
NEXT_PUBLIC_SITE_URL=https://your-visiontime-domain
VISIONTIME_SUPER_ADMIN_EMAILS=owner@yourdomain.com

PAYMONGO_SECRET_KEY=sk_live_...

PAYPAL_CLIENT_ID=...
PAYPAL_CLIENT_SECRET=...
PAYPAL_MODE=live
```

Use PayMongo and PayPal webhook endpoints to mark a matching pending payment
as `PAID`, then activate the corresponding company subscription from
`/platform-admin`. Never trust a browser return URL as proof of payment.

## 3. Publish agent downloads

Upload the tested installers to a stable HTTPS download location first. Then
insert the current releases. Keep the SHA-256 value with each release.

```sql
INSERT INTO agent_releases (platform, version, download_url, sha256, instructions)
VALUES
  ('WINDOWS', '3.0.9', 'https://downloads.example.com/VisionTime-Agent-Windows-v3.0.9.exe', '<sha256>',
   'Download, install, sign in, choose your branch, select the USB webcam, then add CCTV.'),
  ('RASPBERRY_PI', '3.0.15', 'https://downloads.example.com/visiontime-agent-raspberrypi_3.0.15_bullseye_armhf.deb', '<sha256>',
   'Install the .deb, open VisionTime Agent, sign in, choose a branch, select the USB webcam, then add CCTV.');
```

Tenant owners can then open `/agent-downloads`; the website never exposes
agent tokens, RTSP URLs, or camera credentials.

## 4. Subscription rules included

- New tenant: 30-day free trial, one branch.
- Monthly: ₱799 per month.
- Annual: ₱8,630 per year (10% discounted from ₱9,588).
- Additional branch: ₱799 per branch.
- `/platform-admin`: owner-only subscription status and plan controls.

Before going live, configure PayMongo and PayPal webhooks and have the
platform administrator test a successful and a failed payment in sandbox.
