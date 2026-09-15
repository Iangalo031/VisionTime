import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import tls from "node:tls";
import { pool } from "@/lib/postgres";

type PayslipItem = {
  itemType: "EARNING" | "DEDUCTION";
  description: string;
  quantity: number | null;
  rate: number | null;
  amount: number;
};

type PayslipData = {
  recordId: string;
  companyName: string;
  companyAddress: string | null;
  currency: string;
  employeeName: string;
  employeeEmail: string;
  employeeNumber: string;
  position: string;
  branchName: string;
  periodName: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  periodStatus: string;
  salaryType: string;
  daysWorked: number;
  paidLeaveDays: number;
  hoursWorked: number;
  overtimeHours: number;
  lateMinutes: number;
  undertimeMinutes: number;
  absentDays: number;
  grossPay: number;
  totalDeductions: number;
  netPay: number;
  items: PayslipItem[];
};

type PdfLine = { text: string; bold?: boolean; size?: number; gap?: number };

function ascii(value: string) {
  return value.normalize("NFKD").replace(/[^\x20-\x7E]/g, "");
}

function pdfEscape(value: string) {
  return ascii(value).replace(/([\\()])/g, "\\$1");
}

function money(value: number, currency: string) {
  return `${currency} ${Number(value || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dateLabel(value: string) {
  return new Intl.DateTimeFormat("en-PH", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${value}T00:00:00Z`));
}

