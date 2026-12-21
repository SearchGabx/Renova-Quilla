import { Asset, StrKey } from "@stellar/stellar-sdk";
import { ApiError, check } from "../db.js";
import {
  assertNoSecretMaterial,
  copToTokenAmount,
  decimalToStroops,
  stroopsToCop,
  stroopsToDecimal,
} from "./asset.js";
import { getStellarConfig, validateSigningAccounts } from "./config.js";
import { validateUnsignedXdr } from "./reconcile.js";

async function trustlessWorkRequest(
  path,
  { method = "GET", body = null, config = getStellarConfig(), fetchImpl = fetch, timeoutMs = 10000 } = {},
) {
  check(
    Boolean(config.trustlessWorkApiKey),
    "TRUSTLESS_WORK_API_KEY no está configurada.",
    503,
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const url = `${config.trustlessWorkApiUrl}${path}`;
  const headers = {
    Accept: "application/json",
    "x-api-key": config.trustlessWorkApiKey,
  };
  if (body !== null) {
    headers["Content-Type"] = "application/json";
  }

  try {
    const response = await fetchImpl(url, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }

    if (response.status >= 500) {
      throw new ApiError(
        503,
        json?.message || `Trustless Work API respondió HTTP ${response.status}.`,
        { code: "TRUSTLESS_WORK_UNAVAILABLE" },
      );
    }
    if (!response.ok) {
      const details = json?.details && typeof json.details === "object"
        ? Object.entries(json.details)
            .map(([field, errors]) => `${field}: ${[].concat(errors).join(", ")}`)
            .join("; ")
        : "";
      throw new ApiError(
        response.status === 401 || response.status === 403 ? 503 : 409,
        (json?.message || `Trustless Work rechazó la operación (HTTP ${response.status}).`) +
          (details ? ` (${details})` : ""),
        {
          code:
            response.status === 401 || response.status === 403
              ? "TRUSTLESS_WORK_AUTH_ERROR"
              : "TRUSTLESS_WORK_REJECTED",
        },
      );
    }

    return json ?? {};
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      503,
      error?.name === "AbortError"
        ? "Tiempo de espera agotado al conectar con Trustless Work."
        : "No fue posible conectar con Trustless Work API.",
      { code: "TRUSTLESS_WORK_UNAVAILABLE" },
    );
  } finally {
    clearTimeout(timer);
  }
}

function parseNonNegativeStroops(value) {
  if (value === null || value === undefined || value === "") return 0n;
  const normalized = String(value).trim();
  if (/^0(?:\.0+)?$/.test(normalized)) return 0n;
  return decimalToStroops(normalized);
}

/**
 * Builds and validates the multi-release escrow deployment payload for Trustless Work.
 * Enforces SPEC rule 3:
 * - Positive integer COP goal and milestones
 * - Exact sum of milestones === goal_cop
 * - Unique engagementId tied to campaignId
 * - Organization as serviceProvider and milestone receiver
 * - Separated disputeResolver and platformAddress (approver & releaseSigner configurable)
 */
