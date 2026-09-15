import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function cameraKey() {
  const encoded = process.env.CAMERA_CREDENTIALS_KEY;
  if (!encoded) {
    throw new Error("CAMERA_CREDENTIALS_KEY is required for camera credentials.");
  }

  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) {
    throw new Error("CAMERA_CREDENTIALS_KEY must be a base64-encoded 32-byte key.");
  }
  return key;
}

export function cameraEncryptionKeyId() {
  return createHash("sha256").update(cameraKey()).digest("hex").slice(0, 16);
}

export function encryptCameraSecret(value: string) {
  const key = cameraKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from([1]), iv, tag, ciphertext]);
}

export function decryptCameraSecret(value: Buffer) {
  if (value.length < 30 || value[0] !== 1) {
    throw new Error("Unsupported camera credential format.");
  }
  const key = cameraKey();
  const iv = value.subarray(1, 13);
  const tag = value.subarray(13, 29);
  const ciphertext = value.subarray(29);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
