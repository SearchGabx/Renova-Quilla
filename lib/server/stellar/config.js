import { Networks, StrKey } from "@stellar/stellar-sdk";
import { check } from "../db.js";
import { assertNoSecretMaterial, resolveTestAsset } from "./asset.js";

export const TESTNET_NETWORK = "TESTNET";
export const TESTNET_PASSPHRASE = Networks.TESTNET;

export const DEFAULT_ENDPOINTS = Object.freeze({
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  expertUrl: "https://stellar.expert/explorer/testnet",
  trustlessWorkApiUrl: "https://dev.api.trustlesswork.com",
});

export const DEFAULT_CHALLENGE_TTL_SECONDS = 300;
const MIN_CHALLENGE_TTL_SECONDS = 60;
const MAX_CHALLENGE_TTL_SECONDS = 900;

function parseHttpsUrl(raw, fallback, label) {
  const value = (raw || fallback || "").trim().replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    check(false, `${label} debe ser una URL válida.`, 503);
  }
  check(
    parsed.protocol === "https:" || parsed.hostname === "localhost",
    `${label} debe usar HTTPS.`,
    503,
  );
  return value;
}

function parseOptionalPublicKey(raw, label) {
  const value = (raw || "").trim();
  if (!value) return null;
  assertNoSecretMaterial(value);
  check(
    StrKey.isValidEd25519PublicKey(value),
    `${label} debe ser una dirección pública Ed25519 válida (G...).`,
    503,
  );
  return value;
}

function parseOptionalContractId(raw) {
  const value = (raw || "").trim();
  if (!value) return null;
  check(
    StrKey.isValidContract(value),
    "RENOVA_BADGE_CONTRACT_ID debe ser un identificador de contrato Soroban válido (C...).",
    503,
  );
  return value;
}

export function getStellarConfig(env = process.env) {
  const network = (env.STELLAR_NETWORK || TESTNET_NETWORK).trim().toUpperCase();
  check(
    network === TESTNET_NETWORK,
    "Solo se admite Stellar TESTNET en el MVP.",
    503,
  );

  const networkPassphrase = (
    env.STELLAR_NETWORK_PASSPHRASE || TESTNET_PASSPHRASE
  ).trim();
  check(
    networkPassphrase === TESTNET_PASSPHRASE,
    "STELLAR_NETWORK_PASSPHRASE debe coincidir con Stellar Testnet.",
    503,
  );

  const ttlRaw = env.WALLET_CHALLENGE_TTL_SECONDS;
  const challengeTtlSeconds = ttlRaw
    ? Number(ttlRaw)
    : DEFAULT_CHALLENGE_TTL_SECONDS;
  check(
    Number.isSafeInteger(challengeTtlSeconds) &&
      challengeTtlSeconds >= MIN_CHALLENGE_TTL_SECONDS &&
      challengeTtlSeconds <= MAX_CHALLENGE_TTL_SECONDS,
    `WALLET_CHALLENGE_TTL_SECONDS debe estar entre ${MIN_CHALLENGE_TTL_SECONDS} y ${MAX_CHALLENGE_TTL_SECONDS}.`,
    503,
  );

  const accounts = Object.freeze({
    foundation: parseOptionalPublicKey(
      env.FOUNDATION_ADDRESS,
      "FOUNDATION_ADDRESS",
    ),
    approver: parseOptionalPublicKey(env.APPROVER_ADDRESS, "APPROVER_ADDRESS"),
    releaseSigner: parseOptionalPublicKey(
      env.RELEASE_SIGNER_ADDRESS,
      "RELEASE_SIGNER_ADDRESS",
    ),
    disputeResolver: parseOptionalPublicKey(
      env.DISPUTE_RESOLVER_ADDRESS,
      "DISPUTE_RESOLVER_ADDRESS",
    ),
    platform: parseOptionalPublicKey(env.PLATFORM_ADDRESS, "PLATFORM_ADDRESS"),
  });

  const trustlessWorkApiKey = (env.TRUSTLESS_WORK_API_KEY || "").trim() || null;

  return Object.freeze({
    network,
    networkPassphrase,
    rpcUrl: parseHttpsUrl(
      env.STELLAR_RPC_URL,
      DEFAULT_ENDPOINTS.rpcUrl,
      "STELLAR_RPC_URL",
    ),
    horizonUrl: parseHttpsUrl(
      env.STELLAR_HORIZON_URL,
      DEFAULT_ENDPOINTS.horizonUrl,
      "STELLAR_HORIZON_URL",
    ),
    expertUrl: parseHttpsUrl(
      env.STELLAR_EXPERT_URL,
      DEFAULT_ENDPOINTS.expertUrl,
      "STELLAR_EXPERT_URL",
    ),
    trustlessWorkApiUrl: parseHttpsUrl(
      env.TRUSTLESS_WORK_API_URL,
      DEFAULT_ENDPOINTS.trustlessWorkApiUrl,
      "TRUSTLESS_WORK_API_URL",
    ),
    trustlessWorkApiKeyConfigured: Boolean(trustlessWorkApiKey),
    trustlessWorkApiKey,
    badgeContractId: parseOptionalContractId(env.RENOVA_BADGE_CONTRACT_ID),
    accounts,
    asset: resolveTestAsset(env),
    challengeTtlSeconds,
  });
}

