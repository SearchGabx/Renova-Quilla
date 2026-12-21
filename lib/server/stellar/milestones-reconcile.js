import { StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";
import { audit, check, one, rows } from "../db.js";
import {
  assertNoSecretMaterial,
  copToStroops,
  copToTokenAmount,
} from "./asset.js";
import { getStellarConfig } from "./config.js";
import {
  normalizeTxHash,
  prepareSigningIntent,
  reconcileSigningIntent,
  validateUnsignedXdr,
} from "./reconcile.js";
import {
  fetchEscrowFromTrustlessWork,
  prepareApproveMilestoneOnTrustlessWork,
  prepareDisputeMilestoneOnTrustlessWork,
  prepareMilestoneEvidenceOnTrustlessWork,
  prepareReleaseMilestoneFundsOnTrustlessWork,
  prepareResolveMilestoneDisputeOnTrustlessWork,
} from "./trustless-work.js";

const reasonCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z_]{3,40}$/);

function checkMilestoneTransaction(intent, body) {
  if (body.status === "cancelled") return;
  const prepared = validateUnsignedXdr(intent.unsigned_xdr, intent.network_passphrase);
  check(
    normalizeTxHash(body.tx_hash) === prepared.txHash,
    "La transacción no corresponde a la firma preparada para este hito.",
    409,
  );
}

async function verifyMilestoneLiquidity(
  db,
  { campaign, milestoneItem, config, fetchImpl },
) {
  const { raised, released } = await one(
    "SELECT raised,released FROM project_balances WHERE id=$1",
    [campaign.id],
    db,
  );
  const localAvailable = Number(raised) - Number(released);
  check(
    Number(raised) >= Number(released) + Number(milestoneItem.amount_cop),
    "Saldo insuficiente para liberar este hito.",
    409,
  );

  let onChain = null;
  if (campaign.trustless_contract_id && config.trustlessWorkApiKeyConfigured) {
    onChain = await fetchEscrowFromTrustlessWork(
      campaign.trustless_contract_id,
      config,
      { fetchImpl },
    );
    const requiredStroops = copToStroops(
      milestoneItem.amount_cop,
      config.asset.copPerToken,
      "HALF_UP",
    );
    check(
      BigInt(onChain.balance_stroops) >= requiredStroops,
      "Liquidez insuficiente en el contrato escrow en Stellar Testnet para liberar este hito.",
      409,
    );
  }

  return {
    raised: Number(raised),
    released: Number(released),
    local_available_cop: localAvailable,
    on_chain: onChain,
  };
}

/**
 * Reconciles on-chain evidence submission (`POST /projects/:campaignId/milestones/:milestoneId/evidence`).
 * Strictly sends ONLY the 64-hex SHA-256 hash to Trustless Work (`change-milestone-status`).
 */
