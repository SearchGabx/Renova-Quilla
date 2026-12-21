import { Address, StrKey, xdr } from "@stellar/stellar-sdk";
import { z } from "zod";
import { audit, check, one, rows } from "../db.js";
import {
  assertNoSecretMaterial,
  copToStroops,
  decimalToStroops,
  stroopsToDecimal,
} from "./asset.js";
import { queryBadgeOnTestnet } from "./badge.js";
import { getStellarConfig } from "./config.js";
import {
  explorerTxUrl,
  normalizeTxHash,
  prepareSigningIntent,
  reconcileSigningIntent,
  validateUnsignedXdr,
  verifyTransactionOnTestnet,
} from "./reconcile.js";
import {
  buildMultiReleaseEscrowPayload,
  deployMultiReleaseEscrow,
  fetchEscrowFromTrustlessWork,
  prepareEscrowDisputeOnTrustlessWork,
  prepareEscrowRefundResolveOnTrustlessWork,
  submitEscrowDeployment,
} from "./trustless-work.js";

const amountSchema = z.number().int().positive().max(2_000_000_000);
const titleSchema = z.string().trim().min(3).max(100);

const projectPlanSchema = z.object({
  title: titleSchema,
  category: titleSchema,
  public_summary: z.string().trim().min(10).max(500),
  description: z.string().trim().max(2000).optional(),
  problem_summary: z.string().trim().max(300).optional(),
  beneficiary_profile: z.string().trim().max(200).optional(),
  beneficiary_count: z.number().int().positive().max(2_000_000_000).optional(),
  location_label: z.string().trim().max(120).optional(),
  goal_cop: amountSchema,
  milestones: z
    .array(z.object({ title: titleSchema, amount_cop: amountSchema }))
    .min(1)
    .max(20),
  idempotency_key: z.string().trim().min(4).max(120).optional(),
  action: z.enum(["prepare", "confirm", "cancel"]).optional(),
});

/**
 * Builds an exact campaign-level refund plan in stroops for locked escrow funds.
 * - DirectToOrg funded receipts refund to the donor's Stellar address.
 * - ViaFoundation funded receipts refund to FOUNDATION_ADDRESS (bridge account).
 * - Unforwarded ReceivedByFoundation receipts stay separated as pending_foundation_cop.
 */
export function buildCampaignRefundPlan({
  lockedStroops,
  fundedReceipts = [],
  pendingFoundationReceipts = [],
  config = getStellarConfig(),
  explicitDistributions = null,
}) {
  check(
    typeof lockedStroops === "bigint" && lockedStroops >= 0n,
    "Saldo bloqueado inválido.",
    400,
  );

  const pendingFoundationCop = pendingFoundationReceipts.reduce(
    (sum, r) => sum + Number(r.amount_cop || 0),
    0,
  );
  const pendingFoundationReceiptIds = pendingFoundationReceipts.map((r) => r.id);

  if (lockedStroops === 0n) {
    return {
      locked_stroops: "0",
      locked_token: "0.0000000",
      distributions: [],
      pending_foundation_cop: pendingFoundationCop,
      pending_foundation_receipt_ids: pendingFoundationReceiptIds,
    };
  }

  if (Array.isArray(explicitDistributions) && explicitDistributions.length > 0) {
    let total = 0n;
    const distributions = explicitDistributions.map((entry, idx) => {
      check(
        typeof entry?.address === "string" &&
          StrKey.isValidEd25519PublicKey(entry.address),
        `Dirección de reembolso inválida en posición ${idx + 1}.`,
        400,
      );
      const stroops = decimalToStroops(entry.amount);
      total += stroops;
      return {
        address: entry.address,
        stroops: stroops.toString(),
        amount: stroopsToDecimal(stroops),
      };
    });
    check(
      total === lockedStroops,
      `La suma de reembolsos (${stroopsToDecimal(total)}) debe igualar el saldo bloqueado (${stroopsToDecimal(lockedStroops)}).`,
      400,
    );
    return {
      locked_stroops: lockedStroops.toString(),
      locked_token: stroopsToDecimal(lockedStroops),
      distributions,
      pending_foundation_cop: pendingFoundationCop,
      pending_foundation_receipt_ids: pendingFoundationReceiptIds,
    };
  }

  check(
    fundedReceipts.length > 0,
    "Hay saldo bloqueado en escrow pero no existen recibos fondeados; especifica refund_distributions explícitas.",
    409,
  );

  // Aggregate funded COP by destination refund address
  const copByAddress = new Map();
  let totalFundedCop = 0n;
  for (const r of fundedReceipts) {
    const recipient =
      r.donation_channel === "ViaFoundation"
        ? config.accounts.foundation
        : r.donor_stellar_address;
    check(
      typeof recipient === "string" && StrKey.isValidEd25519PublicKey(recipient),
      r.donation_channel === "ViaFoundation"
        ? "FOUNDATION_ADDRESS no está configurada para recibir el reembolso puente."
        : `El donante del recibo ${r.id} no tiene wallet vinculada; especifica refund_distributions explícitas.`,
      409,
    );
    const amountCop = BigInt(r.amount_cop);
    totalFundedCop += amountCop;
    copByAddress.set(recipient, (copByAddress.get(recipient) ?? 0n) + amountCop);
  }

  // Exact proportional BigInt allocation with deterministic remainder distribution
  const entries = [...copByAddress.entries()].map(([address, copWeight]) => ({
    address,
    copWeight,
    stroops: (lockedStroops * copWeight) / totalFundedCop,
  }));

  let allocated = entries.reduce((sum, e) => sum + e.stroops, 0n);
  let remainder = lockedStroops - allocated;
  if (remainder > 0n) {
    // Assign rounding dust to the largest contributor(s) deterministically
    entries.sort((a, b) =>
      b.copWeight > a.copWeight ? 1 : b.copWeight < a.copWeight ? -1 : 0,
    );
    for (let i = 0; i < entries.length && remainder > 0n; i += 1) {
      entries[i].stroops += 1n;
      remainder -= 1n;
    }
  }

  const distributions = entries
    .filter((e) => e.stroops > 0n)
    .map((e) => ({
      address: e.address,
      stroops: e.stroops.toString(),
      amount: stroopsToDecimal(e.stroops),
    }));

  return {
    locked_stroops: lockedStroops.toString(),
    locked_token: stroopsToDecimal(lockedStroops),
    distributions,
    pending_foundation_cop: pendingFoundationCop,
    pending_foundation_receipt_ids: pendingFoundationReceiptIds,
  };
}

