import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { check } from "./db";

const ttlSeconds = 600;

function key() {
  const secret = process.env.PRIVATE_DATA_KEY;
  check(
    /^[a-f0-9]{64}$/i.test(secret ?? ""),
    "Configura PRIVATE_DATA_KEY.",
    503,
  );
  return Buffer.from(secret, "hex");
}

function signature(payload) {
  return createHmac("sha256", key()).update(payload).digest("base64url");
}

// Firma temporal (HMAC) para descargar un soporte privado por su id.
export function signEvidenceUrl(id) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${id}.${exp}`;
  return `${payload}.${signature(payload)}`;
}

export function verifyEvidenceUrl(token) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return null;
  const [id, exp, sig] = parts;
  if (!z.uuid().safeParse(id).success) return null;
  if (!/^\d{1,12}$/.test(exp)) return null;
  const payload = `${id}.${exp}`;
  const expected = signature(payload);
  const received = Buffer.from(sig);
  const valid = Buffer.from(expected);
  if (received.length !== valid.length || !timingSafeEqual(received, valid))
    return null;
  if (Number(exp) < Date.now() / 1000) return null;
  return { id, exp: Number(exp) };
}