export async function executeMilestoneEvidenceOnChain(
  db,
  {
    user,
    campaign,
    milestoneItem,
    evidenceFile = null,
    invoice = null,
    body = {},
    config = getStellarConfig(),
    fetchImpl = fetch,
  },
) {
  assertNoSecretMaterial(body);

  // Phase 2: Reconcile confirmed or cancelled evidence intent
  if (body?.intent_id) {
    const existingIntent = await one(
      "SELECT * FROM stellar_intents WHERE id=$1 AND actor_id=$2",
      [body.intent_id, user.id],
      db,
    );
    check(
      existingIntent.operation_type === "milestone_evidence" &&
        existingIntent.entity_type === "milestone" &&
        existingIntent.entity_id === milestoneItem.id,
      "La intención de firma no corresponde a la evidencia de este hito.",
      400,
    );

    checkMilestoneTransaction(existingIntent, body);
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
        status: milestoneItem.status,
        evidence_intent_status: "cancelled",
        idempotent: reconciled.idempotent,
      };
    }

    if (reconciled.status === "submitted") {
      return {
        intent_id: reconciled.intent_id,
        status: milestoneItem.status,
        evidence_intent_status: "submitted",
        tx_hash: reconciled.tx_hash,
        explorer_url: reconciled.explorer_url,
        idempotent: false,
      };
    }

    if (
      reconciled.idempotent &&
      milestoneItem.status === "Submitted" &&
      milestoneItem.evidence_tx_hash === reconciled.tx_hash
    ) {
      return {
        status: "Submitted",
        id: existingIntent.metadata_json?.evidence_file_id ?? null,
        sha256_hash: existingIntent.metadata_json?.sha256_hash ?? null,
        evidence_tx_hash: milestoneItem.evidence_tx_hash,
        ledger: reconciled.ledger,
        explorer_url: reconciled.explorer_url,
        intent_id: reconciled.intent_id,
        simulated: false,
        idempotent: true,
      };
    }

    check(
      ["Pending", "Rejected"].includes(milestoneItem.status),
      "El hito no admite entrega en su estado actual.",
      409,
    );

    const invoiceId = existingIntent.metadata_json?.invoice_id;
    if (invoiceId) {
      const [latest] = await rows(
        "SELECT id,validation_status FROM invoice_xml WHERE milestone_id=$1 ORDER BY uploaded_at DESC LIMIT 1",
        [milestoneItem.id],
        db,
      );
      check(
        latest?.id === invoiceId && latest.validation_status !== "rejected",
        "El XML cambió durante la firma. Envía el soporte vigente.",
      );
    }
    await db.query(
      `UPDATE milestones
       SET status='Submitted', reason_code=NULL, evidence_tx_hash=$2
       WHERE id=$1`,
      [milestoneItem.id, reconciled.tx_hash],
    );

    await audit(db, user, "milestone", milestoneItem.id, "Submitted", {
      simulated: false,
      intent_id: reconciled.intent_id,
      evidence_file_id: existingIntent.metadata_json?.evidence_file_id ?? null,
      invoice_id: invoiceId ?? null,
      sha256_hash: existingIntent.metadata_json?.sha256_hash ?? null,
      evidence_tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
    });

    return {
      status: "Submitted",
      id: existingIntent.metadata_json?.evidence_file_id ?? null,
      sha256_hash: existingIntent.metadata_json?.sha256_hash ?? null,
      evidence_tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
      explorer_url: reconciled.explorer_url,
      intent_id: reconciled.intent_id,
      simulated: false,
      idempotent: false,
    };
  }

  // Phase 1: Prepare change-milestone-status XDR with ONLY sha256_hash
  check(
    ["Pending", "Rejected"].includes(milestoneItem.status),
    "El hito ya fue enviado.",
    409,
  );
  const support = evidenceFile ?? invoice;
  check(
    Boolean(support?.sha256_hash),
    "Se requiere el hash SHA-256 de la evidencia privada.",
    400,
  );
  check(
    Boolean(campaign.trustless_contract_id),
    "La campaña no tiene contrato de escrow desplegado.",
    409,
  );
  check(
    Boolean(user.stellar_address) &&
      StrKey.isValidEd25519PublicKey(user.stellar_address),
    "Vincula primero la wallet Stellar Testnet de la organización (serviceProvider).",
    409,
  );

  const milestoneIndex = Math.max(0, Number(milestoneItem.position) - 1);
  const prepared = await prepareMilestoneEvidenceOnTrustlessWork({
    contractId: campaign.trustless_contract_id,
    serviceProviderAddress: user.stellar_address,
    milestoneIndex,
    evidenceHash: support.sha256_hash,
    config,
    fetchImpl,
  });

  const intent = await prepareSigningIntent(db, {
    user,
    operationType: "milestone_evidence",
    entityType: "milestone",
    entityId: milestoneItem.id,
    signerAddress: user.stellar_address,
    unsignedXdr: prepared.unsigned_xdr,
    ttlSeconds: config.challengeTtlSeconds,
    metadata: {
      campaign_id: campaign.id,
      milestone_id: milestoneItem.id,
      milestone_index: milestoneIndex,
      evidence_file_id: evidenceFile?.id ?? null,
      invoice_id: invoice?.id ?? null,
      sha256_hash: prepared.evidence_hash,
      trustless_contract_id: campaign.trustless_contract_id,
    },
  });

  return {
    id: evidenceFile?.id ?? null,
    sha256_hash: prepared.evidence_hash,
    intent_id: intent.id,
    status: intent.status,
    milestone_status: milestoneItem.status,
    operation_type: intent.operation_type,
    unsigned_xdr: intent.unsigned_xdr,
    network: intent.network,
    network_passphrase: intent.network_passphrase,
    signer_address: intent.signer_address,
    expires_at: intent.expires_at,
    idempotent: false,
  };
}