function deployedContractFromResult(resultMetaXdr) {
  if (!resultMetaXdr) return null;
  const meta = xdr.TransactionMeta.fromXdr(resultMetaXdr, "base64");
  if (meta.type !== "v3" && meta.type !== "v4") return null;
  const result = meta.value.sorobanMeta?.returnValue;
  if (result?.type !== "scvAddress") return null;
  const address = Address.fromScVal(result).toString();
  return StrKey.isValidContract(address) ? address : null;
}

function pendingDeployment(campaign, intent) {
  return {
    id: campaign.id,
    campaign_id: campaign.id,
    intent_id: intent.intent_id,
    status: "submitted",
    operation_type: "escrow_deploy",
    escrow_status: campaign.escrow_status,
    tx_hash: intent.tx_hash,
    explorer_url: intent.explorer_url,
    idempotent: intent.idempotent,
  };
}

/**
 * Prepares and confirms a Trustless Work escrow for a new or existing campaign.
 * Supports:
 * - Pure local demo mode when RENOVA_DEMO=true and neither badge contract nor Trustless Work is configured
 * - Phase 1: Revalidate active badge on Soroban RPC, validate sum/roles/engagementId,
 *   deduplicate pending deploy intents on late responses, deploy unsigned XDR in Trustless Work
 * - Phase 2: Reconcile confirmed deploy tx_hash or cancelled signature
 */
