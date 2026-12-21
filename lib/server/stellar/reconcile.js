import { StrKey, TransactionBuilder } from "@stellar/stellar-sdk";
import { ApiError, audit, check, one, rows } from "../db.js";
import { assertNoSecretMaterial } from "./asset.js";
import {
  DEFAULT_CHALLENGE_TTL_SECONDS,
  TESTNET_NETWORK,
  TESTNET_PASSPHRASE,
  getStellarConfig,
} from "./config.js";

const TX_HASH_RE = /^[0-9a-f]{64}$/i;

export const SIGNING_INTENT_OPERATIONS = Object.freeze([
  "credential_grant",
  "credential_revoke",
  "escrow_deploy",
  "escrow_cancel",
  "donation_direct",
  "donation_foundation",
  "donation_forward",
  "milestone_evidence",
  "milestone_approve",
  "milestone_release",
  "milestone_approve_release",
  "milestone_dispute",
  "milestone_dispute_resolve",
]);

export function explorerTxUrl(txHash, config = getStellarConfig()) {
  const normalized = normalizeTxHash(txHash);
  return `${config.expertUrl}/tx/${normalized}`;
}

export function normalizeTxHash(txHash) {
  check(
    typeof txHash === "string" && TX_HASH_RE.test(txHash.trim()),
    "Hash de transacción Stellar inválido (se esperan 64 caracteres hexadecimales).",
    400,
  );
  return txHash.trim().toLowerCase();
}

export function validateUnsignedXdr(
  unsignedXdr,
  networkPassphrase = TESTNET_PASSPHRASE,
) {
  assertNoSecretMaterial(unsignedXdr);
  check(
    typeof unsignedXdr === "string" && unsignedXdr.trim().length > 0,
    "unsigned_xdr es obligatorio.",
    400,
  );
  try {
    const tx = TransactionBuilder.fromXDR(
      unsignedXdr.trim(),
      networkPassphrase,
    );
    return {
      xdr: unsignedXdr.trim(),
      txHash: Buffer.from(tx.hash()).toString("hex"),
      source: typeof tx.source === "string" ? tx.source : null,
    };
  } catch {
    check(false, "unsigned_xdr inválido para Stellar Testnet.", 400);
  }
}

/**
 * Verifies a transaction hash on Stellar Testnet via Soroban RPC (getTransaction)
 * with Horizon fallback for classic Stellar payments.
 */