/**
 * End-to-end approve & release workflow for `POST /admin/projects/:campaignId/milestones/:milestoneId/approve`.
 * Enforces:
 * - State machine: Submitted -> Approved (approver) -> Released (releaseSigner)
 * - Validated invoice_xml (`valid`)
 * - Local + on-chain liquidity (`raised >= released + amount_cop` and escrow balance >= milestone token)
 * - Distinct signing authority (`APPROVER_ADDRESS` vs `RELEASE_SIGNER_ADDRESS`)
 * - Release retry idempotency without double release
 */
export async function executeMilestoneApproveReleaseWorkflow(
  db,
  {
    user,
    campaign,
    milestoneItem,
    body = {},
    config = getStellarConfig(),
    fetchImpl = fetch,
    env = process.env,
  },
) {
  assertNoSecretMaterial(body);

  const demoEnabled = env.RENOVA_DEMO === "true";
  check(
    campaign.escrow_status === "deployed",
    "El escrow debe estar activo para aprobar o liberar fondos.",
    409,
  );
  const hasIntentPayload = Boolean(
    body?.intent_id || body?.action || body?.phase || body?.status || body?.tx_hash,
  );

  // Backward-compatible local demo shortcut when campaign has no on-chain escrow
  if (demoEnabled && !campaign.trustless_contract_id && !hasIntentPayload) {
    check(
      milestoneItem.status === "Submitted",
      "Se necesita una entrega en revisión.",
      409,
    );
    await verifyMilestoneLiquidity(db, {
      campaign,
      milestoneItem,
      config,
      fetchImpl,
    });
    const [doc] = await rows(
      "SELECT validation_status FROM invoice_xml WHERE milestone_id=$1 ORDER BY uploaded_at DESC LIMIT 1",
      [milestoneItem.id],
      db,
    );
    check(
      doc?.validation_status === "valid",
      "Valida primero la cotización o factura.",
      409,
    );
    await db.query("UPDATE milestones SET status='Approved', reason_code=NULL WHERE id=$1", [
      milestoneItem.id,
    ]);
    await audit(db, user, "milestone", milestoneItem.id, "Approved", {
      simulated: true,
      reason: null,
    });
    await db.query("UPDATE milestones SET status='Released', reason_code=NULL WHERE id=$1", [
      milestoneItem.id,
    ]);
    await audit(db, user, "milestone", milestoneItem.id, "Released", {
      simulated: true,
      reason: null,
    });
    return { status: "Released", simulated: true };
  }

  // Phase 2: Reconcile confirmed or cancelled approve/release intent
  if (body?.intent_id) {
    const existingIntent = await one(
      "SELECT * FROM stellar_intents WHERE id=$1 AND actor_id=$2",
      [body.intent_id, user.id],
      db,
    );
    check(
      ["milestone_approve", "milestone_release"].includes(
        existingIntent.operation_type,
      ) &&
        existingIntent.entity_type === "milestone" &&
        existingIntent.entity_id === milestoneItem.id,
      "La intención de firma no corresponde a la aprobación o liberación de este hito.",
      400,
    );

    const isRelease = existingIntent.operation_type === "milestone_release";
    checkMilestoneTransaction(existingIntent, body);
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
        status: milestoneItem.status,
        intent_status: "cancelled",
        operation_type: existingIntent.operation_type,
        idempotent: reconciled.idempotent,
      };
    }

    if (reconciled.status === "submitted") {
      return {
        intent_id: reconciled.intent_id,
        status: milestoneItem.status,
        intent_status: "submitted",
        operation_type: existingIntent.operation_type,
        tx_hash: reconciled.tx_hash,
        explorer_url: reconciled.explorer_url,
        idempotent: false,
      };
    }

    if (!isRelease) {
      if (
        reconciled.idempotent &&
        ["Approved", "Released"].includes(milestoneItem.status)
      ) {
        return {
          status: milestoneItem.status,
          next_phase: milestoneItem.status === "Approved" ? "release" : null,
          approve_tx_hash: milestoneItem.approve_tx_hash ?? reconciled.tx_hash,
          ledger: reconciled.ledger,
          explorer_url: reconciled.explorer_url,
          intent_id: reconciled.intent_id,
          idempotent: true,
        };
      }

      check(
        milestoneItem.status === "Submitted",
        "El hito debe estar en estado Submitted para confirmar la aprobación.",
        409,
      );

      await db.query(
        `UPDATE milestones
         SET status='Approved', reason_code=NULL, approve_tx_hash=$2
         WHERE id=$1`,
        [milestoneItem.id, reconciled.tx_hash],
      );
      await audit(db, user, "milestone", milestoneItem.id, "Approved", {
        simulated: false,
        intent_id: reconciled.intent_id,
        approve_tx_hash: reconciled.tx_hash,
        ledger: reconciled.ledger,
        signer_address: existingIntent.signer_address,
      });

      return {
        status: "Approved",
        next_phase: "release",
        approve_tx_hash: reconciled.tx_hash,
        ledger: reconciled.ledger,
        explorer_url: reconciled.explorer_url,
        intent_id: reconciled.intent_id,
        simulated: false,
        idempotent: false,
      };
    }

    // Release confirmation (with idempotent retry guard!)
    if (
      (reconciled.idempotent || milestoneItem.status === "Released") &&
      milestoneItem.release_tx_hash === reconciled.tx_hash
    ) {
      return {
        status: "Released",
        release_tx_hash: milestoneItem.release_tx_hash,
        ledger: reconciled.ledger,
        explorer_url: reconciled.explorer_url,
        intent_id: reconciled.intent_id,
        simulated: false,
        idempotent: true,
      };
    }

    check(
      milestoneItem.status === "Approved",
      "El hito debe estar en estado Approved para confirmar la liberación.",
      409,
    );

    const { raised, released } = await one(
      "SELECT raised,released FROM project_balances WHERE id=$1",
      [campaign.id],
      db,
    );
    check(
      Number(raised) >= Number(released) + Number(milestoneItem.amount_cop),
      "Saldo insuficiente para liberar este hito.",
      409,
    );

    await db.query(
      `UPDATE milestones
       SET status='Released', release_tx_hash=$2
       WHERE id=$1`,
      [milestoneItem.id, reconciled.tx_hash],
    );
    await audit(db, user, "milestone", milestoneItem.id, "Released", {
      simulated: false,
      intent_id: reconciled.intent_id,
      release_tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
      signer_address: existingIntent.signer_address,
      amount_cop: milestoneItem.amount_cop,
    });

    return {
      status: "Released",
      release_tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
      explorer_url: reconciled.explorer_url,
      intent_id: reconciled.intent_id,
      simulated: false,
      idempotent: false,
    };
  }

  // Phase 1: Prepare either approve (Submitted) or release (Approved) XDR
  check(
    Boolean(campaign.trustless_contract_id),
    "La campaña no tiene contrato de escrow desplegado.",
    409,
  );
  check(
    milestoneItem.status !== "Released",
    "El hito ya fue liberado.",
    409,
  );
  check(
    milestoneItem.status === "Submitted" || milestoneItem.status === "Approved",
    "El estado del hito no admite aprobación ni liberación.",
    409,
  );

  // Validate invoice XML before both approve and release
  const [doc] = await rows(
    "SELECT validation_status FROM invoice_xml WHERE milestone_id=$1 ORDER BY uploaded_at DESC LIMIT 1",
    [milestoneItem.id],
    db,
  );
  check(
    doc?.validation_status === "valid",
    "Valida primero la cotización o factura.",
    409,
  );

  // Strict local + on-chain liquidity check BEFORE preparing XDR
  const liquidity = await verifyMilestoneLiquidity(db, {
    campaign,
    milestoneItem,
    config,
    fetchImpl,
  });

  const milestoneIndex = Math.max(0, Number(milestoneItem.position) - 1);
  const isReleaseStep = milestoneItem.status === "Approved";
  const operationType = isReleaseStep
    ? "milestone_release"
    : "milestone_approve";
  const requiredSigner = isReleaseStep
    ? config.accounts.releaseSigner
    : config.accounts.approver;

  check(
    Boolean(requiredSigner) && StrKey.isValidEd25519PublicKey(requiredSigner),
    isReleaseStep
      ? "RELEASE_SIGNER_ADDRESS no está configurada."
      : "APPROVER_ADDRESS no está configurada.",
    503,
  );
  check(
    Boolean(user.stellar_address) && user.stellar_address === requiredSigner,
    isReleaseStep
      ? "Solo la wallet configurada en RELEASE_SIGNER_ADDRESS puede firmar la liberación."
      : "Solo la wallet configurada en APPROVER_ADDRESS puede firmar la aprobación.",
    403,
  );

  // Deduplicate active prepared intent so retries do not duplicate XDR intents
  const [pending] = await rows(
    `SELECT id, operation_type, signer_address, network, network_passphrase, unsigned_xdr, status, expires_at
     FROM stellar_intents
     WHERE operation_type=$1
       AND entity_type='milestone'
       AND entity_id=$2
       AND signer_address=$3 AND actor_id=$4
       AND status='prepared'
       AND expires_at > now()
     ORDER BY created_at DESC
     LIMIT 1`,
    [operationType, milestoneItem.id, requiredSigner, user.id],
    db,
  );
  if (pending) {
    return {
      intent_id: pending.id,
      status: pending.status,
      phase: isReleaseStep ? "release" : "approve",
      milestone_status: milestoneItem.status,
      operation_type: pending.operation_type,
      unsigned_xdr: pending.unsigned_xdr,
      network: pending.network,
      network_passphrase: pending.network_passphrase,
      signer_address: pending.signer_address,
      expires_at: pending.expires_at,
      liquidity: {
        raised_cop: liquidity.raised,
        released_cop: liquidity.released,
        available_cop: liquidity.local_available_cop,
        on_chain_balance_token: liquidity.on_chain?.balance_token ?? null,
      },
      idempotent: true,
    };
  }

  const prepared = isReleaseStep
    ? await prepareReleaseMilestoneFundsOnTrustlessWork({
        contractId: campaign.trustless_contract_id,
        releaseSignerAddress: requiredSigner,
        milestoneIndex,
        config,
        fetchImpl,
      })
    : await prepareApproveMilestoneOnTrustlessWork({
        contractId: campaign.trustless_contract_id,
        approverAddress: requiredSigner,
        milestoneIndex,
        config,
        fetchImpl,
      });

  const intent = await prepareSigningIntent(db, {
    user,
    operationType,
    entityType: "milestone",
    entityId: milestoneItem.id,
    signerAddress: requiredSigner,
    unsignedXdr: prepared.unsigned_xdr,
    ttlSeconds: config.challengeTtlSeconds,
    metadata: {
      campaign_id: campaign.id,
      milestone_id: milestoneItem.id,
      milestone_index: milestoneIndex,
      amount_cop: milestoneItem.amount_cop,
      trustless_contract_id: campaign.trustless_contract_id,
    },
  });

  return {
    intent_id: intent.id,
    status: intent.status,
    phase: isReleaseStep ? "release" : "approve",
    milestone_status: milestoneItem.status,
    operation_type: intent.operation_type,
    unsigned_xdr: intent.unsigned_xdr,
    network: intent.network,
    network_passphrase: intent.network_passphrase,
    signer_address: intent.signer_address,
    expires_at: intent.expires_at,
    liquidity: {
      raised_cop: liquidity.raised,
      released_cop: liquidity.released,
      available_cop: liquidity.local_available_cop,
      on_chain_balance_token: liquidity.on_chain?.balance_token ?? null,
    },
    idempotent: false,
  };
}