export function buildMultiReleaseEscrowPayload({
  campaignId,
  engagementId = campaignId,
  title,
  description,
  orgAddress,
  goalCop,
  milestones,
  config = getStellarConfig(),
  platformFee = 0,
}) {
  assertNoSecretMaterial({
    campaignId,
    engagementId,
    title,
    description,
    orgAddress,
    milestones,
  });

  const accountCheck = validateSigningAccounts(config.accounts);
  check(
    accountCheck.ok,
    `Configuración de cuentas de firma incompleta o inválida: ${accountCheck.errors.join(" ")}`,
    503,
  );

  check(
    typeof orgAddress === "string" && StrKey.isValidEd25519PublicKey(orgAddress),
    "La organización debe vincular su wallet Stellar Testnet (G...) antes de desplegar un escrow.",
    409,
  );
  check(
    typeof engagementId === "string" &&
      engagementId.trim().length >= 3 &&
      engagementId.trim().length <= 64,
    "engagementId inválido.",
    400,
  );
  check(
    Number.isSafeInteger(goalCop) && goalCop > 0,
    "La meta en COP debe ser un entero positivo.",
    400,
  );
  check(
    Array.isArray(milestones) && milestones.length >= 1 && milestones.length <= 20,
    "El proyecto debe incluir entre 1 y 20 hitos.",
    400,
  );

  let sumCop = 0;
  let totalStroops = 0n;
  const convertedMilestones = milestones.map((item, idx) => {
    check(
      Number.isSafeInteger(item.amount_cop) && item.amount_cop > 0,
      `El hito ${idx + 1} debe tener un monto COP entero positivo.`,
      400,
    );
    sumCop += item.amount_cop;
    const token = copToTokenAmount(item.amount_cop, config.asset, "HALF_UP");
    totalStroops += BigInt(token.stroops);
    return {
      position: idx + 1,
      title: item.title,
      amount_cop: item.amount_cop,
      stroops: token.stroops,
      token_amount: token.token_amount,
    };
  });

  check(
    sumCop === goalCop,
    "Los hitos deben sumar exactamente la meta en COP.",
    400,
  );

  const roles = Object.freeze({
    approver: config.accounts.approver,
    serviceProvider: orgAddress,
    platformAddress: config.accounts.platform,
    releaseSigner: config.accounts.releaseSigner,
    disputeResolver: config.accounts.disputeResolver,
  });

  const payload = {
    signer: orgAddress,
    engagementId: engagementId.trim(),
    title,
    description,
    platformFee,
    trustline: {
      address: config.asset.isNative
        ? Asset.native().contractId(config.networkPassphrase)
        : config.asset.issuer,
      symbol: config.asset.code,
    },
    roles,
    // Trustless Work rechaza roles.receiver, milestoneId y trustline.decimals
    // ("property … should not exist"); el receptor va en cada hito.
    milestones: convertedMilestones.map((m) => ({
      description: m.title,
      amount: Number(m.token_amount),
      receiver: orgAddress,
    })),
  };

  return {
    payload,
    summary: {
      engagement_id: engagementId.trim(),
      goal_cop: goalCop,
      total_stroops: totalStroops.toString(),
      total_token_amount: stroopsToDecimal(totalStroops),
      asset_code: config.asset.code,
      asset_issuer: config.asset.issuer,
      roles,
      milestones: convertedMilestones,
    },
  };
}

/**
 * Calls Trustless Work `POST /deployer/multi-release` and validates the unsigned XDR.
 */
export async function deployMultiReleaseEscrow(
  payload,
  config = getStellarConfig(),
  { fetchImpl = fetch, timeoutMs = 10000 } = {},
) {
  const json = await trustlessWorkRequest("/deployer/multi-release", {
    method: "POST",
    body: payload,
    config,
    fetchImpl,
    timeoutMs,
  });

  const rawXdr =
    json.unsignedTransaction ?? json.unsignedXdr ?? json.unsigned_xdr ?? json.xdr;
  const parsed = validateUnsignedXdr(rawXdr, config.networkPassphrase);

  const contractId = json.contractId ?? json.contract_id ?? null;
  if (contractId !== null) {
    check(
      typeof contractId === "string" && StrKey.isValidContract(contractId),
      "Trustless Work devolvió un contractId de escrow inválido.",
      503,
    );
  }

  return {
    unsigned_xdr: parsed.xdr,
    tx_hash: parsed.txHash,
    contract_id: contractId,
    raw: json,
  };
}

export async function submitEscrowDeployment(
  signedXdr,
  config,
  { fetchImpl = fetch } = {},
) {
  const submission = await trustlessWorkRequest("/helper/send-transaction", {
    method: "POST",
    // La API rechaza returnEscrowDataIsRequired ("should not exist").
    body: { signedXdr },
    config,
    fetchImpl,
  });
  check(
    submission.status !== "ERROR",
    submission.message || "Trustless Work no pudo enviar el despliegue a Stellar Testnet.",
    503,
  );
  return submission;
}

/**
 * Queries live multi-release escrow state and on-chain token balance from Trustless Work.
 */