export async function executeCreateProjectEscrow(
  db,
  {
    user,
    campaignId = null,
    body = {},
    config = getStellarConfig(),
    fetchImpl = fetch,
    env = process.env,
  },
) {
  assertNoSecretMaterial(body);

  // Phase 2: Reconcile existing escrow_deploy signing intent (confirm or cancel)
  if (body?.intent_id) {
    const existingIntent = await one(
      "SELECT * FROM stellar_intents WHERE id=$1 AND actor_id=$2",
      [body.intent_id, user.id],
      db,
    );
    check(
      existingIntent.operation_type === "escrow_deploy" &&
        existingIntent.entity_type === "campaign" &&
        Boolean(existingIntent.entity_id) &&
        (!campaignId || existingIntent.entity_id === campaignId),
      "La intención de firma no corresponde al despliegue de un proyecto.",
      400,
    );

    const campaign = await one(
      "SELECT * FROM campaigns WHERE id=$1 AND org_id=$2 FOR UPDATE",
      [existingIntent.entity_id, user.org_id],
      db,
    );

    const status = body.status ?? "confirmed";
    let txHash = body.tx_hash;
    let submittedContractId;
    if (status !== "cancelled") {
      check(
        campaign.status === "Active" || campaign.trustless_contract_id,
        "La campaña ya no admite el despliegue de un escrow.",
      );
      const prepared = validateUnsignedXdr(
        existingIntent.unsigned_xdr,
        existingIntent.network_passphrase,
      );
      check(
        !campaign.deploy_tx_hash || campaign.deploy_tx_hash === prepared.txHash,
        "La campaña ya tiene un escrow confirmado con otra transacción.",
      );
      if (body.signed_xdr) {
        const signed = validateUnsignedXdr(body.signed_xdr, existingIntent.network_passphrase);
        check(
          signed.txHash === prepared.txHash,
          "La transacción firmada no coincide con el despliegue preparado.",
        );
        check(
          ["prepared", "submitted", "confirmed"].includes(existingIntent.status),
          "La intención ya no admite un despliegue.",
        );
        txHash = signed.txHash;
        if (existingIntent.status === "prepared") {
          check(
            new Date(existingIntent.expires_at).getTime() > Date.now(),
            "La intención de firma ha caducado.",
          );
          try {
            const submission = await submitEscrowDeployment(signed.xdr, config, { fetchImpl });
            submittedContractId = submission.contractId ?? submission.contract_id;
          } catch (error) {
            // Trustless Work may have submitted the transaction before losing the response.
            const verification = await verifyTransactionOnTestnet(txHash, config, { fetchImpl });
            if (verification.status !== "confirmed") throw error;
          }
        }
      }
      check(
        normalizeTxHash(txHash) === prepared.txHash,
        "La transacción no corresponde al despliegue preparado.",
      );
    }

    const reconciled = await reconcileSigningIntent(db, {
      user,
      intentId: body.intent_id,
      status,
      txHash,
      reason: body.reason ?? null,
      config,
      fetchImpl,
    });

    if (reconciled.status === "cancelled") {
      const cancelCampaign = !campaignId && campaign.escrow_status === "pending";
      if (cancelCampaign) {
        await db.query(
          `UPDATE campaigns
           SET status='Cancelled', escrow_status='cancelled', refund_policy='deploy_cancelled', cancelled_at=now()
           WHERE id=$1`,
          [campaign.id],
        );
        await audit(db, user, "campaign", campaign.id, "escrow_deploy_cancelled", {
          intent_id: reconciled.intent_id,
          reason: body.reason ?? null,
        });
      }
      return {
        id: campaign.id,
        campaign_id: campaign.id,
        intent_id: reconciled.intent_id,
        status: "cancelled",
        escrow_status: cancelCampaign ? "cancelled" : campaign.escrow_status,
        idempotent: reconciled.idempotent,
      };
    }

    if (typeof submittedContractId === "string" && StrKey.isValidContract(submittedContractId)) {
      await db.query(
        `UPDATE stellar_intents
         SET metadata_json = metadata_json || jsonb_build_object('submitted_contract_id', $2::text)
         WHERE id=$1`,
        [existingIntent.id, submittedContractId],
      );
    }
    if (reconciled.status === "submitted") {
      return pendingDeployment(campaign, reconciled);
    }

    // Confirmed idempotent retry
    if (campaign.trustless_contract_id) {
      return {
        id: campaign.id,
        campaign_id: campaign.id,
        engagement_id: campaign.engagement_id ?? campaign.id,
        trustless_contract_id: campaign.trustless_contract_id,
        escrow_status: campaign.escrow_status,
        deploy_tx_hash: campaign.deploy_tx_hash ?? reconciled.tx_hash,
        ledger: reconciled.ledger,
        explorer_url: reconciled.explorer_url,
        intent_id: reconciled.intent_id,
        status: "confirmed",
        idempotent: true,
      };
    }

    let contractId = deployedContractFromResult(reconciled.result_meta_xdr) ??
      submittedContractId ?? existingIntent.metadata_json?.submitted_contract_id ??
      existingIntent.metadata_json?.predicted_contract_id ?? body.contract_id ?? null;
    if (!contractId && reconciled.idempotent) {
      const verification = await verifyTransactionOnTestnet(txHash, config, { fetchImpl });
      contractId = deployedContractFromResult(verification.result_meta_xdr);
    }
    if (!contractId) return pendingDeployment(campaign, reconciled);
    check(
      typeof contractId === "string" && StrKey.isValidContract(contractId),
      "Trustless Work devolvió un ID de contrato inválido.",
      409,
    );

    // Reconcile live state from Trustless Work when API key is configured
    let onChainEscrow = null;
    if (config.trustlessWorkApiKeyConfigured) {
      try {
        onChainEscrow = await fetchEscrowFromTrustlessWork(contractId, config, { fetchImpl });
      } catch (error) {
        if (error.status === 404 || error.status === 503) {
          return pendingDeployment(campaign, reconciled);
        }
        throw error;
      }
      check(
        onChainEscrow.engagement_id === (campaign.engagement_id ?? campaign.id),
        "El engagementId del escrow en Trustless Work no coincide con esta campaña.",
        409,
      );
    }

    await db.query(
      `UPDATE campaigns
       SET trustless_contract_id=$1, escrow_status='deployed', deploy_tx_hash=$2
       WHERE id=$3`,
      [contractId, reconciled.tx_hash, campaign.id],
    );
    await audit(db, user, "campaign", campaign.id, "escrow_deployed", {
      simulated: false,
      intent_id: reconciled.intent_id,
      trustless_contract_id: contractId,
      engagement_id: campaign.engagement_id ?? campaign.id,
      deploy_tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
    });

    return {
      id: campaign.id,
      campaign_id: campaign.id,
      engagement_id: campaign.engagement_id ?? campaign.id,
      trustless_contract_id: contractId,
      escrow_status: "deployed",
      deploy_tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
      explorer_url: reconciled.explorer_url,
      intent_id: reconciled.intent_id,
      status: "confirmed",
      on_chain: onChainEscrow,
      idempotent: false,
    };
  }

  // Phase 1: Validate project plan
  let data = campaignId ? null : projectPlanSchema.parse(body);
  if (data) {
    check(
      data.milestones.reduce((sum, item) => sum + item.amount_cop, 0) === data.goal_cop,
      "Los hitos deben sumar la meta.",
      400,
    );
  }

  const org = await one(
    `SELECT o.id, o.credential_status, u.stellar_address AS org_stellar_address
     FROM organizations o
     JOIN users u ON u.id = o.user_id
     WHERE o.id = $1 FOR UPDATE OF o`,
    [user.org_id],
    db,
  );
  let campaign;
  if (campaignId) {
    campaign = await one(
      "SELECT * FROM campaigns WHERE id=$1 AND org_id=$2 FOR UPDATE",
      [campaignId, user.org_id],
      db,
    );
    check(campaign.status === "Active", "La campaña no está activa.");
    if (campaign.trustless_contract_id) {
      return {
        id: campaign.id,
        campaign_id: campaign.id,
        status: "confirmed",
        escrow_status: campaign.escrow_status,
        trustless_contract_id: campaign.trustless_contract_id,
        deploy_tx_hash: campaign.deploy_tx_hash,
        idempotent: true,
      };
    }
    const milestones = await rows(
      "SELECT title,amount_cop,status FROM milestones WHERE campaign_id=$1 ORDER BY position",
      [campaign.id],
      db,
    );
    check(
      !milestones.some((m) => ["Approved", "Released", "Disputed"].includes(m.status)),
      "Los hitos ya aprobados, liberados o disputados requieren conciliación antes de activar el escrow.",
    );
    data = projectPlanSchema.parse({
      ...campaign,
      description: campaign.description ?? undefined,
      milestones,
    });
  }

  check(
    org.credential_status === "Active",
    "Necesitas una credencial activa.",
    403,
  );

  const demoEnabled = env.RENOVA_DEMO === "true";
  const stellarIntegrationConfigured = Boolean(
    config.badgeContractId || config.trustlessWorkApiKeyConfigured,
  );
  const explicitPrepare =
    data.action === "prepare" || Boolean(data.idempotency_key);

  // Backward-compatible local demo shortcut when no Stellar/Trustless Work integration is active
  if (!campaignId && demoEnabled && !stellarIntegrationConfigured && !explicitPrepare) {
    const campaign = await one(
      `INSERT INTO campaigns(org_id,title,category,public_summary,description,goal_cop,escrow_status,
         problem_summary,beneficiary_profile,beneficiary_count,location_label)
       VALUES ($1,$2,$3,$4,$5,$6,'deployed',$7,$8,$9,$10) RETURNING id`,
      [
        user.org_id,
        data.title,
        data.category,
        data.public_summary,
        data.description ?? null,
        data.goal_cop,
        data.problem_summary || null,
        data.beneficiary_profile || null,
        data.beneficiary_count ?? null,
        data.location_label || null,
      ],
      db,
    );
    await db.query("UPDATE campaigns SET engagement_id=$1 WHERE id=$1", [
      campaign.id,
    ]);
    for (const [i, item] of data.milestones.entries()) {
      await db.query(
        "INSERT INTO milestones(campaign_id,position,title,amount_cop) VALUES ($1,$2,$3,$4)",
        [campaign.id, i + 1, item.title, item.amount_cop],
      );
    }
    await audit(db, user, "campaign", campaign.id, "created", {
      simulated: true,
      engagement_id: campaign.id,
    });
    return {
      id: campaign.id,
      engagement_id: campaign.id,
      escrow_status: "deployed",
      simulated: true,
    };
  }

  // Real Testnet flow:
  // 1. Revalidate active RENOVA credential via Soroban RPC BEFORE deploying escrow (fail-closed!)
  check(
    Boolean(org.org_stellar_address) &&
      StrKey.isValidEd25519PublicKey(org.org_stellar_address),
    "Vincula primero la wallet Stellar Testnet de la organización para activar el escrow.",
    409,
  );
  const badgeCheck = await queryBadgeOnTestnet(org.org_stellar_address, config, {
    fetchImpl,
  });
  check(
    badgeCheck.has_active_badge === true,
    "La credencial RENOVA no está activa en Stellar Testnet. Creación bloqueada.",
    403,
  );

  // 2. Deduplicate late responses / retries for pending deploy intents
  const idempotencyKey = campaignId ?? data.idempotency_key ??
    `${user.org_id}:${data.title.toLowerCase()}:${data.goal_cop}:${data.milestones.length}`;
  const [existingPending] = await rows(
    `SELECT si.id AS intent_id, si.entity_id AS campaign_id, si.unsigned_xdr,
            si.network, si.network_passphrase, si.signer_address, si.expires_at,
            si.metadata_json, si.status, si.tx_hash, c.engagement_id,
            c.escrow_status, c.trustless_contract_id
     FROM stellar_intents si
     JOIN campaigns c ON c.id = si.entity_id
     WHERE si.operation_type = 'escrow_deploy'
       AND si.actor_id = $1
       AND si.entity_type = 'campaign'
       AND si.status IN ('prepared', 'submitted', 'confirmed')
       AND (
         si.expires_at > now() OR
         (si.status = 'confirmed' AND ($3::uuid IS NOT NULL OR $4::boolean))
       )
       AND c.status = 'Active'
       AND CASE WHEN $3::uuid IS NULL THEN si.metadata_json->>'idempotency_key' = $2
                ELSE si.entity_id = $3 END
     ORDER BY si.created_at DESC
     LIMIT 1`,
    [user.id, idempotencyKey, campaignId, Boolean(data.idempotency_key)],
    db,
  );

  if (existingPending) {
    return {
      id: existingPending.campaign_id,
      campaign_id: existingPending.campaign_id,
      engagement_id:
        existingPending.engagement_id ?? existingPending.campaign_id,
      escrow_status: existingPending.escrow_status,
      intent_id: existingPending.intent_id,
      status: existingPending.status === "confirmed" && !existingPending.trustless_contract_id
        ? "submitted"
        : existingPending.status,
      operation_type: "escrow_deploy",
      unsigned_xdr: existingPending.status === "prepared" ? existingPending.unsigned_xdr : undefined,
      tx_hash: existingPending.tx_hash,
      trustless_contract_id: existingPending.trustless_contract_id,
      network: existingPending.network,
      network_passphrase: existingPending.network_passphrase,
      signer_address: existingPending.signer_address,
      predicted_contract_id:
        existingPending.metadata_json?.predicted_contract_id ?? null,
      roles: existingPending.metadata_json?.roles ?? null,
      expires_at: existingPending.expires_at,
      badge_verified_ledger: badgeCheck.latest_ledger,
      idempotent: true,
    };
  }

  // 3. Create pending campaign & milestones with unique engagement_id = campaign.id
  if (!campaign) {
    campaign = await one(
      `INSERT INTO campaigns(org_id,title,category,public_summary,description,goal_cop,escrow_status,
         problem_summary,beneficiary_profile,beneficiary_count,location_label)
       VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9,$10) RETURNING id,escrow_status`,
      [
        user.org_id,
        data.title,
        data.category,
        data.public_summary,
        data.description ?? null,
        data.goal_cop,
        data.problem_summary || null,
        data.beneficiary_profile || null,
        data.beneficiary_count ?? null,
        data.location_label || null,
      ],
      db,
    );
    for (const [i, item] of data.milestones.entries()) {
      await db.query(
        "INSERT INTO milestones(campaign_id,position,title,amount_cop) VALUES ($1,$2,$3,$4)",
        [campaign.id, i + 1, item.title, item.amount_cop],
      );
    }
  }
  if (!campaign.engagement_id) {
    await db.query("UPDATE campaigns SET engagement_id=$1 WHERE id=$1", [campaign.id]);
  }

  // 4. Build & deploy multi-release escrow unsigned XDR via Trustless Work
  const { payload, summary } = buildMultiReleaseEscrowPayload({
    campaignId: campaign.id,
    engagementId: campaign.engagement_id ?? campaign.id,
    title: data.title,
    description: data.description || data.public_summary,
    orgAddress: org.org_stellar_address,
    goalCop: data.goal_cop,
    milestones: data.milestones,
    config,
  });

  const deployed = await deployMultiReleaseEscrow(payload, config, {
    fetchImpl,
  });

  const intent = await prepareSigningIntent(db, {
    user,
    operationType: "escrow_deploy",
    entityType: "campaign",
    entityId: campaign.id,
    signerAddress: org.org_stellar_address,
    unsignedXdr: deployed.unsigned_xdr,
    ttlSeconds: config.challengeTtlSeconds,
    metadata: {
      idempotency_key: idempotencyKey,
      engagement_id: summary.engagement_id,
      predicted_contract_id: deployed.contract_id,
      roles: summary.roles,
      total_stroops: summary.total_stroops,
      total_token_amount: summary.total_token_amount,
      asset_code: summary.asset_code,
      badge_contract_id: badgeCheck.contract_id,
      badge_verified_ledger: badgeCheck.latest_ledger,
    },
  });

  return {
    id: campaign.id,
    campaign_id: campaign.id,
    engagement_id: summary.engagement_id,
    escrow_status: campaign.escrow_status,
    intent_id: intent.id,
    status: intent.status,
    operation_type: intent.operation_type,
    unsigned_xdr: intent.unsigned_xdr,
    network: intent.network,
    network_passphrase: intent.network_passphrase,
    signer_address: intent.signer_address,
    predicted_contract_id: deployed.contract_id,
    roles: summary.roles,
    milestones: summary.milestones,
    expires_at: intent.expires_at,
    badge_verified_ledger: badgeCheck.latest_ledger,
    idempotent: false,
  };
}

