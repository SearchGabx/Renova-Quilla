import {
  Account,
  Address,
  Contract,
  StrKey,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { ApiError, audit, check, one, rows } from "../db.js";
import { assertNoSecretMaterial } from "./asset.js";
import {
  TESTNET_NETWORK,
  TESTNET_PASSPHRASE,
  getStellarConfig,
} from "./config.js";
import {
  explorerTxUrl,
  prepareSigningIntent,
  reconcileSigningIntent,
} from "./reconcile.js";

export const BADGE_ACTIONS = Object.freeze({
  INIT: "init",
  GRANT: "grant_badge",
  REVOKE: "revoke_badge",
  HAS_ACTIVE: "has_active_badge",
  STATUS: "badge_status",
});

async function fetchJsonWithTimeout(
  fetchImpl,
  url,
  options = {},
  timeoutMs = 8000,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      ...options,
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
    return { response, json, text };
  } catch (error) {
    throw new ApiError(
      503,
      error?.name === "AbortError"
        ? "Tiempo de espera agotado al consultar Stellar Testnet."
        : "No fue posible conectar con Stellar Testnet RPC.",
      { code: "STELLAR_RPC_UNAVAILABLE" },
    );
  } finally {
    clearTimeout(timer);
  }
}

async function fetchAccountSequence(
  address,
  config,
  { fetchImpl = fetch, timeoutMs = 8000 } = {},
) {
  const { response, json } = await fetchJsonWithTimeout(
    fetchImpl,
    `${config.horizonUrl}/accounts/${address}`,
    { method: "GET", headers: { Accept: "application/json" } },
    timeoutMs,
  );
  if (response.status === 404) {
    throw new ApiError(
      409,
      "La cuenta firmante no está fondeada en Stellar Testnet (usa Friendbot).",
      { code: "UNFUNDED_TESTNET_ACCOUNT" },
    );
  }
  if (!response.ok || !json?.sequence) {
    throw new ApiError(
      503,
      "No fue posible consultar la secuencia de la cuenta en Stellar Horizon.",
      { code: "STELLAR_HORIZON_UNAVAILABLE" },
    );
  }
  return String(json.sequence);
}

async function simulateSorobanTx(
  txXdr,
  config,
  { fetchImpl = fetch, timeoutMs = 8000 } = {},
) {
  const { response, json } = await fetchJsonWithTimeout(
    fetchImpl,
    config.rpcUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "simulateTransaction",
        params: { transaction: txXdr },
      }),
    },
    timeoutMs,
  );

  if (!response.ok || !json || json.error) {
    throw new ApiError(
      503,
      json?.error?.message
        ? `Error de Soroban RPC: ${json.error.message}`
        : "Soroban RPC no está disponible en este momento.",
      { code: "STELLAR_RPC_UNAVAILABLE" },
    );
  }

  return json.result;
}

function assertBadgeContractConfigured(config) {
  check(
    Boolean(config.badgeContractId) &&
      StrKey.isValidContract(config.badgeContractId),
    "RENOVA_BADGE_CONTRACT_ID no está configurado con un contrato Soroban válido (C...).",
    503,
  );
  return config.badgeContractId;
}

/**
 * Simulates `has_active_badge(org)` on Soroban Testnet RPC.
 * Fails closed (503) if Soroban RPC is unreachable or returns an error.
 */