export async function fetchEscrowFromTrustlessWork(
  contractId,
  config = getStellarConfig(),
  { fetchImpl = fetch, timeoutMs = 10000 } = {},
) {
  assertNoSecretMaterial(contractId);
  check(
    typeof contractId === "string" && StrKey.isValidContract(contractId),
    "Identificador de contrato de escrow inválido (C...).",
    400,
  );

  const detailsRaw = await trustlessWorkRequest(
    `/helper/get-escrow-by-contract-ids?contractIds[]=${encodeURIComponent(contractId)}`,
    { method: "GET", config, fetchImpl, timeoutMs },
  );

  const escrow = Array.isArray(detailsRaw)
    ? detailsRaw.find((item) => (item?.contractId ?? item?.contract_id) === contractId) ??
      detailsRaw[0]
    : detailsRaw?.escrow ?? detailsRaw?.data?.[0] ?? detailsRaw;

  check(
    Boolean(escrow) && typeof escrow === "object",
    "Escrow no encontrado en Trustless Work.",
    404,
  );

  let rawBalance = escrow.balance ?? escrow.currentBalance ?? null;
  if (rawBalance === null || rawBalance === undefined) {
    const balanceRaw = await trustlessWorkRequest(
      `/helper/get-multiple-escrow-balance?addresses[]=${encodeURIComponent(contractId)}`,
      { method: "GET", config, fetchImpl, timeoutMs },
    );
    const entry = Array.isArray(balanceRaw)
      ? balanceRaw.find((item) => (item?.address ?? item?.contractId) === contractId) ??
        balanceRaw[0]
      : balanceRaw?.[contractId] ?? balanceRaw;
    rawBalance = entry?.balance ?? "0";
  }

  const balanceStroops = parseNonNegativeStroops(rawBalance);
  const balanceCopEquiv =
    balanceStroops > 0n
      ? stroopsToCop(balanceStroops, config.asset.copPerToken, "FLOOR")
      : 0;

  return {
    contract_id: contractId,
    engagement_id: escrow.engagementId ?? escrow.engagement_id ?? null,
    title: escrow.title ?? null,
    balance_token: stroopsToDecimal(balanceStroops),
    balance_stroops: balanceStroops.toString(),
    balance_cop_equiv: balanceCopEquiv,
    asset_code: config.asset.code,
    asset_issuer: config.asset.issuer,
    flags: {
      disputed: Boolean(escrow.flags?.disputed ?? escrow.disputed ?? false),
      released: Boolean(escrow.flags?.released ?? escrow.released ?? false),
      resolved: Boolean(escrow.flags?.resolved ?? escrow.resolved ?? false),
    },
    roles: escrow.roles ?? null,
    milestones: Array.isArray(escrow.milestones) ? escrow.milestones : [],
    synced_at: new Date().toISOString(),
  };
}

/**
 * Prepares campaign-level escrow dispute XDR (`POST /escrow/multi-release/dispute-escrow`),
 * required by Trustless Work before the disputeResolver can distribute refunds.
 */
export async function prepareEscrowDisputeOnTrustlessWork({
  contractId,
  signerAddress,
  config = getStellarConfig(),
  fetchImpl = fetch,
  timeoutMs = 10000,
}) {
  assertNoSecretMaterial({ contractId, signerAddress });
  check(
    typeof contractId === "string" && StrKey.isValidContract(contractId),
    "Identificador de contrato de escrow inválido.",
    400,
  );
  check(
    typeof signerAddress === "string" &&
      StrKey.isValidEd25519PublicKey(signerAddress),
    "Dirección pública del firmante inválida.",
    400,
  );

  const json = await trustlessWorkRequest(
    "/escrow/multi-release/dispute-escrow",
    {
      method: "POST",
      body: { contractId, signer: signerAddress },
      config,
      fetchImpl,
      timeoutMs,
    },
  );

  const rawXdr =
    json.unsignedTransaction ?? json.unsignedXdr ?? json.unsigned_xdr ?? json.xdr;
  const parsed = validateUnsignedXdr(rawXdr, config.networkPassphrase);
  return {
    unsigned_xdr: parsed.xdr,
    tx_hash: parsed.txHash,
    contract_id: contractId,
    signer_address: signerAddress,
  };
}

/**
 * Prepares campaign-level refund resolution XDR (`POST /escrow/multi-release/resolve-dispute`)
 * signed exclusively by the configured `disputeResolver`.
 */