/**
 * Reads campaign escrow state and liquidity for `GET /projects/:campaignId/escrow`.
 * Combines local balance projection, pending foundation bridge funds, and live Trustless Work query.
 */
export async function readProjectEscrowState(
  db,
  { campaignId, config = getStellarConfig(), fetchImpl = fetch, env = process.env },
) {
  const campaign = await one(
    `SELECT pb.*, c.engagement_id, c.escrow_status, c.deploy_tx_hash,
            c.cancel_tx_hash, c.refund_policy, c.cancelled_at
     FROM project_balances pb
     JOIN campaigns c ON c.id = pb.id
     WHERE pb.id = $1`,
    [campaignId],
    db,
  );

  const milestones = await rows(
    `SELECT id,position,title,amount_cop,status,release_tx_hash,
      (SELECT sha256_hash FROM evidence_files WHERE milestone_id=m.id ORDER BY uploaded_at DESC LIMIT 1) AS evidence_hash
     FROM milestones m WHERE campaign_id=$1 ORDER BY position`,
    [campaign.id],
    db,
  );

  const [pendingBridge] = await rows(
    `SELECT COALESCE(sum(amount_cop),0)::integer AS pending_foundation_cop,
            count(*)::integer AS pending_foundation_count
     FROM donation_receipts
     WHERE campaign_id=$1 AND receipt_status='ReceivedByFoundation'
       AND (NOT $2::boolean OR NOT simulated)`,
    [campaign.id, Boolean(campaign.trustless_contract_id)],
    db,
  );

  const lockedCop = Math.max(0, Number(campaign.raised) - Number(campaign.released));
  const pendingFoundationCop = Number(pendingBridge?.pending_foundation_cop ?? 0);

  let onChain = null;
  let reconciliation = null;
  if (campaign.trustless_contract_id && config.trustlessWorkApiKeyConfigured) {
    const rawOnChain = await fetchEscrowFromTrustlessWork(
      campaign.trustless_contract_id,
      config,
      { fetchImpl },
    );
    const diffCop = rawOnChain.balance_cop_equiv - lockedCop;
    // Omitimos `roles` (llaves públicas G...) en la lectura pública del escrow.
    const { roles: _omittedRoles, ...publicOnChain } = rawOnChain;
    void _omittedRoles;
    onChain = publicOnChain;
    reconciliation = {
      in_sync: Math.abs(diffCop) <= config.asset.copPerToken,
      local_locked_cop: lockedCop,
      on_chain_balance_cop_equiv: rawOnChain.balance_cop_equiv,
      diff_cop: diffCop,
    };
  }

  return {
    ...campaign,
    locked: lockedCop,
    milestones,
    escrow: {
      campaign_id: campaign.id,
      engagement_id: campaign.engagement_id ?? campaign.id,
      trustless_contract_id: campaign.trustless_contract_id ?? null,
      escrow_status: campaign.escrow_status ?? "deployed",
      deploy_tx_hash: campaign.deploy_tx_hash ?? null,
      cancel_tx_hash: campaign.cancel_tx_hash ?? null,
      refund_policy: campaign.refund_policy ?? null,
      cancelled_at: campaign.cancelled_at ?? null,
      deploy_explorer_url: campaign.deploy_tx_hash
        ? explorerTxUrl(campaign.deploy_tx_hash, config)
        : null,
      cancel_explorer_url: campaign.cancel_tx_hash
        ? explorerTxUrl(campaign.cancel_tx_hash, config)
        : null,
      liquidity: {
        goal_cop: Number(campaign.goal_cop),
        raised_cop: Number(campaign.raised),
        released_cop: Number(campaign.released),
        locked_cop: lockedCop,
        available_to_release_cop: lockedCop,
        pending_foundation_cop: pendingFoundationCop,
        pending_foundation_count: Number(
          pendingBridge?.pending_foundation_count ?? 0,
        ),
      },
      on_chain: onChain,
      reconciliation,
      simulated: !campaign.trustless_contract_id && env.RENOVA_DEMO === "true",
    },
  };
}