export function validateSigningAccounts(accounts) {
  const errors = [];
  const warnings = [];
  const required = [
    ["foundation", "FOUNDATION_ADDRESS"],
    ["approver", "APPROVER_ADDRESS"],
    ["releaseSigner", "RELEASE_SIGNER_ADDRESS"],
    ["disputeResolver", "DISPUTE_RESOLVER_ADDRESS"],
    ["platform", "PLATFORM_ADDRESS"],
  ];

  for (const [key, envName] of required) {
    if (!accounts[key]) {
      errors.push(`${envName} no está configurada.`);
    }
  }

  // SPEC rule 3: approver and releaseSigner may coincide in demo,
  // but disputeResolver and platformAddress must be configured separately.
  if (
    accounts.disputeResolver &&
    accounts.platform &&
    accounts.disputeResolver === accounts.platform
  ) {
    errors.push(
      "DISPUTE_RESOLVER_ADDRESS y PLATFORM_ADDRESS deben ser cuentas distintas.",
    );
  }
  if (
    accounts.disputeResolver &&
    accounts.approver &&
    accounts.disputeResolver === accounts.approver
  ) {
    errors.push(
      "DISPUTE_RESOLVER_ADDRESS debe estar separada de APPROVER_ADDRESS.",
    );
  }
  if (
    accounts.disputeResolver &&
    accounts.releaseSigner &&
    accounts.disputeResolver === accounts.releaseSigner
  ) {
    errors.push(
      "DISPUTE_RESOLVER_ADDRESS debe estar separada de RELEASE_SIGNER_ADDRESS.",
    );
  }
  if (
    accounts.approver &&
    accounts.releaseSigner &&
    accounts.approver === accounts.releaseSigner
  ) {
    warnings.push(
      "APPROVER_ADDRESS y RELEASE_SIGNER_ADDRESS coinciden (permitido en demo, configurable por separado).",
    );
  }

  return { ok: errors.length === 0, errors, warnings };
}

async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function checkSorobanRpcHealth(
  config = getStellarConfig(),
  { fetchImpl = fetch, timeoutMs = 8000 } = {},
) {
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      config.rpcUrl,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getHealth",
        }),
      },
      timeoutMs,
    );
    if (!response.ok) {
      return {
        ok: false,
        url: config.rpcUrl,
        httpStatus: response.status,
        error: `Soroban RPC respondió HTTP ${response.status}.`,
      };
    }
    const payload = await response.json();
    const status = payload?.result?.status ?? null;
    return {
      ok: status === "healthy",
      url: config.rpcUrl,
      status,
      latestLedger: payload?.result?.latestLedger ?? null,
      ledgerRetentionWindow: payload?.result?.ledgerRetentionWindow ?? null,
    };
  } catch (error) {
    return {
      ok: false,
      url: config.rpcUrl,
      error: error?.message || "No fue posible conectar con Soroban RPC.",
    };
  }
}

