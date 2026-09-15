import { randomUUID } from "node:crypto";
import tls from "node:tls";

type SmtpReply = { code: number; text: string };

function cleanHeader(value: string, maximum = 120) {
  return value.replace(/[\r\n]+/g, " ").trim().slice(0, maximum);
}

function validEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function encodeHeader(value: string) {
  return `=?UTF-8?B?${Buffer.from(cleanHeader(value), "utf8").toString("base64")}?=`;
}

function base64Lines(value: string) {
  return Buffer.from(value, "utf8").toString("base64").match(/.{1,76}/g)?.join("\r\n") ?? "";
}

function htmlEscape(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function loadSystemEmailConfig() {
  const user = process.env.AUTH_GMAIL_USER?.trim().toLowerCase() ?? "";
  const password = process.env.AUTH_GMAIL_APP_PASSWORD?.replace(/\s+/g, "") ?? "";
  const fromName = cleanHeader(process.env.AUTH_EMAIL_FROM_NAME?.trim() || "VisionTime Security");

  if (!validEmail(user) || password.length < 16 || password.length > 64) {
    throw new Error("VisionTime account-recovery email is not configured.");
  }

  return { user, password, fromName };
}

function readReply(socket: tls.TLSSocket) {
  return new Promise<SmtpReply>((resolve, reject) => {
    let response = "";
    const timeout = setTimeout(
      () => finish(new Error("The account-recovery email server timed out.")),
      20_000,
    );

    function finish(error?: Error) {
      clearTimeout(timeout);
      socket.off("data", onData);
      socket.off("error", onError);
      if (error) reject(error);
    }

    function onError(error: Error) {
      finish(error);
    }

    function onData(chunk: Buffer) {
      response += chunk.toString("utf8");
      const last = response.split(/\r?\n/).filter(Boolean).at(-1) ?? "";
      const match = last.match(/^(\d{3})\s/);
      if (!match) return;
      finish();
      resolve({ code: Number(match[1]), text: response.trim() });
    }

    socket.on("data", onData);
    socket.on("error", onError);
  });
}

async function smtpCommand(socket: tls.TLSSocket, command: string, expected: number[]) {
  const replyPromise = readReply(socket);
  socket.write(`${command}\r\n`);
  const reply = await replyPromise;
  if (!expected.includes(reply.code)) {
    throw new Error(`The account-recovery email server rejected the request (${reply.code}).`);
  }
  return reply;
}

async function openGmail(user: string, password: string) {
  const socket = tls.connect({
    host: "smtp.gmail.com",
    port: 465,
    servername: "smtp.gmail.com",
    rejectUnauthorized: true,
  });
  socket.setTimeout(25_000, () => {
    socket.destroy(new Error("The account-recovery email server timed out."));
  });

  try {
    const greeting = await readReply(socket);
    if (greeting.code !== 220) {
      throw new Error("The account-recovery email connection was rejected.");
    }
    await smtpCommand(socket, "EHLO visiontime.local", [250]);
    await smtpCommand(socket, "AUTH LOGIN", [334]);
    await smtpCommand(socket, Buffer.from(user).toString("base64"), [334]);
    await smtpCommand(socket, Buffer.from(password).toString("base64"), [235]);
    return socket;
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

export async function sendPasswordResetEmail(input: {
  recipientEmail: string;
  recipientName?: string | null;
  resetUrl: string;
}) {
  const config = loadSystemEmailConfig();
  const recipient = input.recipientEmail.trim().toLowerCase();
  const recipientName = cleanHeader(input.recipientName || "VisionTime user", 100);
  const resetUrl = new URL(input.resetUrl);

  if (!validEmail(recipient) || !["http:", "https:"].includes(resetUrl.protocol)) {
    throw new Error("The password reset request is invalid.");
  }

  const subject = "Reset your VisionTime password";
  const html = [
    `<p>Hello ${htmlEscape(recipientName)},</p>`,
    "<p>We received a request to reset your VisionTime password.</p>",
    `<p><a href="${htmlEscape(resetUrl.toString())}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:700">Reset password</a></p>`,
    "<p>This secure link expires in 15 minutes and can be used only once.</p>",
    "<p>If you did not request this change, you can safely ignore this email.</p>",
    "<p>VisionTime Security</p>",
  ].join("");

  const socket = await openGmail(config.user, config.password);
  try {
    await smtpCommand(socket, `MAIL FROM:<${config.user}>`, [250]);
    await smtpCommand(socket, `RCPT TO:<${recipient}>`, [250, 251]);
    await smtpCommand(socket, "DATA", [354]);
    const message = [
      `From: ${encodeHeader(config.fromName)} <${config.user}>`,
      `To: <${recipient}>`,
      `Subject: ${encodeHeader(subject)}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${randomUUID()}@visiontime.local>`,
      "MIME-Version: 1.0",
      "Content-Type: text/html; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      base64Lines(html),
      "",
      ".",
    ].join("\r\n");
    const acceptedPromise = readReply(socket);
    socket.write(`${message}\r\n`);
    const accepted = await acceptedPromise;
    if (accepted.code !== 250) {
      throw new Error(`The account-recovery email was not accepted (${accepted.code}).`);
    }
    await smtpCommand(socket, "QUIT", [221]);
  } finally {
    socket.destroy();
  }
}