/**
 * End-to-end dispute escalation (`org`: Rejected -> Disputed) and arbitrator resolution
 * (`disputeResolver`: Disputed -> Approved | Rejected) for
 * `POST /projects/:campaignId/milestones/:milestoneId/dispute`.
 */
export async function executeMilestoneDisputeWorkflow(
  db,
  {
    user,
    campaign,
    milestoneItem,
    orgStellarAddress = null,
    body = {},
    config = getStellarConfig(),
    fetchImpl = fetch,
    env = process.env,
  },
) {
  assertNoSecretMaterial(body);

  // Determine whether this request is a dispute resolution (arbitrator) vs escalation (org)
  let existingIntent = null;
  if (body?.intent_id) {
    existingIntent = await one(
      "SELECT * FROM stellar_intents WHERE id=$1 AND actor_id=$2",
      [body.intent_id, user.id],
      db,
    );
    check(
      ["milestone_dispute", "milestone_dispute_resolve"].includes(
        existingIntent.operation_type,
      ) &&
        existingIntent.entity_type === "milestone" &&
        existingIntent.entity_id === milestoneItem.id,
      "La intención de firma no corresponde a la disputa de este hito.",
      400,
    );
  }

  const isResolveFlow =
    body?.action === "resolve" ||
    Boolean(body?.resolution) ||
    existingIntent?.operation_type === "milestone_dispute_resolve";

  // ===================== ARBITRATOR RESOLUTION (Disputed -> Approved | Rejected) =====================
  if (isResolveFlow) {
    check(
      user.role === "admin",
      "Solo el árbitro autorizado puede resolver una disputa.",
      403,
    );
    check(
      Boolean(config.accounts.disputeResolver) &&
        StrKey.isValidEd25519PublicKey(config.accounts.disputeResolver),
      "DISPUTE_RESOLVER_ADDRESS no está configurada.",
      503,
    );
    check(
      Boolean(user.stellar_address) &&
        user.stellar_address === config.accounts.disputeResolver,
      "Solo la wallet del árbitro (DISPUTE_RESOLVER_ADDRESS) puede resolver una disputa de hito.",
      403,
    );

    if (existingIntent) {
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
          status: milestoneItem.status,
          resolve_intent_status: "cancelled",
          idempotent: reconciled.idempotent,
        };
      }
      if (reconciled.status === "submitted") {
        return {
          intent_id: reconciled.intent_id,
          status: milestoneItem.status,
          resolve_intent_status: "submitted",
          tx_hash: reconciled.tx_hash,
          explorer_url: reconciled.explorer_url,
          idempotent: false,
        };
      }

      const resolution = existingIntent.metadata_json?.resolution;
      const reasonCode =
        resolution === "Rejected"
          ? existingIntent.metadata_json?.reason_code ?? milestoneItem.reason_code
          : null;

      if (
        reconciled.idempotent &&
        milestoneItem.dispute_resolve_tx_hash === reconciled.tx_hash
      ) {
        return {
          status: milestoneItem.status,
          dispute_resolution: milestoneItem.dispute_resolution,
          reason_code: milestoneItem.reason_code,
          dispute_resolve_tx_hash: milestoneItem.dispute_resolve_tx_hash,
          ledger: reconciled.ledger,
          explorer_url: reconciled.explorer_url,
          intent_id: reconciled.intent_id,
          idempotent: true,
        };
      }

      check(
        milestoneItem.status === "Disputed",
        "Solo se puede resolver un hito en estado Disputed.",
        409,
      );

      await db.query(
        `UPDATE milestones
         SET status=$1, reason_code=$2, dispute_resolution=$1, dispute_resolve_tx_hash=$3
         WHERE id=$4`,
        [resolution, reasonCode, reconciled.tx_hash, milestoneItem.id],
      );
      await audit(db, user, "milestone", milestoneItem.id, "dispute_resolved", {
        simulated: false,
        resolution,
        reason_code: reasonCode,
        intent_id: reconciled.intent_id,
        dispute_resolve_tx_hash: reconciled.tx_hash,
        ledger: reconciled.ledger,
        dispute_resolver: config.accounts.disputeResolver,
      });

      return {
        status: resolution,
        dispute_resolution: resolution,
        reason_code: reasonCode,
        dispute_resolve_tx_hash: reconciled.tx_hash,
        ledger: reconciled.ledger,
        explorer_url: reconciled.explorer_url,
        intent_id: reconciled.intent_id,
        simulated: false,
        idempotent: false,
      };
    }

    // Prepare arbitrator resolution
    check(
      milestoneItem.status === "Disputed",
      "Solo se puede resolver un hito en estado Disputed.",
      409,
    );
    const resolution = z.enum(["Approved", "Rejected"]).parse(body.resolution);
    const reasonCode =
      resolution === "Rejected"
        ? reasonCodeSchema.parse(
            body.reason_code ?? milestoneItem.reason_code ?? "DISPUTE_REJECTED",
          )
        : null;

    check(
      Boolean(campaign.trustless_contract_id),
      "La campaña no tiene contrato de escrow desplegado para resolución on-chain.",
      409,
    );

    const token = copToTokenAmount(
      milestoneItem.amount_cop,
      config.asset,
      "HALF_UP",
    );
    let distributions = body.distributions;
    if (!Array.isArray(distributions) || distributions.length === 0) {
      const recipient =
        resolution === "Approved"
          ? orgStellarAddress
          : config.accounts.foundation;
      check(
        Boolean(recipient) && StrKey.isValidEd25519PublicKey(recipient),
        resolution === "Approved"
          ? "La organización necesita wallet vinculada para recibir la resolución Approved."
          : "FOUNDATION_ADDRESS debe estar configurada para la resolución Rejected.",
        409,
      );
      distributions = [{ address: recipient, amount: token.token_amount }];
    }

    const milestoneIndex = Math.max(0, Number(milestoneItem.position) - 1);
    const prepared = await prepareResolveMilestoneDisputeOnTrustlessWork({
      contractId: campaign.trustless_contract_id,
      disputeResolverAddress: config.accounts.disputeResolver,
      milestoneIndex,
      distributions,
      config,
      fetchImpl,
    });

    const intent = await prepareSigningIntent(db, {
      user,
      operationType: "milestone_dispute_resolve",
      entityType: "milestone",
      entityId: milestoneItem.id,
      signerAddress: config.accounts.disputeResolver,
      unsignedXdr: prepared.unsigned_xdr,
      ttlSeconds: config.challengeTtlSeconds,
      metadata: {
        campaign_id: campaign.id,
        milestone_id: milestoneItem.id,
        milestone_index: milestoneIndex,
        resolution,
        reason_code: reasonCode,
        distributions: prepared.distributions,
        trustless_contract_id: campaign.trustless_contract_id,
      },
    });

    return {
      intent_id: intent.id,
      status: intent.status,
      milestone_status: milestoneItem.status,
      resolution,
      reason_code: reasonCode,
      operation_type: intent.operation_type,
      unsigned_xdr: intent.unsigned_xdr,
      network: intent.network,
      network_passphrase: intent.network_passphrase,
      signer_address: intent.signer_address,
      distributions: prepared.distributions,
      expires_at: intent.expires_at,
      idempotent: false,
    };
  }

  // ===================== ORG ESCALATION (Rejected -> Disputed) =====================
  check(
    user.role === "org",
    "Solo la organización propietaria puede escalar una disputa desde un rechazo.",
    403,
  );

  const demoEnabled = env.RENOVA_DEMO === "true";
  const hasIntentPayload = Boolean(
    body?.intent_id || body?.action || body?.status || body?.tx_hash,
  );

  if (demoEnabled && !campaign.trustless_contract_id && !hasIntentPayload) {
    check(
      milestoneItem.status === "Rejected",
      "Solo se puede disputar un rechazo.",
      409,
    );
    await db.query("UPDATE milestones SET status='Disputed' WHERE id=$1", [
      milestoneItem.id,
    ]);
    await audit(db, user, "milestone", milestoneItem.id, "Disputed", {
      simulated: true,
      reason: milestoneItem.reason_code,
    });
    return { status: "Disputed", simulated: true };
  }

  if (existingIntent) {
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
        status: milestoneItem.status,
        dispute_intent_status: "cancelled",
        idempotent: reconciled.idempotent,
      };
    }
    if (reconciled.status === "submitted") {
      return {
        intent_id: reconciled.intent_id,
        status: milestoneItem.status,
        dispute_intent_status: "submitted",
        tx_hash: reconciled.tx_hash,
        explorer_url: reconciled.explorer_url,
        idempotent: false,
      };
    }

    if (
      reconciled.idempotent &&
      milestoneItem.status === "Disputed" &&
      milestoneItem.dispute_tx_hash === reconciled.tx_hash
    ) {
      return {
        status: "Disputed",
        dispute_tx_hash: milestoneItem.dispute_tx_hash,
        ledger: reconciled.ledger,
        explorer_url: reconciled.explorer_url,
        intent_id: reconciled.intent_id,
        idempotent: true,
      };
    }

    check(
      milestoneItem.status === "Rejected",
      "Solo se puede disputar un rechazo.",
      409,
    );

    await db.query(
      `UPDATE milestones
       SET status='Disputed', dispute_tx_hash=$2
       WHERE id=$1`,
      [milestoneItem.id, reconciled.tx_hash],
    );
    await audit(db, user, "milestone", milestoneItem.id, "Disputed", {
      simulated: false,
      reason: milestoneItem.reason_code,
      intent_id: reconciled.intent_id,
      dispute_tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
    });

    return {
      status: "Disputed",
      dispute_tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
      explorer_url: reconciled.explorer_url,
      intent_id: reconciled.intent_id,
      simulated: false,
      idempotent: false,
    };
  }

  check(
    milestoneItem.status === "Rejected",
    "Solo se puede disputar un rechazo.",
    409,
  );
  check(
    Boolean(campaign.trustless_contract_id),
    "La campaña no tiene contrato de escrow desplegado.",
    409,
  );
  check(
    Boolean(user.stellar_address) &&
      StrKey.isValidEd25519PublicKey(user.stellar_address),
    "Vincula primero la wallet Stellar Testnet de la organización para abrir la disputa.",
    409,
  );

  const milestoneIndex = Math.max(0, Number(milestoneItem.position) - 1);
  const prepared = await prepareDisputeMilestoneOnTrustlessWork({
    contractId: campaign.trustless_contract_id,
    signerAddress: user.stellar_address,
    milestoneIndex,
    config,
    fetchImpl,
  });

  const intent = await prepareSigningIntent(db, {
    user,
    operationType: "milestone_dispute",
    entityType: "milestone",
    entityId: milestoneItem.id,
    signerAddress: user.stellar_address,
    unsignedXdr: prepared.unsigned_xdr,
    ttlSeconds: config.challengeTtlSeconds,
    metadata: {
      campaign_id: campaign.id,
      milestone_id: milestoneItem.id,
      milestone_index: milestoneIndex,
      reason_code: milestoneItem.reason_code,
      trustless_contract_id: campaign.trustless_contract_id,
    },
  });

  return {
    intent_id: intent.id,
    status: intent.status,
    milestone_status: milestoneItem.status,
    operation_type: intent.operation_type,
    unsigned_xdr: intent.unsigned_xdr,
    network: intent.network,
    network_passphrase: intent.network_passphrase,
    signer_address: intent.signer_address,
    expires_at: intent.expires_at,
    idempotent: false,
  };
}
