import {
  Account,
  Asset,
  Memo,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { z } from "zod";
import { ApiError, audit, check, one, rows } from "../db.js";
import { assertNoSecretMaterial, copToTokenAmount } from "./asset.js";
import { getStellarConfig } from "./config.js";
import {
  normalizeTxHash,
  prepareSigningIntent,
  reconcileSigningIntent,
  validateUnsignedXdr,
} from "./reconcile.js";
import { prepareFundEscrowOnTrustlessWork } from "./trustless-work.js";

const amountSchema = z.number().int().positive().max(2_000_000_000);

const donationRequestSchema = z.discriminatedUnion("donation_channel", [
  z.object({
    donation_channel: z.literal("DirectToOrg"),
    amount_cop: amountSchema,
    action: z.enum(["prepare"]).optional(),
    idempotency_key: z.string().trim().min(4).max(120).optional(),
  }),
  z.object({
    donation_channel: z.literal("ViaFoundation"),
    amount_cop: amountSchema,
    donor_legal_name: z.string().trim().min(2).max(120),
    donor_id_doc: z.string().trim().min(4).max(30),
    action: z.enum(["prepare"]).optional(),
    idempotency_key: z.string().trim().min(4).max(120).optional(),
  }),
]);

async function fetchTestnetAccount(
  address,
  config,
  {
    fetchImpl = fetch,
    timeoutMs = 8000,
    missingMessage = "La wallet del donante no está fondeada en Stellar Testnet (usa Friendbot).",
  } = {},
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${config.horizonUrl}/accounts/${address}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (response.status === 404) {
      throw new ApiError(
        409,
        missingMessage,
        { code: "UNFUNDED_TESTNET_ACCOUNT" },
      );
    }
    if (!response.ok) {
      throw new ApiError(
        503,
        "No fue posible consultar la cuenta en Stellar Horizon.",
        { code: "STELLAR_HORIZON_UNAVAILABLE" },
      );
    }
    const data = await response.json();
    if (!data?.sequence) {
      throw new ApiError(503, "Respuesta incompleta de Stellar Horizon.", {
        code: "STELLAR_HORIZON_UNAVAILABLE",
      });
    }
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      503,
      "No fue posible conectar con Stellar Horizon para preparar el pago.",
      { code: "STELLAR_HORIZON_UNAVAILABLE" },
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Builds an unsigned Stellar Testnet payment XDR from the donor wallet to `FOUNDATION_ADDRESS`
 * for the `ViaFoundation` bridge channel (zero PII in memo).
 */
export async function buildFoundationBridgePaymentXdr({
  donorAddress,
  amountCop,
  campaignId,
  config = getStellarConfig(),
  fetchImpl = fetch,
  timeoutMs = 8000,
  sequence = null,
}) {
  assertNoSecretMaterial({ donorAddress, amountCop, campaignId });
  check(
    typeof donorAddress === "string" &&
      StrKey.isValidEd25519PublicKey(donorAddress),
    "Vincula primero tu wallet Stellar Testnet antes de donar.",
    409,
  );
  check(
    Boolean(config.accounts.foundation) &&
      StrKey.isValidEd25519PublicKey(config.accounts.foundation),
    "FOUNDATION_ADDRESS no está configurada para aportes ViaFoundation.",
    503,
  );

  const token = copToTokenAmount(amountCop, config.asset, "HALF_UP");
  const foundation = await fetchTestnetAccount(config.accounts.foundation, config, {
    fetchImpl,
    timeoutMs,
    missingMessage: "La cuenta de la fundación no está activa en Stellar Testnet.",
  });
  if (!config.asset.isNative && config.accounts.foundation !== config.asset.issuer) {
    const trustline = foundation.balances?.find((balance) =>
      balance.asset_code === config.asset.code && balance.asset_issuer === config.asset.issuer,
    );
    check(
      trustline && trustline.is_authorized !== false,
      `La cuenta de la fundación debe habilitar ${config.asset.code} en Stellar Testnet antes de recibir aportes.`,
      409,
    );
  }
  const accountSequence = sequence ?? (await fetchTestnetAccount(donorAddress, config, {
    fetchImpl,
    timeoutMs,
  })).sequence;

  const asset = config.asset.isNative
    ? Asset.native()
    : new Asset(config.asset.code, config.asset.issuer);

  const memoTag = `renova:${String(campaignId).replaceAll("-", "").slice(0, 16)}`;
  const tx = new TransactionBuilder(new Account(donorAddress, String(accountSequence)), {
    fee: "100",
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(
      Operation.payment({
        destination: config.accounts.foundation,
        asset,
        amount: token.token_amount,
      }),
    )
    .addMemo(Memo.text(memoTag))
    .setTimeout(config.challengeTtlSeconds)
    .build();

  return {
    unsigned_xdr: tx.toXDR(),
    tx_hash: Buffer.from(tx.hash()).toString("hex"),
    signer_address: donorAddress,
    destination: config.accounts.foundation,
    memo: memoTag,
    token,
  };
}

/**
 * End-to-end workflow for `POST /projects/:campaignId/donations`.
 * - DirectToOrg funds the escrow directly (`EscrowFunded` after Testnet confirmation -> counts in `raised`).
 * - ViaFoundation pays `FOUNDATION_ADDRESS` (`ReceivedByFoundation` after Testnet confirmation -> excluded from `raised` until `forward`).
 */
export async function executeDonationWorkflow(
  db,
  {
    user,
    campaignId,
    body = {},
    encryptFn,
    config = getStellarConfig(),
    fetchImpl = fetch,
    env = process.env,
  },
) {
  assertNoSecretMaterial(body);

  const campaign = await one(
    "SELECT * FROM campaigns WHERE id=$1 FOR UPDATE",
    [campaignId],
    db,
  );

  // Phase 2: Reconcile confirmed or cancelled donation intent
  if (body?.intent_id) {
    const existingIntent = await one(
      "SELECT * FROM stellar_intents WHERE id=$1 AND actor_id=$2",
      [body.intent_id, user.id],
      db,
    );
    check(
      ["donation_direct", "donation_foundation"].includes(
        existingIntent.operation_type,
      ) &&
        existingIntent.entity_type === "campaign" &&
        existingIntent.entity_id === campaign.id,
      "La intención de firma no corresponde a una donación para esta campaña.",
      400,
    );

    if (body.status !== "cancelled" && existingIntent.status !== "confirmed") {
      const prepared = validateUnsignedXdr(existingIntent.unsigned_xdr, existingIntent.network_passphrase);
      check(
        normalizeTxHash(body.tx_hash) === prepared.txHash,
        "La transacción no coincide con el aporte preparado en Testnet.",
        409,
      );
    }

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
        idempotent: reconciled.idempotent,
      };
    }

    if (reconciled.status === "submitted") {
      return {
        intent_id: reconciled.intent_id,
        status: "submitted",
        tx_hash: reconciled.tx_hash,
        explorer_url: reconciled.explorer_url,
        idempotent: false,
      };
    }

    // Idempotent retry: return existing receipt created for this tx_hash
    const [existingReceipt] = await rows(
      `SELECT id, donation_channel, receipt_status, amount_cop, stellar_tx_hash, funding_tx_hash, simulated
       FROM donation_receipts WHERE stellar_tx_hash=$1`,
      [reconciled.tx_hash],
      db,
    );
    if (existingReceipt) {
      return {
        ...existingReceipt,
        intent_id: reconciled.intent_id,
        status: "confirmed",
        ledger: reconciled.ledger,
        explorer_url: reconciled.explorer_url,
        counts_toward_raised: existingReceipt.receipt_status === "EscrowFunded",
        idempotent: true,
      };
    }

    const meta = existingIntent.metadata_json ?? {};
    const channel = meta.donation_channel;
    const amountCop = Number(meta.amount_cop);
    const via = channel === "ViaFoundation";

    const { total } = await one(
      "SELECT COALESCE(sum(amount_cop),0) AS total FROM donation_receipts WHERE campaign_id=$1",
      [campaign.id],
      db,
    );
    check(
      campaign.status === "Active" &&
        Number(total) + amountCop <= campaign.goal_cop,
      "El aporte excede el saldo disponible del proyecto.",
      409,
    );

    const encryptedIdentity = via
      ? Buffer.from(meta.encrypted_identity_b64, "base64")
      : null;
    const receiptStatus = via ? "ReceivedByFoundation" : "EscrowFunded";

    const receipt = await one(
      `INSERT INTO donation_receipts(
         campaign_id, donor_user_id, amount_cop, donation_channel,
         receipt_status, encrypted_identity, stellar_tx_hash, simulated
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,false)
       RETURNING id, donation_channel, receipt_status, amount_cop, stellar_tx_hash, funding_tx_hash, simulated`,
      [
        campaign.id,
        user.id,
        amountCop,
        channel,
        receiptStatus,
        encryptedIdentity,
        reconciled.tx_hash,
      ],
      db,
    );

    await audit(db, user, "donation", receipt.id, receipt.receipt_status, {
      simulated: false,
      donation_channel: channel,
      amount_cop: amountCop,
      intent_id: reconciled.intent_id,
      stellar_tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
    });

    return {
      ...receipt,
      intent_id: reconciled.intent_id,
      status: "confirmed",
      ledger: reconciled.ledger,
      explorer_url: reconciled.explorer_url,
      counts_toward_raised: receipt.receipt_status === "EscrowFunded",
      idempotent: false,
    };
  }

  // Phase 1: Validate donation payload
  const data = donationRequestSchema.parse(body);
  const via = data.donation_channel === "ViaFoundation";
  const identityBytes = via
    ? encryptFn(
        JSON.stringify({
          name: data.donor_legal_name,
          document: data.donor_id_doc,
        }),
      )
    : null;

  const { total } = await one(
    "SELECT COALESCE(sum(amount_cop),0) AS total FROM donation_receipts WHERE campaign_id=$1",
    [campaign.id],
    db,
  );
  check(
    campaign.status === "Active" &&
      Number(total) + data.amount_cop <= campaign.goal_cop,
    "El aporte excede el saldo disponible del proyecto.",
  );

  const demoEnabled = env.RENOVA_DEMO === "true";
  const explicitPrepare =
    data.action === "prepare" || Boolean(data.idempotency_key);
  const onChainReady = Boolean(
    campaign.trustless_contract_id ||
      (!demoEnabled && (via ? config.accounts.foundation : config.trustlessWorkApiKeyConfigured)),
  );

  // Backward-compatible local demo shortcut when campaign has no on-chain escrow
  if (demoEnabled && !onChainReady && !explicitPrepare) {
    const receipt = await one(
      `INSERT INTO donation_receipts(campaign_id,donor_user_id,amount_cop,
      donation_channel,receipt_status,encrypted_identity,simulated) VALUES ($1,$2,$3,$4,$5,$6,true)
      RETURNING id,receipt_status,simulated`,
      [
        campaign.id,
        user.id,
        data.amount_cop,
        data.donation_channel,
        via ? "ReceivedByFoundation" : "EscrowFunded",
        identityBytes,
      ],
      db,
    );
    await audit(db, user, "donation", receipt.id, receipt.receipt_status, {
      simulated: true,
    });
    return receipt;
  }

  // Real Testnet flow
  check(
    Boolean(user.stellar_address) &&
      StrKey.isValidEd25519PublicKey(user.stellar_address),
    "Vincula primero tu wallet Stellar Testnet antes de donar.",
    409,
  );
  check(
    campaign.escrow_status !== "pending",
    "El escrow de esta campaña aún no ha sido confirmado en Stellar Testnet.",
    409,
  );

  const operationType = via ? "donation_foundation" : "donation_direct";

  // Deduplicate active prepared intent by idempotency_key
  if (data.idempotency_key) {
    const [pending] = await rows(
      `SELECT id, operation_type, signer_address, network, network_passphrase, unsigned_xdr, status, expires_at, metadata_json
       FROM stellar_intents
       WHERE operation_type=$1
         AND actor_id=$2
         AND entity_type='campaign'
         AND entity_id=$3
         AND status='prepared'
         AND expires_at > now()
         AND metadata_json->>'idempotency_key' = $4
       ORDER BY created_at DESC
       LIMIT 1`,
      [operationType, user.id, campaign.id, data.idempotency_key],
      db,
    );
    if (pending) {
      return {
        intent_id: pending.id,
        status: pending.status,
        operation_type: pending.operation_type,
        donation_channel: data.donation_channel,
        amount_cop: data.amount_cop,
        unsigned_xdr: pending.unsigned_xdr,
        network: pending.network,
        network_passphrase: pending.network_passphrase,
        signer_address: pending.signer_address,
        expires_at: pending.expires_at,
        idempotent: true,
      };
    }
  }

  let prepared;
  if (via) {
    prepared = await buildFoundationBridgePaymentXdr({
      donorAddress: user.stellar_address,
      amountCop: data.amount_cop,
      campaignId: campaign.id,
      config,
      fetchImpl,
    });
  } else {
    check(
      Boolean(campaign.trustless_contract_id),
      "La campaña no tiene contrato de escrow desplegado para aportes directos.",
      409,
    );
    prepared = await prepareFundEscrowOnTrustlessWork({
      contractId: campaign.trustless_contract_id,
      funderAddress: user.stellar_address,
      amountCop: data.amount_cop,
      config,
      fetchImpl,
    });
  }

  // Note: NEVER persist plaintext donor PII in metadata_json; store only AES-GCM ciphertext base64.
  const intent = await prepareSigningIntent(db, {
    user,
    operationType,
    entityType: "campaign",
    entityId: campaign.id,
    signerAddress: user.stellar_address,
    unsignedXdr: prepared.unsigned_xdr,
    ttlSeconds: config.challengeTtlSeconds,
    metadata: {
      idempotency_key: data.idempotency_key ?? null,
      donation_channel: data.donation_channel,
      amount_cop: data.amount_cop,
      token_amount: prepared.token.token_amount,
      stroops: prepared.token.stroops,
      asset_code: prepared.token.asset_code,
      destination: via
        ? config.accounts.foundation
        : campaign.trustless_contract_id,
      encrypted_identity_b64: identityBytes
        ? Buffer.from(identityBytes).toString("base64")
        : null,
    },
  });

  return {
    intent_id: intent.id,
    status: intent.status,
    operation_type: intent.operation_type,
    donation_channel: data.donation_channel,
    amount_cop: data.amount_cop,
    token_amount: prepared.token.token_amount,
    asset_code: prepared.token.asset_code,
    destination: via
      ? config.accounts.foundation
      : campaign.trustless_contract_id,
    unsigned_xdr: intent.unsigned_xdr,
    network: intent.network,
    network_passphrase: intent.network_passphrase,
    signer_address: intent.signer_address,
    expires_at: intent.expires_at,
    idempotent: false,
  };
}

/**
 * End-to-end workflow for `POST /admin/donations/:receiptId/forward`.
 * Transfers a `ViaFoundation` receipt from the Foundation bridge account to the campaign escrow,
 * storing the second hash (`funding_tx_hash`) and blocking double-forward attempts.
 */
export async function executeForwardDonationWorkflow(
  db,
  {
    user,
    receiptId,
    body = {},
    config = getStellarConfig(),
    fetchImpl = fetch,
    env = process.env,
  },
) {
  assertNoSecretMaterial(body);

  const record = await one(
    `SELECT d.*, c.status AS campaign_status, c.trustless_contract_id, c.escrow_status
     FROM donation_receipts d
     JOIN campaigns c ON c.id = d.campaign_id
     WHERE d.id = $1 FOR UPDATE OF d`,
    [receiptId],
    db,
  );

  check(
    record.donation_channel === "ViaFoundation",
    "Solo los aportes ViaFoundation requieren traslado desde la cuenta puente.",
    409,
  );
  check(
    record.campaign_status === "Active",
    "La campaña no está activa para recibir traslados.",
    409,
  );

  const demoEnabled = env.RENOVA_DEMO === "true";
  const hasIntentPayload = Boolean(
    body?.intent_id || body?.action || body?.status || body?.tx_hash,
  );

  // Backward-compatible local demo shortcut for simulated receipts
  if (demoEnabled && record.simulated && !hasIntentPayload) {
    check(
      record.receipt_status === "ReceivedByFoundation",
      "El aporte ya fue trasladado o no admite traslado.",
      409,
    );
    const [updated] = await rows(
      `UPDATE donation_receipts SET receipt_status='EscrowFunded'
       WHERE id=$1 AND simulated AND donation_channel='ViaFoundation' AND receipt_status='ReceivedByFoundation'
       RETURNING id, receipt_status`,
      [record.id],
      db,
    );
    check(updated, "El aporte ya fue trasladado o no admite traslado.", 409);
    await audit(db, user, "donation", updated.id, "forwarded", {
      simulated: true,
    });
    return updated;
  }

  // Phase 2: Reconcile confirmed or cancelled forward intent
  if (body?.intent_id) {
    const existingIntent = await one(
      "SELECT * FROM stellar_intents WHERE id=$1 AND actor_id=$2",
      [body.intent_id, user.id],
      db,
    );
    check(
      existingIntent.operation_type === "donation_forward" &&
        existingIntent.entity_type === "donation" &&
        existingIntent.entity_id === record.id,
      "La intención de firma no corresponde al traslado de este aporte.",
      400,
    );

    if (body.status !== "cancelled" && body.tx_hash) {
      const normalizedFundingHash = normalizeTxHash(body.tx_hash);
      check(
        !record.stellar_tx_hash ||
          normalizedFundingHash !== record.stellar_tx_hash.toLowerCase(),
        "El funding_tx_hash del traslado al escrow debe ser distinto al stellar_tx_hash de recepción en Fundación.",
        409,
      );
    }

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
        id: record.id,
        intent_id: reconciled.intent_id,
        status: "cancelled",
        receipt_status: record.receipt_status,
        idempotent: reconciled.idempotent,
      };
    }

    if (reconciled.status === "submitted") {
      return {
        id: record.id,
        intent_id: reconciled.intent_id,
        status: "submitted",
        receipt_status: record.receipt_status,
        tx_hash: reconciled.tx_hash,
        explorer_url: reconciled.explorer_url,
        idempotent: false,
      };
    }

    // Idempotent retry on already-forwarded receipt with same hash
    if (
      reconciled.idempotent &&
      record.receipt_status === "EscrowFunded" &&
      record.funding_tx_hash === reconciled.tx_hash
    ) {
      return {
        id: record.id,
        receipt_status: "EscrowFunded",
        stellar_tx_hash: record.stellar_tx_hash,
        funding_tx_hash: record.funding_tx_hash,
        ledger: reconciled.ledger,
        explorer_url: reconciled.explorer_url,
        intent_id: reconciled.intent_id,
        status: "confirmed",
        idempotent: true,
      };
    }

    // Block double-forward even if a second intent somehow raced
    check(
      record.receipt_status === "ReceivedByFoundation" &&
        !record.funding_tx_hash,
      "El aporte ya fue trasladado al escrow (doble forward bloqueado).",
      409,
    );

    const [updated] = await rows(
      `UPDATE donation_receipts
       SET receipt_status='EscrowFunded', funding_tx_hash=$2
       WHERE id=$1 AND receipt_status='ReceivedByFoundation' AND funding_tx_hash IS NULL
       RETURNING id, receipt_status, stellar_tx_hash, funding_tx_hash`,
      [record.id, reconciled.tx_hash],
      db,
    );
    check(
      updated,
      "El aporte ya fue trasladado al escrow (doble forward bloqueado).",
      409,
    );

    await audit(db, user, "donation", updated.id, "forwarded", {
      simulated: false,
      intent_id: reconciled.intent_id,
      stellar_tx_hash: updated.stellar_tx_hash,
      funding_tx_hash: updated.funding_tx_hash,
      ledger: reconciled.ledger,
      trustless_contract_id: record.trustless_contract_id,
    });

    return {
      ...updated,
      intent_id: reconciled.intent_id,
      status: "confirmed",
      ledger: reconciled.ledger,
      explorer_url: reconciled.explorer_url,
      counts_toward_raised: true,
      idempotent: false,
    };
  }

  // Phase 1: Prepare forward XDR from FOUNDATION_ADDRESS to campaign escrow
  check(
    record.receipt_status === "ReceivedByFoundation" && !record.funding_tx_hash,
    "El aporte ya fue trasladado al escrow (doble forward bloqueado).",
    409,
  );
  check(
    Boolean(record.trustless_contract_id),
    "La campaña no tiene contrato de escrow desplegado.",
    409,
  );
  check(
    Boolean(config.accounts.foundation) &&
      StrKey.isValidEd25519PublicKey(config.accounts.foundation),
    "FOUNDATION_ADDRESS no está configurada para ejecutar el traslado.",
    503,
  );
  if (user.stellar_address) {
    check(
      user.stellar_address === config.accounts.foundation,
      "Solo la wallet puente configurada (FOUNDATION_ADDRESS) puede firmar el traslado al escrow.",
      403,
    );
  }

  // Deduplicate active prepared forward intent for this receipt
  const [pending] = await rows(
    `SELECT id, operation_type, signer_address, network, network_passphrase, unsigned_xdr, status, expires_at
     FROM stellar_intents
     WHERE operation_type='donation_forward'
       AND entity_type='donation'
       AND entity_id=$1
       AND status='prepared'
       AND expires_at > now()
     ORDER BY created_at DESC
     LIMIT 1`,
    [record.id],
    db,
  );
  if (pending) {
    return {
      id: record.id,
      intent_id: pending.id,
      status: pending.status,
      operation_type: pending.operation_type,
      receipt_status: record.receipt_status,
      unsigned_xdr: pending.unsigned_xdr,
      network: pending.network,
      network_passphrase: pending.network_passphrase,
      signer_address: pending.signer_address,
      expires_at: pending.expires_at,
      idempotent: true,
    };
  }

  const prepared = await prepareFundEscrowOnTrustlessWork({
    contractId: record.trustless_contract_id,
    funderAddress: config.accounts.foundation,
    amountCop: record.amount_cop,
    config,
    fetchImpl,
  });

  const intent = await prepareSigningIntent(db, {
    user,
    operationType: "donation_forward",
    entityType: "donation",
    entityId: record.id,
    signerAddress: config.accounts.foundation,
    unsignedXdr: prepared.unsigned_xdr,
    ttlSeconds: config.challengeTtlSeconds,
    metadata: {
      receipt_id: record.id,
      campaign_id: record.campaign_id,
      trustless_contract_id: record.trustless_contract_id,
      amount_cop: record.amount_cop,
      token_amount: prepared.token.token_amount,
      stellar_tx_hash: record.stellar_tx_hash,
    },
  });

  return {
    id: record.id,
    intent_id: intent.id,
    status: intent.status,
    operation_type: intent.operation_type,
    receipt_status: record.receipt_status,
    token_amount: prepared.token.token_amount,
    asset_code: prepared.token.asset_code,
    trustless_contract_id: record.trustless_contract_id,
    unsigned_xdr: intent.unsigned_xdr,
    network: intent.network,
    network_passphrase: intent.network_passphrase,
    signer_address: intent.signer_address,
    expires_at: intent.expires_at,
    idempotent: false,
  };
}
