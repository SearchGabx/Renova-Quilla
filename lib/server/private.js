import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { check } from "./db";

function dataKey() {
  const secret = process.env.PRIVATE_DATA_KEY;
  check(
    /^[a-f0-9]{64}$/i.test(secret ?? ""),
    "Configura PRIVATE_DATA_KEY.",
    503,
  );
  return Buffer.from(secret, "hex");
}

// Acepta texto o bytes y devuelve iv + authTag + cifrado en un solo Buffer.
export function encrypt(data) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", dataKey(), iv);
  const bytes = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
}

export function decryptBytes(bytes) {
  const cipher = createDecipheriv(
    "aes-256-gcm",
    dataKey(),
    bytes.subarray(0, 12),
  );
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([
    cipher.update(bytes.subarray(28)),
    cipher.final(),
  ]);
}

export function decrypt(bytes) {
  return decryptBytes(bytes).toString("utf8");
}