export async function verifyTransactionOnTestnet(
  txHash,
  config = getStellarConfig(),
  { fetchImpl = fetch, timeoutMs = 8000 } = {},
) {
  const normalized = normalizeTxHash(txHash);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const rpcResponse = await fetchImpl(config.rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTransaction",
        params: { hash: normalized },
      }),
      signal: controller.signal,
    });

    if (rpcResponse.ok) {
      const rpcData = await rpcResponse.json();
      const result = rpcData?.result;
      if (result?.status === "SUCCESS") {
        return {
          tx_hash: normalized,
          status: "confirmed",
          source_api: "soroban-rpc",
          ledger: result.ledger ?? null,
          envelope_xdr: result.envelopeXdr ?? null,
          result_meta_xdr: result.resultMetaXdr ?? null,
          explorer_url: explorerTxUrl(normalized, config),
        };
      }
      if (result?.status === "FAILED") {
        return {
          tx_hash: normalized,
          status: "failed",
          source_api: "soroban-rpc",
          ledger: result.ledger ?? null,
          envelope_xdr: result.envelopeXdr ?? null,
          explorer_url: explorerTxUrl(normalized, config),
        };
      }
    }

    // Fallback to Horizon for classic Stellar transactions (e.g. ViaFoundation bridge transfers)
    const horizonResponse = await fetchImpl(
      `${config.horizonUrl}/transactions/${normalized}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      },
    );
    if (horizonResponse.status === 404) {
      return {
        tx_hash: normalized,
        status: "pending",
        source_api: "horizon",
        ledger: null,
        envelope_xdr: null,
        explorer_url: explorerTxUrl(normalized, config),
      };
    }
    if (horizonResponse.ok) {
      const tx = await horizonResponse.json();
      return {
        tx_hash: normalized,
        status: tx.successful ? "confirmed" : "failed",
        source_api: "horizon",
        ledger: tx.ledger ?? null,
        envelope_xdr: tx.envelope_xdr ?? null,
        explorer_url: explorerTxUrl(normalized, config),
      };
    }

    check(
      false,
      "No fue posible verificar la transacción en Stellar Testnet.",
      503,
    );
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      503,
      error?.name === "AbortError"
        ? "Tiempo de espera agotado al verificar la transacción en Stellar Testnet."
        : "No fue posible conectar con Stellar Testnet para verificar la transacción.",
      { code: "STELLAR_RPC_UNAVAILABLE" },
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Persists a prepared non-custodial signing intent for Varial Wallet.
 */
export async function prepareSigningIntent(
  db,
  {
    user,
    operationType,
    entityType,
    entityId = null,
    signerAddress,
    unsignedXdr,
    ttlSeconds = DEFAULT_CHALLENGE_TTL_SECONDS,
    metadata = {},
  },
) {
  assertNoSecretMaterial({ signerAddress, unsignedXdr, metadata });
  check(
    SIGNING_INTENT_OPERATIONS.includes(operationType),
    "Tipo de operación Stellar no soportado.",
    400,
  );
  check(
    StrKey.isValidEd25519PublicKey(signerAddress),
    "Dirección pública del firmante inválida.",
    400,
  );
  const parsed = validateUnsignedXdr(unsignedXdr, TESTNET_PASSPHRASE);
  // Una XDR preparada por terceros (p. ej. Trustless Work) puede caducar antes
  // que el TTL: si se reutilizara después, Stellar la rechaza con tx_too_late.
  let expiresMs = Date.now() + ttlSeconds * 1000;
  try {
    const maxTime = Number(
      TransactionBuilder.fromXDR(parsed.xdr ?? unsignedXdr, TESTNET_PASSPHRASE).timeBounds?.maxTime ?? 0,
    );
    if (maxTime > 0) expiresMs = Math.min(expiresMs, (maxTime - 15) * 1000);
  } catch {
    // validateUnsignedXdr ya validó la XDR; si no hay timeBounds se usa el TTL.
  }
  const expiresAt = new Date(expiresMs);

  const intent = await one(
    `INSERT INTO stellar_intents(
      actor_id,operation_type,entity_type,entity_id,signer_address,
      network,network_passphrase,unsigned_xdr,status,metadata_json,expires_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'prepared',$9,$10)
    RETURNING id,operation_type,entity_type,entity_id,signer_address,network,network_passphrase,unsigned_xdr,status,expires_at`,
    [
      user.id,
      operationType,
      entityType,
      entityId,
      signerAddress,
      TESTNET_NETWORK,
      TESTNET_PASSPHRASE,
      parsed.xdr,
      metadata,
      expiresAt,
    ],
    db,
  );

  await audit(db, user, entityType, entityId ?? intent.id, "intent_prepared", {
    intent_id: intent.id,
    operation_type: operationType,
    signer_address: signerAddress,
  });

  return intent;
}

/**
 * Reconciles a prepared signing intent idempotently after Varial Wallet signing or cancellation.
 */
export async function reconcileSigningIntent(
  db,
  {
    user,
    intentId,
    status,
    txHash,
    reason = null,
    config = getStellarConfig(),
    fetchImpl = fetch,
  },
) {
  assertNoSecretMaterial({ intentId, status, txHash, reason });

  const intent = await one(
    "SELECT * FROM stellar_intents WHERE id=$1 AND actor_id=$2 FOR UPDATE",
    [intentId, user.id],
    db,
  );

  if (status === "cancelled") {
    if (intent.status === "cancelled") {
      return { intent_id: intent.id, status: "cancelled", idempotent: true };
    }
    check(
      intent.status === "prepared",
      "La intención ya fue procesada y no se puede cancelar.",
      409,
    );
    await db.query(
      "UPDATE stellar_intents SET status='cancelled', reconciled_at=now() WHERE id=$1",
      [intent.id],
    );
    await audit(
      db,
      user,
      intent.entity_type,
      intent.entity_id ?? intent.id,
      "intent_cancelled",
      { intent_id: intent.id, operation_type: intent.operation_type, reason },
    );
    return { intent_id: intent.id, status: "cancelled", idempotent: false };
  }

  const normalizedHash = normalizeTxHash(txHash);

  if (intent.status === "confirmed") {
    check(
      intent.tx_hash === normalizedHash,
      "La intención ya fue conciliada con un hash diferente.",
      409,
    );
    return {
      intent_id: intent.id,
      status: "confirmed",
      tx_hash: intent.tx_hash,
      ledger: intent.ledger,
      explorer_url: explorerTxUrl(intent.tx_hash, config),
      idempotent: true,
    };
  }

  check(
    intent.status === "prepared" || intent.status === "submitted",
    "La intención no admite conciliación en su estado actual.",
    409,
  );
  // El plazo limita la firma. Una operación de hito ya enviada se puede
  // volver a consultar con su mismo hash aunque haya vencido ese plazo.
  const submittedMilestone = intent.status === "submitted" &&
    ["milestone_approve", "milestone_release"].includes(intent.operation_type) &&
    intent.tx_hash === normalizedHash;
  check(
    submittedMilestone || new Date(intent.expires_at).getTime() > Date.now(),
    "La intención de firma ha caducado.",
    409,
  );

  const duplicate = await rows(
    "SELECT id FROM stellar_intents WHERE tx_hash=$1 AND id <> $2",
    [normalizedHash, intent.id],
    db,
  );
  check(
    duplicate.length === 0,
    "Ese hash de transacción ya fue conciliado en otra intención.",
    409,
  );

  const verification = await verifyTransactionOnTestnet(
    normalizedHash,
    config,
    { fetchImpl },
  );

  if (verification.status === "pending") {
    await db.query(
      "UPDATE stellar_intents SET status='submitted', tx_hash=$2 WHERE id=$1",
      [intent.id, normalizedHash],
    );
    return {
      intent_id: intent.id,
      status: "submitted",
      tx_hash: normalizedHash,
      explorer_url: verification.explorer_url,
      idempotent: false,
    };
  }

  if (verification.status === "failed") {
    await db.query(
      "UPDATE stellar_intents SET status='failed', tx_hash=$2, ledger=$3, reconciled_at=now() WHERE id=$1",
      [intent.id, normalizedHash, verification.ledger],
    );
    await audit(
      db,
      user,
      intent.entity_type,
      intent.entity_id ?? intent.id,
      "intent_failed",
      {
        intent_id: intent.id,
        operation_type: intent.operation_type,
        tx_hash: normalizedHash,
      },
    );
    check(false, "La transacción falló en Stellar Testnet.", 409);
  }

  await db.query(
    "UPDATE stellar_intents SET status='confirmed', tx_hash=$2, ledger=$3, reconciled_at=now() WHERE id=$1",
    [intent.id, normalizedHash, verification.ledger],
  );
  await audit(
    db,
    user,
    intent.entity_type,
    intent.entity_id ?? intent.id,
    "intent_confirmed",
    {
      intent_id: intent.id,
      operation_type: intent.operation_type,
      tx_hash: normalizedHash,
      ledger: verification.ledger,
    },
  );

  return {
    intent_id: intent.id,
    status: "confirmed",
    tx_hash: normalizedHash,
    ledger: verification.ledger,
    explorer_url: verification.explorer_url,
    result_meta_xdr: verification.result_meta_xdr ?? null,
    idempotent: false,
  };
}
