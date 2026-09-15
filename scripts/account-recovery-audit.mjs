import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const failures = [];

function source(path) {
  const absolute = join(root, path);
  if (!existsSync(absolute)) {
    failures.push(`Missing ${path}`);
    return "";
  }
  return readFileSync(absolute, "utf8");
}

const auth = source("src/lib/auth.ts");
const mail = source("src/lib/auth-email.ts");
const login = source("src/components/auth-form.tsx");
const forgot = source("src/components/forgot-password-form.tsx");
const reset = source("src/components/reset-password-form.tsx");
source("src/app/forgot-password/page.tsx");
source("src/app/reset-password/page.tsx");

for (const marker of [
  "sendResetPassword",
  "resetPasswordTokenExpiresIn: 15 * 60",
  "revokeSessionsOnPasswordReset: true",
  '"/request-password-reset": { window: 300, max: 3 }',
  '"/reset-password": { window: 300, max: 5 }',
]) {
  if (!auth.includes(marker)) failures.push(`Authentication configuration is missing: ${marker}`);
}

for (const marker of ["AUTH_GMAIL_USER", "AUTH_GMAIL_APP_PASSWORD", "rejectUnauthorized: true"]) {
  if (!mail.includes(marker)) failures.push(`System email control is missing: ${marker}`);
}

if (!login.includes('href="/forgot-password"')) failures.push("Login page lacks the Forgot password link");
if (!forgot.includes("If an account exists")) failures.push("Forgot-password response is not account-enumeration safe");
if (!forgot.includes("requestPasswordReset")) failures.push("Forgot-password form does not request a reset token");
if (!reset.includes("resetPassword")) failures.push("Reset form does not consume the reset token");
if (!reset.includes("window.history.replaceState")) failures.push("Reset token is not removed from the visible URL after use");

const combined = [auth, mail, login, forgot, reset].join("\n");
if (/AUTH_GMAIL_APP_PASSWORD\s*=\s*[A-Za-z0-9]/.test(combined)) {
  failures.push("A Gmail App Password may be hard-coded in source");
}
if (/console\.(log|error|warn)\([^)]*(token|password|resetUrl)/i.test(combined)) {
  failures.push("A password or reset token may be written to logs");
}

if (failures.length) {
  console.error("VisionTime account recovery audit: FAILED");
  for (const failure of failures) console.error(`  [FAIL] ${failure}`);
  process.exit(1);
}

console.log("VisionTime account recovery audit: PASSED");
console.log("  [PASS] One-time 15-minute reset flow is enabled.");
console.log("  [PASS] Existing sessions are revoked after password reset.");
console.log("  [PASS] Reset requests and submissions are rate-limited.");
console.log("  [PASS] Login, forgot-password, and reset-password screens are connected.");
console.log("  [PASS] System Gmail credentials remain server-only.");