function splitText(value: string, maximum = 88) {
  const words = ascii(value).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (`${line} ${word}`.trim().length > maximum && line) {
      lines.push(line);
      line = word;
    } else {
      line = `${line} ${word}`.trim();
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

function buildPdf(data: PayslipData) {
  const earnings = data.items.filter((item) => item.itemType === "EARNING");
  const deductions = data.items.filter((item) => item.itemType === "DEDUCTION");
  const lines: PdfLine[] = [
    { text: data.companyName, bold: true, size: 20, gap: 24 },
    ...(data.companyAddress ? splitText(data.companyAddress).map((text) => ({ text, size: 9 })) : []),
    { text: "VISIONTIME PAYSLIP", bold: true, size: 12, gap: 22 },
    { text: `Employee: ${data.employeeName}`, bold: true, size: 12 },
    { text: `Employee no.: ${data.employeeNumber}    Position: ${data.position}` },
    { text: `Branch: ${data.branchName}    Salary type: ${data.salaryType}` },
    { text: `Payroll period: ${data.periodName}`, bold: true, gap: 18 },
    { text: `${dateLabel(data.periodStart)} to ${dateLabel(data.periodEnd)}    Pay date: ${dateLabel(data.payDate)}` },
    { text: `Days worked: ${data.daysWorked}    Paid leave: ${data.paidLeaveDays}    Hours: ${data.hoursWorked}    OT hours: ${data.overtimeHours}`, gap: 20 },
    { text: "EARNINGS", bold: true, size: 11, gap: 18 },
    ...earnings.flatMap((item) => splitText(`${item.description}  |  ${money(item.amount, data.currency)}`).map((text) => ({ text }))),
    { text: `GROSS PAY  |  ${money(data.grossPay, data.currency)}`, bold: true, gap: 20 },
    { text: "DEDUCTIONS", bold: true, size: 11, gap: 18 },
    ...(deductions.length
      ? deductions.flatMap((item) => splitText(`${item.description}  |  ${money(item.amount, data.currency)}`).map((text) => ({ text })))
      : [{ text: "No deductions recorded." }]),
    { text: `TOTAL DEDUCTIONS  |  ${money(data.totalDeductions, data.currency)}`, bold: true, gap: 20 },
    { text: `NET PAY  |  ${money(data.netPay, data.currency)}`, bold: true, size: 16, gap: 26 },
    { text: `Late: ${data.lateMinutes} min    Undertime: ${data.undertimeMinutes} min    Absence: ${data.absentDays} day(s)`, size: 9 },
    { text: `Status: ${data.periodStatus.replaceAll("_", " ")}    Record ID: ${data.recordId}`, size: 8, gap: 16 },
    { text: "This is a system-generated payslip from VisionTime.", size: 8 },
  ];

  const pages: PdfLine[][] = [];
  let page: PdfLine[] = [];
  let y = 790;
  for (const line of lines) {
    const gap = line.gap ?? 15;
    if (y - gap < 55 && page.length) {
      pages.push(page);
      page = [];
      y = 790;
    }
    page.push(line);
    y -= gap;
  }
  if (page.length) pages.push(page);

  const objects: string[] = [];
  const pageObjectIds = pages.map((_, index) => 5 + index * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>";
  pages.forEach((pageLines, index) => {
    const pageId = 5 + index * 2;
    const contentId = pageId + 1;
    let cursor = 790;
    const commands = pageLines.map((line) => {
      const command = `BT /${line.bold ? "F2" : "F1"} ${line.size ?? 10} Tf 50 ${cursor} Td (${pdfEscape(line.text)}) Tj ET`;
      cursor -= line.gap ?? 15;
      return command;
    }).join("\n");
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${Buffer.byteLength(commands, "ascii")} >>\nstream\n${commands}\nendstream`;
  });

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%VisionTime\n", "ascii")];
  const offsets: number[] = [0];
  let offset = chunks[0].length;
  for (let id = 1; id < objects.length; id += 1) {
    const chunk = Buffer.from(`${id} 0 obj\n${objects[id]}\nendobj\n`, "ascii");
    offsets[id] = offset;
    chunks.push(chunk);
    offset += chunk.length;
  }
  const xrefOffset = offset;
  const xref = [`xref`, `0 ${objects.length}`, "0000000000 65535 f "];
  for (let id = 1; id < objects.length; id += 1) xref.push(`${String(offsets[id]).padStart(10, "0")} 00000 n `);
  xref.push(`trailer`, `<< /Size ${objects.length} /Root 1 0 R >>`, `startxref`, String(xrefOffset), `%%EOF`);
  chunks.push(Buffer.from(`${xref.join("\n")}\n`, "ascii"));
  return Buffer.concat(chunks);
}

function encodeHeader(value: string) {
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function base64Lines(value: Buffer) {
  return value.toString("base64").match(/.{1,76}/g)?.join("\r\n") ?? "";
}

type SmtpConfig = { user: string; password: string; fromName: string };

type StoredEmailSettings = {
  senderEmail: string;
  senderName: string;
  passwordCiphertext: string;
  passwordIv: string;
  passwordAuthTag: string;
  status: "UNVERIFIED" | "VERIFIED" | "FAILED";
  verifiedAt: string | null;
  lastTestedAt: string | null;
  lastError: string | null;
};

function validEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function credentialKey() {
  const value = process.env.EMAIL_CREDENTIALS_KEY?.trim() ?? "";
  const key = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
  if (key.length !== 32) {
    throw new Error("EMAIL_CREDENTIALS_KEY must be a 32-byte base64 or 64-character hexadecimal key.");
  }
  return key;
}

function encryptAppPassword(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", credentialKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

function decryptAppPassword(row: StoredEmailSettings) {
  try {
    const decipher = createDecipheriv("aes-256-gcm", credentialKey(), Buffer.from(row.passwordIv, "base64"));
    decipher.setAuthTag(Buffer.from(row.passwordAuthTag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(row.passwordCiphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("The company Gmail credential cannot be decrypted. Check EMAIL_CREDENTIALS_KEY.");
  }
}

export function emailCredentialsKeyConfigured() {
  try { credentialKey(); return true; } catch { return false; }
}

async function loadStoredEmailSettings(companyId: string) {
  const result = await pool.query<StoredEmailSettings>(
    `SELECT sender_email AS "senderEmail", sender_name AS "senderName",
            app_password_ciphertext AS "passwordCiphertext", app_password_iv AS "passwordIv",
            app_password_auth_tag AS "passwordAuthTag", status,
            verified_at::text AS "verifiedAt", last_tested_at::text AS "lastTestedAt",
            last_error AS "lastError"
     FROM company_email_settings WHERE company_id = $1`,
    [companyId],
  );
  return result.rows[0] ?? null;
}

export async function getCompanyEmailStatus(companyId: string) {
  const row = await loadStoredEmailSettings(companyId);
  const keyConfigured = emailCredentialsKeyConfigured();
  return {
    configured: Boolean(row && keyConfigured && row.status === "VERIFIED"),
    hasCredential: Boolean(row),
    keyConfigured,
    senderEmail: row?.senderEmail ?? "",
    senderName: row?.senderName ?? "",
    status: row?.status ?? "NOT_CONFIGURED",
    verifiedAt: row?.verifiedAt ?? null,
    lastTestedAt: row?.lastTestedAt ?? null,
    lastError: row?.lastError ?? null,
  };
}

export async function saveCompanyEmailSettings(input: {
  companyId: string;
  actorUserId: string;
  senderEmail: string;
  senderName: string;
  appPassword?: string;
}) {
  credentialKey();
  const senderEmail = input.senderEmail.trim().toLowerCase();
  const senderName = input.senderName.trim().replace(/[\r\n]+/g, " ").slice(0, 120);
  const appPassword = input.appPassword?.replace(/\s+/g, "") ?? "";
  if (!validEmail(senderEmail) || senderName.length < 2) {
    throw new Error("Enter a valid company Gmail address and sender name.");
  }
  if (appPassword && (appPassword.length < 16 || appPassword.length > 64)) {
    throw new Error("The Gmail App Password is invalid.");
  }
  const existing = await loadStoredEmailSettings(input.companyId);
  if (!existing && !appPassword) throw new Error("Enter the company's Gmail App Password.");
  const encrypted = appPassword ? encryptAppPassword(appPassword) : {
    ciphertext: existing!.passwordCiphertext,
    iv: existing!.passwordIv,
    authTag: existing!.passwordAuthTag,
  };
  await pool.query(
    `WITH saved AS (
       INSERT INTO company_email_settings (
         company_id, sender_email, sender_name, app_password_ciphertext, app_password_iv,
         app_password_auth_tag, status, verified_at, last_error, updated_by_user_id
       ) VALUES ($1,$2,$3,$4,$5,$6,'UNVERIFIED',NULL,NULL,$7)
       ON CONFLICT (company_id) DO UPDATE SET
         sender_email = EXCLUDED.sender_email, sender_name = EXCLUDED.sender_name,
         app_password_ciphertext = EXCLUDED.app_password_ciphertext,
         app_password_iv = EXCLUDED.app_password_iv,
         app_password_auth_tag = EXCLUDED.app_password_auth_tag,
         status = 'UNVERIFIED', verified_at = NULL, last_error = NULL,
         updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = now()
       RETURNING company_id
     )
     INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
     SELECT $1,$7,'company.email_settings_updated','company',$1,
       jsonb_build_object('senderEmail',$2::text,'credentialReplaced',$8::boolean) FROM saved`,
    [input.companyId, senderEmail, senderName, encrypted.ciphertext, encrypted.iv, encrypted.authTag,
      input.actorUserId, Boolean(appPassword)],
  );
  return getCompanyEmailStatus(input.companyId);
}

export async function removeCompanyEmailSettings(companyId: string, actorUserId: string) {
  await pool.query(
    `WITH removed AS (
       DELETE FROM company_email_settings WHERE company_id = $1 RETURNING company_id
     ), updated AS (
       UPDATE companies SET payroll_settings = payroll_settings || '{"payslipDelivery":"PRINT"}'::jsonb
       WHERE id = $1 RETURNING id
     )
     INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
     SELECT $1,$2,'company.email_settings_removed','company',$1,'{}'::jsonb
     FROM removed, updated`,
    [companyId, actorUserId],
  );
}

async function loadCompanySmtpConfig(companyId: string, requireVerified: boolean): Promise<SmtpConfig> {
  const row = await loadStoredEmailSettings(companyId);
  if (!row) throw new Error("Configure this company's Gmail sender first.");
  if (requireVerified && row.status !== "VERIFIED") {
    throw new Error("Test and verify this company's Gmail connection before sending payslips.");
  }
  return { user: row.senderEmail, password: decryptAppPassword(row), fromName: row.senderName };
}

function readSmtp(socket: tls.TLSSocket) {
  return new Promise<{ code: number; text: string }>((resolve, reject) => {
    let response = "";
    const timeout = setTimeout(() => finish(new Error("Gmail SMTP response timed out.")), 20_000);
    const finish = (error?: Error) => {
      clearTimeout(timeout);
      socket.off("data", onData);
      socket.off("error", onError);
      if (error) reject(error);
    };
    const onError = (error: Error) => finish(error);
    const onData = (chunk: Buffer) => {
      response += chunk.toString("utf8");
      const lines = response.split(/\r?\n/).filter(Boolean);
      const last = lines.at(-1) ?? "";
      const match = last.match(/^(\d{3})\s/);
      if (!match) return;
      finish();
      resolve({ code: Number(match[1]), text: response.trim() });
    };
    socket.on("data", onData);
    socket.on("error", onError);
  });
}

async function smtpCommand(socket: tls.TLSSocket, command: string, expected: number[]) {
  const responsePromise = readSmtp(socket);
  socket.write(`${command}\r\n`);
  const response = await responsePromise;
  if (!expected.includes(response.code)) throw new Error(`Gmail SMTP rejected the request (${response.code}).`);
  return response;
}

async function openAuthenticatedGmail(config: SmtpConfig) {
  const socket = tls.connect({ host: "smtp.gmail.com", port: 465, servername: "smtp.gmail.com", rejectUnauthorized: true });
  socket.setTimeout(25_000, () => socket.destroy(new Error("Gmail SMTP connection timed out.")));
  try {
    const greeting = await readSmtp(socket);
    if (greeting.code !== 220) throw new Error("Gmail SMTP connection was rejected.");
    await smtpCommand(socket, "EHLO visiontime.local", [250]);
    await smtpCommand(socket, "AUTH LOGIN", [334]);
    await smtpCommand(socket, Buffer.from(config.user).toString("base64"), [334]);
    await smtpCommand(socket, Buffer.from(config.password).toString("base64"), [235]);
    return socket;
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

export async function testCompanyGmail(companyId: string) {
  const config = await loadCompanySmtpConfig(companyId, false);
  try {
    const socket = await openAuthenticatedGmail(config);
    try { await smtpCommand(socket, "QUIT", [221]); } finally { socket.destroy(); }
    await pool.query(
      `UPDATE company_email_settings SET status = 'VERIFIED', verified_at = now(),
         last_tested_at = now(), last_error = NULL, updated_at = now() WHERE company_id = $1`,
      [companyId],
    );
    return getCompanyEmailStatus(companyId);
  } catch (error) {
    const message = safeError(error);
    await pool.query(
      `UPDATE company_email_settings SET status = 'FAILED', last_tested_at = now(),
         last_error = $2, updated_at = now() WHERE company_id = $1`,
      [companyId, message],
    ).catch(() => undefined);
    throw new Error(message);
  }
}

async function sendGmail(config: SmtpConfig, input: { to: string; subject: string; html: string; pdf: Buffer; filename: string }) {
  const socket = await openAuthenticatedGmail(config);
  try {
    await smtpCommand(socket, `MAIL FROM:<${config.user}>`, [250]);
    await smtpCommand(socket, `RCPT TO:<${input.to}>`, [250, 251]);
    await smtpCommand(socket, "DATA", [354]);
    const boundary = `visiontime-${randomUUID()}`;
    const message = [
      `From: ${encodeHeader(config.fromName)} <${config.user}>`,
      `To: <${input.to}>`,
      `Subject: ${encodeHeader(input.subject)}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${randomUUID()}@visiontime.local>`,
      "MIME-Version: 1.0",
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/html; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      base64Lines(Buffer.from(input.html, "utf8")),
      `--${boundary}`,
      `Content-Type: application/pdf; name="${input.filename}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${input.filename}"`,
      "",
      base64Lines(input.pdf),
      `--${boundary}--`,
      "",
      ".",
    ].join("\r\n");
    const acceptedPromise = readSmtp(socket);
    socket.write(`${message}\r\n`);
    const accepted = await acceptedPromise;
    if (accepted.code !== 250) throw new Error(`Gmail SMTP did not accept the email (${accepted.code}).`);
    await smtpCommand(socket, "QUIT", [221]);
  } finally {
    socket.destroy();
  }
}

async function loadPayslip(companyId: string, recordId: string): Promise<PayslipData> {
  const recordResult = await pool.query<Omit<PayslipData, "items">>(
    `SELECT pr.id::text AS "recordId", c.name AS "companyName", c.address AS "companyAddress",
            c.currency, concat_ws(' ', e.first_name, e.middle_name, e.last_name) AS "employeeName",
            e.email AS "employeeEmail", e.employee_number AS "employeeNumber", e.position,
            b.name AS "branchName", pp.name AS "periodName", pp.period_start::text AS "periodStart",
            pp.period_end::text AS "periodEnd", pp.pay_date::text AS "payDate", pp.status AS "periodStatus",
            sh.salary_type AS "salaryType", pr.days_worked::float8 AS "daysWorked",
            pr.paid_leave_days::float8 AS "paidLeaveDays", pr.hours_worked::float8 AS "hoursWorked",
            pr.overtime_hours::float8 AS "overtimeHours", pr.late_minutes AS "lateMinutes",
            pr.undertime_minutes AS "undertimeMinutes", pr.absent_days::float8 AS "absentDays",
            pr.gross_pay::float8 AS "grossPay", pr.total_deductions::float8 AS "totalDeductions",
            pr.net_pay::float8 AS "netPay"
     FROM payroll_records pr
     JOIN payroll_periods pp ON pp.company_id = pr.company_id AND pp.id = pr.payroll_period_id
     JOIN companies c ON c.id = pr.company_id
     JOIN employees e ON e.company_id = pr.company_id AND e.id = pr.employee_id
     JOIN branches b ON b.company_id = pr.company_id AND b.id = pr.branch_id
     JOIN salary_history sh ON sh.company_id = pr.company_id AND sh.id = pr.salary_history_id
     WHERE pr.company_id = $1 AND pr.id = $2`,
    [companyId, recordId],
  );
  const record = recordResult.rows[0];
  if (!record) throw new Error("Payslip record not found.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.employeeEmail ?? "")) {
    throw new Error("The employee does not have a valid email address.");
  }
  const itemResult = await pool.query<PayslipItem>(
    `SELECT item_type AS "itemType", description, quantity::float8 AS quantity,
            rate::float8 AS rate, amount::float8 AS amount
     FROM payroll_items WHERE company_id = $1 AND payroll_record_id = $2
     ORDER BY item_type DESC, sort_order, created_at`,
    [companyId, recordId],
  );
  return { ...record, items: itemResult.rows };
}

function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : "Payslip delivery failed.";
  return message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]").slice(0, 500);
}

function htmlEscape(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

export async function sendPayslipEmail(input: {
  companyId: string;
  recordId: string;
  actorUserId: string;
  force?: boolean;
}) {
  const smtp = await loadCompanySmtpConfig(input.companyId, true);
  const claim = await pool.query<{ branchId: string; emailStatus: string }>(
    `UPDATE payroll_records pr SET payslip_email_status = 'SENDING',
       payslip_email_last_attempt_at = now(), payslip_email_error = NULL
     FROM payroll_periods pp
     WHERE pr.company_id = $1 AND pr.id = $2
       AND pp.company_id = pr.company_id AND pp.id = pr.payroll_period_id
       AND pp.status IN ('APPROVED','PAID','LOCKED')
       AND (pr.payslip_email_status <> 'SENDING' OR pr.payslip_email_last_attempt_at < now() - interval '5 minutes')
       AND ($3::boolean OR pr.payslip_email_status <> 'SENT')
     RETURNING pr.branch_id::text AS "branchId", pr.payslip_email_status AS "emailStatus"`,
    [input.companyId, input.recordId, Boolean(input.force)],
  );
  if (!claim.rowCount) throw new Error("This payslip is not approved, is already sent, or is currently sending.");
  try {
    const payslip = await loadPayslip(input.companyId, input.recordId);
    const pdf = buildPdf(payslip);
    const filename = `Payslip-${ascii(payslip.employeeNumber).replace(/[^A-Za-z0-9_-]/g, "-")}-${payslip.periodEnd}.pdf`;
    await sendGmail(smtp, {
      to: payslip.employeeEmail,
      subject: `${payslip.companyName} payslip - ${payslip.periodName}`,
      html: `<p>Hello ${htmlEscape(payslip.employeeName)},</p><p>Your payslip for <strong>${htmlEscape(payslip.periodName)}</strong> is attached as a PDF.</p><p>If you have questions, please contact your company payroll administrator.</p><p>Regards,<br>${htmlEscape(payslip.companyName)}</p>`,
      pdf,
      filename,
    });
    await pool.query(
      `WITH updated AS (
         UPDATE payroll_records SET payslip_email_status = 'SENT', payslip_email_to = $3,
           payslip_email_sent_at = now(), payslip_email_error = NULL,
           payslip_email_send_count = payslip_email_send_count + 1
         WHERE company_id = $1 AND id = $2 RETURNING id
       )
       INSERT INTO audit_logs (company_id, actor_user_id, action, entity_type, entity_id, metadata)
       SELECT $1,$4,'payroll.payslip_emailed','payroll_record',$2,
         jsonb_build_object('recipient',$3::text,'resend',$5::boolean) FROM updated`,
      [input.companyId, input.recordId, payslip.employeeEmail, input.actorUserId, Boolean(input.force)],
    );
    return { to: payslip.employeeEmail };
  } catch (error) {
    const message = safeError(error);
    await pool.query(
      `UPDATE payroll_records SET payslip_email_status = 'FAILED', payslip_email_error = $3
       WHERE company_id = $1 AND id = $2`,
      [input.companyId, input.recordId, message],
    ).catch(() => undefined);
    throw new Error(message);
  }
}
