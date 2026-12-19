import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { ApiError, one, rows } from "./db";

async function consume(scope, identifier, limit) {
  const bucket =
    scope + ":" + createHash("sha256").update(identifier).digest("hex");
  const { attempts, retry_after } = await one(
    `INSERT INTO auth_rate_limits (bucket, attempts, expires_at)
     VALUES ($1, 1, statement_timestamp() + interval '15 minutes')
     ON CONFLICT (bucket) DO UPDATE SET
       attempts = CASE WHEN auth_rate_limits.expires_at <= statement_timestamp()
         THEN 1 ELSE LEAST(auth_rate_limits.attempts + 1, $2 + 1) END,
       expires_at = CASE WHEN auth_rate_limits.expires_at <= statement_timestamp()
         THEN EXCLUDED.expires_at ELSE auth_rate_limits.expires_at END
     RETURNING attempts, GREATEST(1, CEIL(EXTRACT(EPOCH FROM expires_at - statement_timestamp())))::int AS retry_after`,
    [bucket, limit],
  );
  if (attempts > limit) {
    throw new ApiError(429, "Demasiados intentos. Inténtalo más tarde.", {
      code: "RATE_LIMITED",
      headers: { "Retry-After": String(retry_after) },
    });
  }
}

export async function limitAuthRequests(action, headers) {
  await rows(`DELETE FROM auth_rate_limits WHERE bucket IN (
    SELECT bucket FROM auth_rate_limits WHERE expires_at <= statement_timestamp()
    ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
  )`);
  const header = process.env.AUTH_TRUSTED_IP_HEADER?.trim();
  const ip = header ? headers.get(header)?.trim() : undefined;
  await consume(
    `${action}:origin`,
    ip && isIP(ip) ? ip : "shared",
    action === "login" ? 60 : 30,
  );
}

export function limitLoginAccount(email) {
  return consume("login:account", email, 5);
}
