import { StrKey } from "@stellar/stellar-sdk";
import { ApiError, check } from "../db.js";

export const STELLAR_ASSET_DECIMALS = 7;
export const STROOPS_PER_UNIT = 10_000_000n;

// Official Circle USDC Testnet issuer used by Stellar Testnet and Trustless Work dev.
export const DEFAULT_TEST_ASSET = Object.freeze({
  code: "USDC",
  issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  decimals: STELLAR_ASSET_DECIMALS,
  copPerToken: 4000,
});

const ASSET_CODE_RE = /^[A-Za-z0-9]{1,12}$/;
const DECIMAL_RE = /^(\d+)(?:\.(\d{1,7}))?$/;

/**
 * Rejects any payload containing an Ed25519 Stellar secret seed (S...).
 * Renova is strictly non-custodial: secret keys must never reach the backend.
 */
export function assertNoSecretMaterial(value, seen = new Set()) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("S") && StrKey.isValidEd25519SecretSeed(trimmed)) {
      throw new ApiError(
        400,
        "No envíes claves privadas de Stellar. Las firmas se realizan en Varial Wallet.",
      );
    }
    return;
  }
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) assertNoSecretMaterial(item, seen);
    return;
  }
  for (const item of Object.values(value)) {
    assertNoSecretMaterial(item, seen);
  }
}

export function resolveTestAsset(env = process.env) {
  const code = (env.TEST_ASSET_CODE || DEFAULT_TEST_ASSET.code).trim();
  const isNative = code === "XLM";
  const rawIssuer = (
    env.TEST_ASSET_ISSUER ||
    (isNative ? "" : DEFAULT_TEST_ASSET.issuer)
  ).trim();
  const decimals = Number(
    env.TEST_ASSET_DECIMALS || DEFAULT_TEST_ASSET.decimals,
  );
  const copPerToken = Number(
    env.COP_PER_TEST_TOKEN || DEFAULT_TEST_ASSET.copPerToken,
  );

  check(
    ASSET_CODE_RE.test(code),
    "TEST_ASSET_CODE inválido (1 a 12 caracteres alfanuméricos).",
    503,
  );
  check(
    decimals === STELLAR_ASSET_DECIMALS,
    "TEST_ASSET_DECIMALS debe ser 7 (precisión estándar de Stellar).",
    503,
  );
  check(
    Number.isSafeInteger(copPerToken) && copPerToken > 0,
    "COP_PER_TEST_TOKEN debe ser un entero positivo.",
    503,
  );

  if (!isNative) {
    assertNoSecretMaterial(rawIssuer);
    check(
      StrKey.isValidEd25519PublicKey(rawIssuer),
      "TEST_ASSET_ISSUER debe ser una clave pública Stellar válida (G...).",
      503,
    );
  }

  return Object.freeze({
    code,
    issuer: isNative ? null : rawIssuer,
    decimals: STELLAR_ASSET_DECIMALS,
    copPerToken,
    isNative,
  });
}

function dividePositiveBigInt(numerator, denominator, rounding) {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder === 0n) return quotient;
  if (rounding === "FLOOR") return quotient;
  if (rounding === "CEIL") return quotient + 1n;
  if (rounding === "HALF_UP") {
    return remainder * 2n >= denominator ? quotient + 1n : quotient;
  }
  throw new ApiError(400, "Modo de redondeo no soportado.");
}

export function copToStroops(
  amountCop,
  copPerToken = DEFAULT_TEST_ASSET.copPerToken,
  rounding = "HALF_UP",
) {
  check(
    Number.isSafeInteger(amountCop) && amountCop > 0,
    "El monto en COP debe ser un entero positivo.",
    400,
  );
  check(
    Number.isSafeInteger(copPerToken) && copPerToken > 0,
    "La tasa COP/token debe ser un entero positivo.",
    503,
  );
  const stroops = dividePositiveBigInt(
    BigInt(amountCop) * STROOPS_PER_UNIT,
    BigInt(copPerToken),
    rounding,
  );
  check(stroops > 0n, "El monto convertido en token es demasiado pequeño.", 400);
  return stroops;
}

export function stroopsToDecimal(stroops) {
  check(
    typeof stroops === "bigint" && stroops >= 0n,
    "Stroops inválidos.",
    400,
  );
  const whole = stroops / STROOPS_PER_UNIT;
  const frac = (stroops % STROOPS_PER_UNIT)
    .toString()
    .padStart(STELLAR_ASSET_DECIMALS, "0");
  return `${whole}.${frac}`;
}

export function decimalToStroops(decimalValue) {
  const normalized = String(decimalValue).trim();
  const match = DECIMAL_RE.exec(normalized);
  check(
    Boolean(match),
    "Monto decimal inválido (máximo 7 decimales positivos).",
    400,
  );
  const whole = BigInt(match[1]);
  const frac = BigInt((match[2] ?? "").padEnd(STELLAR_ASSET_DECIMALS, "0"));
  const stroops = whole * STROOPS_PER_UNIT + frac;
  check(stroops > 0n, "El monto en token debe ser mayor que cero.", 400);
  return stroops;
}

export function stroopsToCop(
  stroops,
  copPerToken = DEFAULT_TEST_ASSET.copPerToken,
  rounding = "HALF_UP",
) {
  check(
    typeof stroops === "bigint" && stroops > 0n,
    "Stroops inválidos.",
    400,
  );
  check(
    Number.isSafeInteger(copPerToken) && copPerToken > 0,
    "La tasa COP/token debe ser un entero positivo.",
    503,
  );
  const cop = dividePositiveBigInt(
    stroops * BigInt(copPerToken),
    STROOPS_PER_UNIT,
    rounding,
  );
  check(
    cop <= BigInt(Number.MAX_SAFE_INTEGER),
    "El monto en COP excede el rango seguro.",
    400,
  );
  return Number(cop);
}

export function copToTokenAmount(
  amountCop,
  assetConfig = resolveTestAsset(),
  rounding = "HALF_UP",
) {
  const stroops = copToStroops(amountCop, assetConfig.copPerToken, rounding);
  return {
    amount_cop: amountCop,
    stroops: stroops.toString(),
    token_amount: stroopsToDecimal(stroops),
    asset_code: assetConfig.code,
    asset_issuer: assetConfig.issuer,
    decimals: assetConfig.decimals,
    cop_per_token: assetConfig.copPerToken,
    rounding,
  };
}