export async function queryBadgeOnTestnet(
  orgStellarAddress,
  config = getStellarConfig(),
  { fetchImpl = fetch, timeoutMs = 8000 } = {},
) {
  assertNoSecretMaterial(orgStellarAddress);
  const contractId = assertBadgeContractConfigured(config);
  check(
    typeof orgStellarAddress === "string" &&
      StrKey.isValidEd25519PublicKey(orgStellarAddress),
    "La organización debe tener una wallet Stellar Testnet válida (G...).",
    409,
  );

  const contract = new Contract(contractId);
  const sourceAddress = config.accounts.approver || orgStellarAddress;
  const rawTx = new TransactionBuilder(new Account(sourceAddress, "0"), {
    fee: "100",
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(
      contract.call(
        BADGE_ACTIONS.HAS_ACTIVE,
        new Address(orgStellarAddress).toScVal(),
      ),
    )
    .setTimeout(30)
    .build();

  const simResult = await simulateSorobanTx(rawTx.toXDR(), config, {
    fetchImpl,
    timeoutMs,
  });

  if (simResult?.error) {
    throw new ApiError(
      503,
      `No fue posible consultar has_active_badge en Soroban Testnet: ${simResult.error}`,
      { code: "STELLAR_RPC_SIMULATION_FAILED" },
    );
  }

  const retvalXdr = simResult?.results?.[0]?.xdr;
  if (!retvalXdr) {
    throw new ApiError(
      503,
      "Soroban RPC no devolvió un resultado válido para has_active_badge.",
      { code: "STELLAR_RPC_INVALID_RESPONSE" },
    );
  }

  let hasActive;
  try {
    const scVal = xdr.ScVal.fromXDR(retvalXdr, "base64");
    hasActive = scValToNative(scVal);
  } catch {
    throw new ApiError(
      503,
      "No fue posible decodificar la respuesta XDR de has_active_badge.",
      { code: "STELLAR_RPC_INVALID_RESPONSE" },
    );
  }

  check(
    typeof hasActive === "boolean",
    "Respuesta inesperada del contrato renova_badge (se esperaba booleano).",
    503,
  );

  return {
    contract_id: contractId,
    org_stellar_address: orgStellarAddress,
    has_active_badge: hasActive,
    status_on_chain: hasActive ? "Active" : "Inactive",
    latest_ledger: simResult.latestLedger ?? null,
    verified_at: new Date().toISOString(),
    source: "soroban-rpc",
  };
}

/**
 * Prepares an unsigned Soroban transaction XDR for `init`, `grant_badge`, or `revoke_badge`.
 * Simulates and assembles the transaction with Soroban resource fees & auth entries
 * so Varial Wallet can sign and submit it without backend key custody.
 */
export async function prepareBadgeTransactionXdr({
  action,
  adminAddress,
  orgAddress = null,
  config = getStellarConfig(),
  fetchImpl = fetch,
  timeoutMs = 8000,
  sequence = null,
}) {
  assertNoSecretMaterial({ action, adminAddress, orgAddress });
  const contractId = assertBadgeContractConfigured(config);

  check(
    [BADGE_ACTIONS.INIT, BADGE_ACTIONS.GRANT, BADGE_ACTIONS.REVOKE].includes(
      action,
    ),
    "Acción de contrato renova_badge no soportada.",
    400,
  );
  check(
    typeof adminAddress === "string" &&
      StrKey.isValidEd25519PublicKey(adminAddress),
    "El administrador debe vincular una wallet Stellar Testnet válida antes de firmar.",
    409,
  );

  const args = [];
  if (action === BADGE_ACTIONS.INIT) {
    args.push(new Address(adminAddress).toScVal());
  } else {
    check(
      typeof orgAddress === "string" &&
        StrKey.isValidEd25519PublicKey(orgAddress),
      "La organización debe tener una wallet Stellar Testnet vinculada antes de emitir o revocar la credencial.",
      409,
    );
    args.push(new Address(orgAddress).toScVal());
  }

  const accountSequence =
    sequence !== null
      ? String(sequence)
      : await fetchAccountSequence(adminAddress, config, {
          fetchImpl,
          timeoutMs,
        });

  const contract = new Contract(contractId);
  const rawTx = new TransactionBuilder(
    new Account(adminAddress, accountSequence),
    {
      fee: "100",
      networkPassphrase: config.networkPassphrase,
    },
  )
    .addOperation(contract.call(action, ...args))
    .setTimeout(config.challengeTtlSeconds)
    .build();

  const simResult = await simulateSorobanTx(rawTx.toXDR(), config, {
    fetchImpl,
    timeoutMs,
  });

  if (simResult?.error) {
    throw new ApiError(
      409,
      `La simulación de ${action} en renova_badge falló: ${simResult.error}`,
      { code: "SOROBAN_SIMULATION_FAILED" },
    );
  }

  let assembledTx;
  try {
    assembledTx = rpc.assembleTransaction(rawTx, simResult).build();
  } catch (error) {
    throw new ApiError(
      503,
      `No fue posible ensamblar la transacción Soroban: ${error?.message || "respuesta incompleta"}`,
      { code: "SOROBAN_ASSEMBLE_FAILED" },
    );
  }

  return {
    unsigned_xdr: assembledTx.toXDR(),
    tx_hash: Buffer.from(assembledTx.hash()).toString("hex"),
    contract_id: contractId,
    method: action,
    signer_address: adminAddress,
    org_address: orgAddress,
    network: TESTNET_NETWORK,
    network_passphrase: TESTNET_PASSPHRASE,
    latest_ledger: simResult.latestLedger ?? null,
  };
}

/**
 * End-to-end DB workflow for `POST /admin/orgs/:orgId/credential/grant` and `.../revoke`.
 * Supports:
 * - Pure local demo shortcut (when RENOVA_DEMO=true, no contract configured, and no XDR intent payload)
 * - Phase 1: Prepare idempotent Soroban XDR intent (no premature local update)
 * - Phase 2: Reconcile confirmed Testnet tx_hash or cancelled signature (updates projection only after confirmation)
 */
export async function executeCredentialTransition(
  db,
  {
    user,
    orgId,
    targetStatus,
    body = {},
    config = getStellarConfig(),
    fetchImpl = fetch,
    env = process.env,
  },
) {
  assertNoSecretMaterial(body);
  check(
    targetStatus === "Active" || targetStatus === "Revoked",
    "Estado objetivo de credencial inválido.",
    400,
  );

  const isGrant = targetStatus === "Active";
  const operationType = isGrant ? "credential_grant" : "credential_revoke";
  const contractAction = isGrant ? BADGE_ACTIONS.GRANT : BADGE_ACTIONS.REVOKE;

  const org = await one(
    `SELECT o.*, u.stellar_address AS org_stellar_address
     FROM organizations o
     JOIN users u ON u.id = o.user_id
     WHERE o.id = $1 FOR UPDATE OF o`,
    [orgId],
    db,
  );

  const hasIntentPayload = Boolean(
    body?.intent_id || body?.action || body?.status || body?.tx_hash,
  );
  const demoEnabled = env.RENOVA_DEMO === "true";

  // Backward-compatible local demo mode when no Soroban contract is configured
  if (demoEnabled && !config.badgeContractId && !hasIntentPayload) {
    if (isGrant) {
      const courses = await rows(
        "SELECT id FROM module_progress WHERE org_id=$1 AND status='approved'",
        [org.id],
        db,
      );
      check(
        courses.length === 3 && org.credential_status !== "Active",
        "Se requieren tres cursos aprobados y una credencial inactiva.",
      );
    } else {
      check(
        org.credential_status === "Active",
        "La credencial debe estar activa.",
      );
    }
    await db.query(
      "UPDATE organizations SET credential_status=$1, credential_updated_at=now() WHERE id=$2",
      [targetStatus, org.id],
    );
    await audit(db, user, "credential", org.id, targetStatus, {
      simulated: true,
    });
    return { credential_status: targetStatus, simulated: true };
  }

  // Phase 2: Reconcile existing signing intent (confirm or cancel)
  if (body?.intent_id) {
    const existingIntent = await one(
      "SELECT * FROM stellar_intents WHERE id=$1 AND actor_id=$2",
      [body.intent_id, user.id],
      db,
    );
    check(
      existingIntent.operation_type === operationType &&
        existingIntent.entity_type === "credential" &&
        existingIntent.entity_id === org.id,
      "La intención de firma no corresponde a esta operación de credencial.",
      400,
    );

    const reconciled = await reconcileSigningIntent(db, {
      user,
      intentId: body.intent_id,
      status: body.status ?? "confirmed",
      txHash: body.tx_hash,
      reason: body.reason ?? null,
      config,
      fetchImpl,
    });

    if (reconciled.status === "cancelled") {
      return {
        intent_id: reconciled.intent_id,
        status: "cancelled",
        credential_status: org.credential_status,
        idempotent: reconciled.idempotent,
      };
    }

    if (reconciled.status === "submitted") {
      return {
        intent_id: reconciled.intent_id,
        status: "submitted",
        tx_hash: reconciled.tx_hash,
        explorer_url: reconciled.explorer_url,
        credential_status: org.credential_status,
        idempotent: false,
      };
    }

    // Confirmed idempotent retry: projection already applied
    if (reconciled.idempotent) {
      return {
        credential_status: org.credential_status,
        intent_id: reconciled.intent_id,
        status: "confirmed",
        tx_hash: reconciled.tx_hash,
        ledger: reconciled.ledger,
        contract_id: org.credential_contract_id ?? config.badgeContractId,
        explorer_url: reconciled.explorer_url,
        simulated: false,
        idempotent: true,
      };
    }

    // Verify on-chain state matches expected transition before updating local projection
    if (config.badgeContractId && org.org_stellar_address) {
      const onChain = await queryBadgeOnTestnet(
        org.org_stellar_address,
        config,
        { fetchImpl },
      );
      check(
        onChain.has_active_badge === isGrant,
        isGrant
          ? "La transacción confirmó en Testnet pero has_active_badge no figura activo."
          : "La transacción confirmó en Testnet pero la credencial sigue activa en cadena.",
        409,
      );
    }

    await db.query(
      `UPDATE organizations
       SET credential_status=$1,
           credential_tx_hash=$2,
           credential_contract_id=$3,
           credential_updated_at=now()
       WHERE id=$4`,
      [targetStatus, reconciled.tx_hash, config.badgeContractId, org.id],
    );

    await audit(db, user, "credential", org.id, targetStatus, {
      simulated: false,
      intent_id: reconciled.intent_id,
      tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
      contract_id: config.badgeContractId,
      org_stellar_address: org.org_stellar_address,
    });

    return {
      credential_status: targetStatus,
      intent_id: reconciled.intent_id,
      status: "confirmed",
      tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
      contract_id: config.badgeContractId,
      explorer_url: reconciled.explorer_url,
      simulated: false,
      idempotent: false,
    };
  }

  // Phase 1: Validate prerequisites and prepare Soroban XDR signing intent
  check(
    Boolean(user.stellar_address) &&
      StrKey.isValidEd25519PublicKey(user.stellar_address),
    "Vincula primero la wallet del administrador en Stellar Testnet.",
    409,
  );
  check(
    Boolean(org.org_stellar_address) &&
      StrKey.isValidEd25519PublicKey(org.org_stellar_address),
    "La organización debe vincular su wallet Stellar Testnet antes de gestionar la credencial.",
    409,
  );

  if (isGrant) {
    const courses = await rows(
      "SELECT id FROM module_progress WHERE org_id=$1 AND status='approved'",
      [org.id],
      db,
    );
    check(
      courses.length === 3 &&
        (org.credential_status !== "Active" || !org.credential_tx_hash),
      "Se requieren tres cursos aprobados y una credencial sin emitir en Stellar Testnet.",
    );
  } else {
    check(
      org.credential_status === "Active",
      "La credencial debe estar activa.",
    );
  }

  // Deduplicate active prepared intent to make prepare retries idempotent
  if (!body?.force_new) {
    const [pending] = await rows(
      `SELECT id,operation_type,entity_type,entity_id,signer_address,network,network_passphrase,unsigned_xdr,status,expires_at,metadata_json
       FROM stellar_intents
       WHERE operation_type=$1
         AND entity_type='credential'
         AND entity_id=$2
         AND signer_address=$3
         AND status='prepared'
         AND expires_at > now()
       ORDER BY created_at DESC
       LIMIT 1`,
      [operationType, org.id, user.stellar_address],
      db,
    );
    if (pending) {
      return {
        intent_id: pending.id,
        status: pending.status,
        operation_type: pending.operation_type,
        method: contractAction,
        unsigned_xdr: pending.unsigned_xdr,
        network: pending.network,
        network_passphrase: pending.network_passphrase,
        signer_address: pending.signer_address,
        org_stellar_address: org.org_stellar_address,
        contract_id:
          pending.metadata_json?.contract_id ?? config.badgeContractId,
        credential_status: org.credential_status,
        expires_at: pending.expires_at,
        idempotent: true,
      };
    }
  }

  const prepared = await prepareBadgeTransactionXdr({
    action: contractAction,
    adminAddress: user.stellar_address,
    orgAddress: org.org_stellar_address,
    config,
    fetchImpl,
  });

  const intent = await prepareSigningIntent(db, {
    user,
    operationType,
    entityType: "credential",
    entityId: org.id,
    signerAddress: user.stellar_address,
    unsignedXdr: prepared.unsigned_xdr,
    ttlSeconds: config.challengeTtlSeconds,
    metadata: {
      contract_id: prepared.contract_id,
      method: contractAction,
      org_id: org.id,
      org_stellar_address: org.org_stellar_address,
      target_status: targetStatus,
    },
  });

  return {
    intent_id: intent.id,
    status: intent.status,
    operation_type: intent.operation_type,
    method: contractAction,
    unsigned_xdr: intent.unsigned_xdr,
    network: intent.network,
    network_passphrase: intent.network_passphrase,
    signer_address: intent.signer_address,
    org_stellar_address: org.org_stellar_address,
    contract_id: prepared.contract_id,
    credential_status: org.credential_status,
    expires_at: intent.expires_at,
    idempotent: false,
  };
}

/**
 * Reads credential status for `GET /orgs/:orgId/credential`, combining local projection
 * with live Soroban RPC `has_active_badge` verification when configured.
 */
export async function readOrganizationCredential(
  org,
  { config = getStellarConfig(), fetchImpl = fetch, env = process.env } = {},
) {
  const explorerUrl = org.credential_tx_hash
    ? explorerTxUrl(org.credential_tx_hash, config)
    : null;

  if (config.badgeContractId && org.org_stellar_address) {
    const onChain = await queryBadgeOnTestnet(org.org_stellar_address, config, {
      fetchImpl,
    });
    return {
      org_id: org.id,
      credential_status: org.credential_status,
      has_active_badge: onChain.has_active_badge,
      on_chain_verified: true,
      in_sync: onChain.has_active_badge === (org.credential_status === "Active"),
      contract_id: onChain.contract_id,
      wallet_linked: Boolean(org.org_stellar_address),
      tx_hash: org.credential_tx_hash ?? null,
      explorer_url: explorerUrl,
      latest_ledger: onChain.latest_ledger,
      verified_at: onChain.verified_at,
    };
  }

  return {
    org_id: org.id,
    credential_status: org.credential_status,
    has_active_badge: org.credential_status === "Active",
    on_chain_verified: false,
    in_sync: true,
    contract_id: org.credential_contract_id ?? config.badgeContractId ?? null,
    wallet_linked: Boolean(org.org_stellar_address),
    tx_hash: org.credential_tx_hash ?? null,
    explorer_url: explorerUrl,
    simulated: env.RENOVA_DEMO === "true",
  };
}