export async function checkTrustlessWorkApi(
  config = getStellarConfig(),
  { fetchImpl = fetch, timeoutMs = 8000 } = {},
) {
  const headers = { Accept: "application/json" };
  if (config.trustlessWorkApiKey) {
    headers["x-api-key"] = config.trustlessWorkApiKey;
  }
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      config.trustlessWorkApiUrl,
      { method: "GET", headers },
      timeoutMs,
    );
    // Any non-5xx HTTP response proves the endpoint is reachable; 401/403 signals missing/invalid key.
    const reachable = response.status < 500;
    return {
      ok: reachable && config.trustlessWorkApiKeyConfigured,
      reachable,
      url: config.trustlessWorkApiUrl,
      httpStatus: response.status,
      apiKeyConfigured: config.trustlessWorkApiKeyConfigured,
    };
  } catch (error) {
    return {
      ok: false,
      reachable: false,
      url: config.trustlessWorkApiUrl,
      apiKeyConfigured: config.trustlessWorkApiKeyConfigured,
      error: error?.message || "No fue posible conectar con Trustless Work API.",
    };
  }
}

export async function checkTestnetAccount(
  address,
  config = getStellarConfig(),
  { fetchImpl = fetch, timeoutMs = 8000 } = {},
) {
  if (!address) {
    return { ok: false, configured: false, address: null, funded: false };
  }
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      `${config.horizonUrl}/accounts/${address}`,
      { method: "GET", headers: { Accept: "application/json" } },
      timeoutMs,
    );
    if (response.status === 404) {
      return {
        ok: false,
        configured: true,
        address,
        funded: false,
        hasAssetTrustline: false,
        error: "Cuenta no fondeada en Testnet (usa Friendbot).",
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        configured: true,
        address,
        funded: false,
        httpStatus: response.status,
      };
    }
    const data = await response.json();
    const balances = Array.isArray(data.balances) ? data.balances : [];
    const native = balances.find((b) => b.asset_type === "native");
    const assetBalance = config.asset.isNative
      ? native
      : balances.find(
          (b) =>
            b.asset_code === config.asset.code &&
            b.asset_issuer === config.asset.issuer,
        );
    return {
      ok: true,
      configured: true,
      address,
      funded: true,
      xlmBalance: native?.balance ?? "0",
      hasAssetTrustline: config.asset.isNative || Boolean(assetBalance),
      assetBalance: assetBalance?.balance ?? null,
    };
  } catch (error) {
    return {
      ok: false,
      configured: true,
      address,
      funded: false,
      error: error?.message || "No fue posible consultar Horizon.",
    };
  }
}

export async function verifyStellarSetup(
  config = getStellarConfig(),
  options = {},
) {
  const accountValidation = validateSigningAccounts(config.accounts);
  const [rpc, trustlessWork, accountEntries] = await Promise.all([
    checkSorobanRpcHealth(config, options),
    checkTrustlessWorkApi(config, options),
    Promise.all(
      Object.entries(config.accounts).map(async ([role, address]) => [
        role,
        await checkTestnetAccount(address, config, options),
      ]),
    ),
  ]);
  const accounts = Object.fromEntries(accountEntries);
  const allAccountsFunded = Object.values(accounts).every((a) => a.ok);

  return {
    ok:
      rpc.ok &&
      trustlessWork.reachable &&
      accountValidation.ok &&
      allAccountsFunded,
    network: config.network,
    asset: {
      code: config.asset.code,
      issuer: config.asset.issuer,
      decimals: config.asset.decimals,
      copPerToken: config.asset.copPerToken,
    },
    rpc,
    trustlessWork,
    accounts,
    accountValidation,
    checkedAt: new Date().toISOString(),
  };
}