/**
 * Campaign-level cancellation and refund workflow for `POST /projects/:campaignId/cancel`.
 * Supports:
 * - Demo mode cancel (zero donations, no contract)
 * - Zero locked balance cancel (records any unforwarded ReceivedByFoundation balance for off-chain return)
 * - Positive locked balance refund via Trustless Work campaign dispute -> disputeResolver resolution
 */
export async function executeCancelCampaignEscrow(
  db,
  {
    user,
    campaignId,
    body = {},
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

  // Phase 2: Reconcile existing escrow_cancel signing intent (dispute or resolve_refund)
  if (body?.intent_id) {
    const existingIntent = await one(
      "SELECT * FROM stellar_intents WHERE id=$1 AND actor_id=$2",
      [body.intent_id, user.id],
      db,
    );
    check(
      existingIntent.operation_type === "escrow_cancel" &&
        existingIntent.entity_type === "campaign" &&
        existingIntent.entity_id === campaign.id,
      "La intención de firma no corresponde a la cancelación de esta campaña.",
      400,
    );

    const phase = existingIntent.metadata_json?.phase ?? "resolve_refund";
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
        campaign_id: campaign.id,
        intent_id: reconciled.intent_id,
        phase,
        status: campaign.status,
        cancel_intent_status: "cancelled",
        idempotent: reconciled.idempotent,
      };
    }

    if (reconciled.status === "submitted") {
      return {
        campaign_id: campaign.id,
        intent_id: reconciled.intent_id,
        phase,
        status: campaign.status,
        cancel_intent_status: "submitted",
        tx_hash: reconciled.tx_hash,
        explorer_url: reconciled.explorer_url,
        idempotent: false,
      };
    }

    if (phase === "dispute") {
      if (!reconciled.idempotent) {
        await audit(db, user, "campaign", campaign.id, "escrow_dispute_opened", {
          simulated: false,
          intent_id: reconciled.intent_id,
          tx_hash: reconciled.tx_hash,
          ledger: reconciled.ledger,
          trustless_contract_id: campaign.trustless_contract_id,
        });
      }
      return {
        campaign_id: campaign.id,
        intent_id: reconciled.intent_id,
        phase: "dispute",
        status: "Disputed",
        next_phase: "resolve_refund",
        tx_hash: reconciled.tx_hash,
        ledger: reconciled.ledger,
        explorer_url: reconciled.explorer_url,
        idempotent: reconciled.idempotent,
      };
    }

    // Final phase: resolve_refund confirmed on Testnet
    if (reconciled.idempotent || campaign.status === "Cancelled") {
      return {
        campaign_id: campaign.id,
        status: "Cancelled",
        escrow_status: "cancelled",
        cancel_tx_hash: campaign.cancel_tx_hash ?? reconciled.tx_hash,
        refund_policy: campaign.refund_policy ?? "refund_executed",
        refund_plan: existingIntent.metadata_json?.refund_plan ?? null,
        pending_foundation_cop:
          existingIntent.metadata_json?.pending_foundation_cop ?? 0,
        ledger: reconciled.ledger,
        explorer_url: reconciled.explorer_url,
        intent_id: reconciled.intent_id,
        idempotent: true,
      };
    }

    const pendingFoundationCop = Number(
      existingIntent.metadata_json?.pending_foundation_cop ?? 0,
    );
    const refundPolicy =
      pendingFoundationCop > 0
        ? "refund_executed_and_pending_foundation"
        : "refund_executed";

    await db.query(
      `UPDATE campaigns
       SET status='Cancelled', escrow_status='cancelled', cancel_tx_hash=$2,
           refund_policy=$3, cancelled_at=now()
       WHERE id=$1`,
      [campaign.id, reconciled.tx_hash, refundPolicy],
    );

    await audit(db, user, "campaign", campaign.id, "Cancelled", {
      simulated: false,
      intent_id: reconciled.intent_id,
      cancel_tx_hash: reconciled.tx_hash,
      ledger: reconciled.ledger,
      trustless_contract_id: campaign.trustless_contract_id,
      refund_policy: refundPolicy,
      refund_plan: existingIntent.metadata_json?.refund_plan ?? null,
      pending_foundation_cop: pendingFoundationCop,
      pending_foundation_receipt_ids:
        existingIntent.metadata_json?.pending_foundation_receipt_ids ?? [],
    });

    return {
      campaign_id: campaign.id,
      status: "Cancelled",
      escrow_status: "cancelled",
      cancel_tx_hash: reconciled.tx_hash,
      refund_policy: refundPolicy,
      refund_plan: existingIntent.metadata_json?.refund_plan ?? null,
      pending_foundation_cop: pendingFoundationCop,
      ledger: reconciled.ledger,
      explorer_url: reconciled.explorer_url,
      intent_id: reconciled.intent_id,
      idempotent: false,
    };
  }

  check(
    campaign.status === "Active",
    "La campaña ya está cancelada o completada.",
    409,
  );

  const demoEnabled = env.RENOVA_DEMO === "true";
  const hasExplicitAction = Boolean(
    body?.phase || body?.refund_distributions || body?.action,
  );

  // Demo shortcut for campaigns without a deployed Trustless Work contract
  if (demoEnabled && !campaign.trustless_contract_id && !hasExplicitAction) {
    const payments = await one(
      "SELECT count(*) AS total FROM donation_receipts WHERE campaign_id=$1",
      [campaign.id],
      db,
    );
    check(
      payments.total === "0",
      "La demo solo cancela proyectos sin aportes.",
    );
    await db.query(
      `UPDATE campaigns
       SET status='Cancelled', escrow_status='cancelled', refund_policy='no_funds', cancelled_at=now()
       WHERE id=$1`,
      [campaign.id],
    );
    await audit(db, user, "campaign", campaign.id, "Cancelled", {
      simulated: true,
      refund_policy: "no_funds",
    });
    return {
      status: "Cancelled",
      escrow_status: "cancelled",
      refund_policy: "no_funds",
      simulated: true,
    };
  }

  // Inspect local balances & receipts (funded vs pending bridge)
  const balance = await one(
    "SELECT raised, released FROM project_balances WHERE id=$1",
    [campaign.id],
    db,
  );
  const fundedReceipts = await rows(
    `SELECT d.id, d.amount_cop, d.donation_channel, u.stellar_address AS donor_stellar_address
     FROM donation_receipts d
     JOIN users u ON u.id = d.donor_user_id
     WHERE d.campaign_id=$1 AND d.receipt_status='EscrowFunded'
       AND (NOT $2::boolean OR NOT d.simulated)
     ORDER BY d.issued_at ASC`,
    [campaign.id, Boolean(campaign.trustless_contract_id)],
    db,
  );
  const pendingFoundationReceipts = await rows(
    `SELECT id, amount_cop, donor_user_id, stellar_tx_hash
     FROM donation_receipts
     WHERE campaign_id=$1 AND receipt_status='ReceivedByFoundation'
       AND (NOT $2::boolean OR NOT simulated)
     ORDER BY issued_at ASC`,
    [campaign.id, Boolean(campaign.trustless_contract_id)],
    db,
  );

  const localLockedCop = Math.max(
    0,
    Number(balance.raised) - Number(balance.released),
  );

  let onChainEscrow = null;
  let lockedStroops =
    localLockedCop > 0
      ? copToStroops(localLockedCop, config.asset.copPerToken, "HALF_UP")
      : 0n;

  if (campaign.trustless_contract_id && config.trustlessWorkApiKeyConfigured) {
    onChainEscrow = await fetchEscrowFromTrustlessWork(
      campaign.trustless_contract_id,
      config,
      { fetchImpl },
    );
    lockedStroops = BigInt(onChainEscrow.balance_stroops);
  }

  const refundPlan = buildCampaignRefundPlan({
    lockedStroops,
    fundedReceipts,
    pendingFoundationReceipts,
    config,
    explicitDistributions: body?.refund_distributions ?? null,
  });

  // Case A: No locked funds on-chain -> cancel immediately with explicit pending bridge audit
  if (lockedStroops === 0n) {
    const refundPolicy =
      refundPlan.pending_foundation_cop > 0
        ? "pending_foundation_refund"
        : "no_funds";
    await db.query(
      `UPDATE campaigns
       SET status='Cancelled', escrow_status='cancelled', refund_policy=$2, cancelled_at=now()
       WHERE id=$1`,
      [campaign.id, refundPolicy],
    );
    await audit(db, user, "campaign", campaign.id, "Cancelled", {
      simulated: !campaign.trustless_contract_id,
      trustless_contract_id: campaign.trustless_contract_id ?? null,
      refund_policy: refundPolicy,
      locked_cop: 0,
      pending_foundation_cop: refundPlan.pending_foundation_cop,
      pending_foundation_receipt_ids: refundPlan.pending_foundation_receipt_ids,
    });
    return {
      campaign_id: campaign.id,
      status: "Cancelled",
      escrow_status: "cancelled",
      refund_policy: refundPolicy,
      locked_cop: 0,
      pending_foundation_cop: refundPlan.pending_foundation_cop,
      pending_foundation_receipt_ids: refundPlan.pending_foundation_receipt_ids,
    };
  }

  // Case B: Positive locked funds on-chain -> require Trustless Work contract + 2-step refund
  check(
    Boolean(campaign.trustless_contract_id),
    "La campaña tiene saldo bloqueado pero no tiene trustless_contract_id para reembolso on-chain.",
    409,
  );

  const alreadyDisputed =
    Boolean(onChainEscrow?.flags?.disputed) || body?.phase === "resolve_refund";

  if (!alreadyDisputed) {
    const disputeSigner = user.stellar_address || config.accounts.approver;
    check(
      Boolean(disputeSigner) && StrKey.isValidEd25519PublicKey(disputeSigner),
      "Se requiere la wallet vinculada del administrador o APPROVER_ADDRESS para iniciar la cancelación en escrow.",
      409,
    );

    const preparedDispute = await prepareEscrowDisputeOnTrustlessWork({
      contractId: campaign.trustless_contract_id,
      signerAddress: disputeSigner,
      config,
      fetchImpl,
    });

    const intent = await prepareSigningIntent(db, {
      user,
      operationType: "escrow_cancel",
      entityType: "campaign",
      entityId: campaign.id,
      signerAddress: disputeSigner,
      unsignedXdr: preparedDispute.unsigned_xdr,
      ttlSeconds: config.challengeTtlSeconds,
      metadata: {
        phase: "dispute",
        trustless_contract_id: campaign.trustless_contract_id,
        refund_plan: refundPlan,
        pending_foundation_cop: refundPlan.pending_foundation_cop,
        pending_foundation_receipt_ids: refundPlan.pending_foundation_receipt_ids,
      },
    });

    return {
      campaign_id: campaign.id,
      intent_id: intent.id,
      phase: "dispute",
      next_phase: "resolve_refund",
      status: intent.status,
      unsigned_xdr: intent.unsigned_xdr,
      network: intent.network,
      network_passphrase: intent.network_passphrase,
      signer_address: intent.signer_address,
      trustless_contract_id: campaign.trustless_contract_id,
      refund_plan: refundPlan,
      expires_at: intent.expires_at,
    };
  }

  const resolverAddress = config.accounts.disputeResolver;
  check(
    Boolean(resolverAddress),
    "DISPUTE_RESOLVER_ADDRESS debe estar configurada para firmar el reembolso.",
    503,
  );

  const preparedResolve = await prepareEscrowRefundResolveOnTrustlessWork({
    contractId: campaign.trustless_contract_id,
    signerAddress: resolverAddress,
    distributions: refundPlan.distributions.map(({ address, amount }) => ({
      address,
      amount,
    })),
    config,
    fetchImpl,
  });

  const intent = await prepareSigningIntent(db, {
    user,
    operationType: "escrow_cancel",
    entityType: "campaign",
    entityId: campaign.id,
    signerAddress: resolverAddress,
    unsignedXdr: preparedResolve.unsigned_xdr,
    ttlSeconds: config.challengeTtlSeconds,
    metadata: {
      phase: "resolve_refund",
      trustless_contract_id: campaign.trustless_contract_id,
      refund_plan: refundPlan,
      pending_foundation_cop: refundPlan.pending_foundation_cop,
      pending_foundation_receipt_ids: refundPlan.pending_foundation_receipt_ids,
    },
  });

  return {
    campaign_id: campaign.id,
    intent_id: intent.id,
    phase: "resolve_refund",
    status: intent.status,
    unsigned_xdr: intent.unsigned_xdr,
    network: intent.network,
    network_passphrase: intent.network_passphrase,
    signer_address: intent.signer_address,
    trustless_contract_id: campaign.trustless_contract_id,
    refund_plan: refundPlan,
    expires_at: intent.expires_at,
  };
}