export async function prepareEscrowRefundResolveOnTrustlessWork({
  contractId,
  signerAddress,
  distributions,
  config = getStellarConfig(),
  fetchImpl = fetch,
  timeoutMs = 10000,
}) {
  assertNoSecretMaterial({ contractId, signerAddress, distributions });
  check(
    typeof contractId === "string" && StrKey.isValidContract(contractId),
    "Identificador de contrato de escrow inválido.",
    400,
  );
  check(
    Boolean(config.accounts.disputeResolver) &&
      signerAddress === config.accounts.disputeResolver,
    "Solo el disputeResolver configurado puede firmar la resolución y reembolso del escrow.",
    403,
  );
  check(
    Array.isArray(distributions) && distributions.length > 0,
    "Debes indicar al menos un destinatario para el reembolso.",
    400,
  );

  const normalized = distributions.map((entry, idx) => {
    check(
      typeof entry?.address === "string" &&
        StrKey.isValidEd25519PublicKey(entry.address),
      `Dirección de reembolso inválida en posición ${idx + 1}.`,
      400,
    );
    const stroops = decimalToStroops(entry.amount);
    return {
      address: entry.address,
      amount: stroopsToDecimal(stroops),
      stroops: stroops.toString(),
    };
  });

  const json = await trustlessWorkRequest(
    "/escrow/multi-release/resolve-dispute",
    {
      method: "POST",
      body: {
        contractId,
        signer: signerAddress,
        distributions: normalized.map(({ address, amount }) => ({
          address,
          amount,
        })),
      },
      config,
      fetchImpl,
      timeoutMs,
    },
  );

  const rawXdr =
    json.unsignedTransaction ?? json.unsignedXdr ?? json.unsigned_xdr ?? json.xdr;
  const parsed = validateUnsignedXdr(rawXdr, config.networkPassphrase);
  return {
    unsigned_xdr: parsed.xdr,
    tx_hash: parsed.txHash,
    contract_id: contractId,
    signer_address: signerAddress,
    distributions: normalized,
  };
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

/**
 * Prepares `POST /escrow/multi-release/fund-escrow` unsigned XDR for either
 * DirectToOrg (funder = donor) or ViaFoundation forward (funder = FOUNDATION_ADDRESS).
 */
export async function prepareFundEscrowOnTrustlessWork({
  contractId,
  funderAddress,
  amountCop,
  config = getStellarConfig(),
  fetchImpl = fetch,
  timeoutMs = 10000,
}) {
  assertNoSecretMaterial({ contractId, funderAddress, amountCop });
  check(
    typeof contractId === "string" && StrKey.isValidContract(contractId),
    "Identificador de contrato de escrow inválido (C...).",
    400,
  );
  check(
    typeof funderAddress === "string" &&
      StrKey.isValidEd25519PublicKey(funderAddress),
    "Dirección pública del fondeador inválida.",
    400,
  );

  const token = copToTokenAmount(amountCop, config.asset, "HALF_UP");
  const json = await trustlessWorkRequest("/escrow/multi-release/fund-escrow", {
    method: "POST",
    body: {
      // La API espera signer (no funder), amount numérico y no acepta asset.
      contractId,
      signer: funderAddress,
      amount: Number(token.token_amount),
    },
    config,
    fetchImpl,
    timeoutMs,
  });

  const rawXdr =
    json.unsignedTransaction ?? json.unsignedXdr ?? json.unsigned_xdr ?? json.xdr;
  const parsed = validateUnsignedXdr(rawXdr, config.networkPassphrase);
  return {
    unsigned_xdr: parsed.xdr,
    tx_hash: parsed.txHash,
    contract_id: contractId,
    signer_address: funderAddress,
    token,
  };
}

/**
 * Prepares `POST /escrow/multi-release/change-milestone-status` unsigned XDR.
 * Strictly sends ONLY the 64-hex SHA-256 evidence hash on-chain (never raw files, text, XML, or PII).
 */
export async function prepareMilestoneEvidenceOnTrustlessWork({
  contractId,
  serviceProviderAddress,
  milestoneIndex,
  evidenceHash,
  config = getStellarConfig(),
  fetchImpl = fetch,
  timeoutMs = 10000,
}) {
  assertNoSecretMaterial({
    contractId,
    serviceProviderAddress,
    milestoneIndex,
    evidenceHash,
  });
  check(
    typeof contractId === "string" && StrKey.isValidContract(contractId),
    "Identificador de contrato de escrow inválido.",
    400,
  );
  check(
    typeof serviceProviderAddress === "string" &&
      StrKey.isValidEd25519PublicKey(serviceProviderAddress),
    "Dirección pública de la organización (serviceProvider) inválida.",
    409,
  );
  check(
    Number.isSafeInteger(milestoneIndex) && milestoneIndex >= 0,
    "Índice de hito inválido.",
    400,
  );
  check(
    typeof evidenceHash === "string" && SHA256_HEX_RE.test(evidenceHash.trim()),
    "Solo se permite enviar el hash SHA-256 (64 hex) de la evidencia a la cadena.",
    400,
  );

  const normalizedHash = evidenceHash.trim().toLowerCase();
  const json = await trustlessWorkRequest(
    "/escrow/multi-release/change-milestone-status",
    {
      method: "POST",
      body: {
        contractId,
        serviceProvider: serviceProviderAddress,
        milestoneIndex: String(milestoneIndex),
        newStatus: "completed",
        newEvidence: normalizedHash,
      },
      config,
      fetchImpl,
      timeoutMs,
    },
  );

  const rawXdr =
    json.unsignedTransaction ?? json.unsignedXdr ?? json.unsigned_xdr ?? json.xdr;
  const parsed = validateUnsignedXdr(rawXdr, config.networkPassphrase);
  return {
    unsigned_xdr: parsed.xdr,
    tx_hash: parsed.txHash,
    contract_id: contractId,
    signer_address: serviceProviderAddress,
    milestone_index: milestoneIndex,
    evidence_hash: normalizedHash,
  };
}

/**
 * Prepares `POST /escrow/multi-release/approve-milestone` signed exclusively by `APPROVER_ADDRESS`.
 */
export async function prepareApproveMilestoneOnTrustlessWork({
  contractId,
  approverAddress,
  milestoneIndex,
  config = getStellarConfig(),
  fetchImpl = fetch,
  timeoutMs = 10000,
}) {
  assertNoSecretMaterial({ contractId, approverAddress, milestoneIndex });
  check(
    typeof contractId === "string" && StrKey.isValidContract(contractId),
    "Identificador de contrato de escrow inválido.",
    400,
  );
  check(
    Boolean(config.accounts.approver) &&
      approverAddress === config.accounts.approver,
    "Solo APPROVER_ADDRESS puede aprobar hitos en Trustless Work.",
    403,
  );
  check(
    Number.isSafeInteger(milestoneIndex) && milestoneIndex >= 0,
    "Índice de hito inválido.",
    400,
  );

  const json = await trustlessWorkRequest(
    "/escrow/multi-release/approve-milestone",
    {
      method: "POST",
      body: {
        contractId,
        approver: approverAddress,
        milestoneIndex: String(milestoneIndex),
      },
      config,
      fetchImpl,
      timeoutMs,
    },
  );

  const rawXdr =
    json.unsignedTransaction ?? json.unsignedXdr ?? json.unsigned_xdr ?? json.xdr;
  const parsed = validateUnsignedXdr(rawXdr, config.networkPassphrase);
  return {
    unsigned_xdr: parsed.xdr,
    tx_hash: parsed.txHash,
    contract_id: contractId,
    signer_address: approverAddress,
    milestone_index: milestoneIndex,
  };
}

/**
 * Prepares `POST /escrow/multi-release/release-milestone-funds` signed exclusively by `RELEASE_SIGNER_ADDRESS`.
 */
export async function prepareReleaseMilestoneFundsOnTrustlessWork({
  contractId,
  releaseSignerAddress,
  milestoneIndex,
  config = getStellarConfig(),
  fetchImpl = fetch,
  timeoutMs = 10000,
}) {
  assertNoSecretMaterial({ contractId, releaseSignerAddress, milestoneIndex });
  check(
    typeof contractId === "string" && StrKey.isValidContract(contractId),
    "Identificador de contrato de escrow inválido.",
    400,
  );
  check(
    Boolean(config.accounts.releaseSigner) &&
      releaseSignerAddress === config.accounts.releaseSigner,
    "Solo RELEASE_SIGNER_ADDRESS puede firmar la liberación de fondos del hito.",
    403,
  );
  check(
    Number.isSafeInteger(milestoneIndex) && milestoneIndex >= 0,
    "Índice de hito inválido.",
    400,
  );

  const json = await trustlessWorkRequest(
    "/escrow/multi-release/release-milestone-funds",
    {
      method: "POST",
      body: {
        contractId,
        releaseSigner: releaseSignerAddress,
        milestoneIndex: String(milestoneIndex),
      },
      config,
      fetchImpl,
      timeoutMs,
    },
  );

  const rawXdr =
    json.unsignedTransaction ?? json.unsignedXdr ?? json.unsigned_xdr ?? json.xdr;
  const parsed = validateUnsignedXdr(rawXdr, config.networkPassphrase);
  return {
    unsigned_xdr: parsed.xdr,
    tx_hash: parsed.txHash,
    contract_id: contractId,
    signer_address: releaseSignerAddress,
    milestone_index: milestoneIndex,
  };
}

/**
 * Prepares `POST /escrow/multi-release/dispute-milestone` signed by the organization (`serviceProvider`).
 */
export async function prepareDisputeMilestoneOnTrustlessWork({
  contractId,
  signerAddress,
  milestoneIndex,
  config = getStellarConfig(),
  fetchImpl = fetch,
  timeoutMs = 10000,
}) {
  assertNoSecretMaterial({ contractId, signerAddress, milestoneIndex });
  check(
    typeof contractId === "string" && StrKey.isValidContract(contractId),
    "Identificador de contrato de escrow inválido.",
    400,
  );
  check(
    typeof signerAddress === "string" &&
      StrKey.isValidEd25519PublicKey(signerAddress),
    "Dirección pública del firmante inválida.",
    409,
  );
  check(
    Number.isSafeInteger(milestoneIndex) && milestoneIndex >= 0,
    "Índice de hito inválido.",
    400,
  );

  const json = await trustlessWorkRequest(
    "/escrow/multi-release/dispute-milestone",
    {
      method: "POST",
      body: {
        contractId,
        signer: signerAddress,
        milestoneIndex: String(milestoneIndex),
      },
      config,
      fetchImpl,
      timeoutMs,
    },
  );

  const rawXdr =
    json.unsignedTransaction ?? json.unsignedXdr ?? json.unsigned_xdr ?? json.xdr;
  const parsed = validateUnsignedXdr(rawXdr, config.networkPassphrase);
  return {
    unsigned_xdr: parsed.xdr,
    tx_hash: parsed.txHash,
    contract_id: contractId,
    signer_address: signerAddress,
    milestone_index: milestoneIndex,
  };
}

/**
 * Prepares `POST /escrow/multi-release/resolve-milestone-dispute` signed exclusively by `DISPUTE_RESOLVER_ADDRESS`.
 */
export async function prepareResolveMilestoneDisputeOnTrustlessWork({
  contractId,
  disputeResolverAddress,
  milestoneIndex,
  distributions,
  config = getStellarConfig(),
  fetchImpl = fetch,
  timeoutMs = 10000,
}) {
  assertNoSecretMaterial({
    contractId,
    disputeResolverAddress,
    milestoneIndex,
    distributions,
  });
  check(
    typeof contractId === "string" && StrKey.isValidContract(contractId),
    "Identificador de contrato de escrow inválido.",
    400,
  );
  check(
    Boolean(config.accounts.disputeResolver) &&
      disputeResolverAddress === config.accounts.disputeResolver,
    "Solo el árbitro (DISPUTE_RESOLVER_ADDRESS) puede resolver una disputa de hito.",
    403,
  );
  check(
    Number.isSafeInteger(milestoneIndex) && milestoneIndex >= 0,
    "Índice de hito inválido.",
    400,
  );
  check(
    Array.isArray(distributions) && distributions.length > 0,
    "Debes indicar la distribución de resolución del hito.",
    400,
  );

  const normalized = distributions.map((entry, idx) => {
    check(
      typeof entry?.address === "string" &&
        StrKey.isValidEd25519PublicKey(entry.address),
      `Dirección inválida en la resolución de disputa (posición ${idx + 1}).`,
      400,
    );
    const stroops = decimalToStroops(entry.amount);
    return {
      address: entry.address,
      amount: stroopsToDecimal(stroops),
      stroops: stroops.toString(),
    };
  });

  const json = await trustlessWorkRequest(
    "/escrow/multi-release/resolve-milestone-dispute",
    {
      method: "POST",
      body: {
        contractId,
        disputeResolver: disputeResolverAddress,
        milestoneIndex: String(milestoneIndex),
        distributions: normalized.map(({ address, amount }) => ({
          address,
          amount,
        })),
      },
      config,
      fetchImpl,
      timeoutMs,
    },
  );

  const rawXdr =
    json.unsignedTransaction ?? json.unsignedXdr ?? json.unsigned_xdr ?? json.xdr;
  const parsed = validateUnsignedXdr(rawXdr, config.networkPassphrase);
  return {
    unsigned_xdr: parsed.xdr,
    tx_hash: parsed.txHash,
    contract_id: contractId,
    signer_address: disputeResolverAddress,
    milestone_index: milestoneIndex,
    distributions: normalized,
  };
}
