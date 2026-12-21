import { StrKey } from "@stellar/stellar-sdk";
import QRCode from "qrcode";
import { z } from "zod";
import { audit, check, one, rows, transaction } from "./db.js";
import { projects } from "./projects.js";
import { receipt, donations } from "./donations.js";
import { auditLog, reviewQueue } from "./milestones.js";
import { resolveSafeTxQr } from "../tx-qr.js";
import {
  assertNoSecretMaterial,
  buildWalletChallenge,
  executeCancelCampaignEscrow,
  getStellarConfig,
  verifyWalletChallengeSignature,
} from "./stellar/index.js";

const stellarAddressSchema = z
  .string()
  .trim()
  .refine((value) => StrKey.isValidEd25519PublicKey(value));

const walletChallengeRequest = z.object({
  stellar_address: stellarAddressSchema,
});

const walletCancelRequest = z.object({
  challenge_id: z.uuid(),
  status: z.literal("cancelled"),
  reason: z.string().trim().max(120).optional(),
});

const walletConfirmRequest = z
  .object({
    challenge_id: z.uuid(),
    status: z.literal("confirmed").optional(),
    stellar_address: stellarAddressSchema.optional(),
    network_passphrase: z.string().trim().min(1).max(120).optional(),
    signature: z.string().trim().min(1).max(512).optional(),
    signed_xdr: z.string().trim().min(1).max(8192).optional(),
  })
  .refine((value) => Boolean(value.signed_xdr || value.signature), {
    message: "Se requiere signed_xdr o signature.",
  });

export async function walletChallenge({ user, body }) {
  assertNoSecretMaterial(body);
  const { stellar_address } = walletChallengeRequest.parse(body);
  const config = getStellarConfig();
  const challenge = buildWalletChallenge({
    userId: user.id,
    stellarAddress: stellar_address,
    ttlSeconds: config.challengeTtlSeconds,
    networkPassphrase: config.networkPassphrase,
  });

  return transaction(async (db) => {
    const saved = await one(
      `INSERT INTO wallet_challenges(
        user_id,stellar_address,network,network_passphrase,nonce,
        challenge_message,challenge_xdr,challenge_tx_hash,status,expires_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9)
      RETURNING id,stellar_address,network,network_passphrase,nonce,
        challenge_message,challenge_xdr,challenge_tx_hash,status,expires_at`,
      [
        user.id,
        challenge.stellar_address,
        challenge.network,
        challenge.network_passphrase,
        challenge.nonce,
        challenge.challenge_message,
        challenge.challenge_xdr,
        challenge.challenge_tx_hash,
        challenge.expires_at,
      ],
      db,
    );
    await audit(db, user, "wallet", user.id, "wallet_challenge_created", {
      challenge_id: saved.id,
      stellar_address: saved.stellar_address,
      network: saved.network,
    });
    return {
      challenge_id: saved.id,
      stellar_address: saved.stellar_address,
      network: saved.network,
      network_passphrase: saved.network_passphrase,
      nonce: saved.nonce,
      challenge_message: saved.challenge_message,
      challenge_xdr: saved.challenge_xdr,
      challenge_tx_hash: saved.challenge_tx_hash,
      status: saved.status,
      expires_at: saved.expires_at,
    };
  });
}

export async function wallet({ user, body }) {
  assertNoSecretMaterial(body);

  if (body?.action === "challenge") {
    return walletChallenge({ user, body });
  }

  if (body?.status === "cancelled") {
    const { challenge_id, reason } = walletCancelRequest.parse(body);
    return transaction(async (db) => {
      const challenge = await one(
        "SELECT * FROM wallet_challenges WHERE id=$1 AND user_id=$2 FOR UPDATE",
        [challenge_id, user.id],
        db,
      );
      if (challenge.status === "cancelled") {
        return {
          challenge_id: challenge.id,
          status: "cancelled",
          stellar_address: user.stellar_address ?? null,
          idempotent: true,
        };
      }
      check(
        challenge.status === "pending",
        "El reto ya fue procesado y no se puede cancelar.",
        409,
      );
      await db.query(
        "UPDATE wallet_challenges SET status='cancelled', consumed_at=now() WHERE id=$1",
        [challenge.id],
      );
      await audit(db, user, "wallet", user.id, "wallet_link_cancelled", {
        challenge_id: challenge.id,
        stellar_address: challenge.stellar_address,
        reason: reason ?? null,
      });
      return {
        challenge_id: challenge.id,
        status: "cancelled",
        stellar_address: user.stellar_address ?? null,
        idempotent: false,
      };
    });
  }

  const hasChallengePayload = Boolean(
    body?.challenge_id || body?.signature || body?.signed_xdr || body?.status,
  );
  if (!hasChallengePayload) {
    check(
      process.env.RENOVA_DEMO === "true",
      "Se requiere un reto firmado en Stellar Testnet para vincular la wallet.",
      400,
    );
    const address = stellarAddressSchema.parse(body?.stellar_address);
    return transaction(async (db) => {
      const updated = await one(
        "UPDATE users SET stellar_address=$1 WHERE id=$2 RETURNING stellar_address",
        [address, user.id],
        db,
      );
      await audit(db, user, "wallet", user.id, "wallet_linked_demo", {
        stellar_address: updated.stellar_address,
        simulated: true,
      });
      return { ...updated, simulated: true };
    });
  }

  const data = walletConfirmRequest.parse(body);
  const result = await transaction(async (db) => {
    const challenge = await one(
      "SELECT * FROM wallet_challenges WHERE id=$1 AND user_id=$2 FOR UPDATE",
      [data.challenge_id, user.id],
      db,
    );

    const verified = verifyWalletChallengeSignature({
      challenge,
      stellarAddress: data.stellar_address,
      networkPassphrase: data.network_passphrase,
      signature: data.signature,
      signedXdr: data.signed_xdr,
    });

    const reused = await rows(
      "SELECT id FROM wallet_challenges WHERE signature_hash=$1",
      [verified.signatureHash],
      db,
    );
    check(reused.length === 0, "Esta firma ya fue utilizada.", 409);

    await db.query(
      `UPDATE wallet_challenges
       SET status='confirmed', signature_mode=$2, signature_hash=$3, consumed_at=now()
       WHERE id=$1`,
      [challenge.id, verified.mode, verified.signatureHash],
    );
    const updated = await one(
      "UPDATE users SET stellar_address=$1 WHERE id=$2 RETURNING stellar_address",
      [challenge.stellar_address, user.id],
      db,
    );
    await audit(db, user, "wallet", user.id, "wallet_linked", {
      challenge_id: challenge.id,
      stellar_address: updated.stellar_address,
      network: challenge.network,
      signature_mode: verified.mode,
    });
    return {
      stellar_address: updated.stellar_address,
      challenge_id: challenge.id,
      status: "confirmed",
      network: challenge.network,
      signature_mode: verified.mode,
      verified: true,
    };
  });

  if (result.network === "TESTNET" && result.stellar_address) {
    try {
      const config = getStellarConfig();
      const checkRes = await fetch(
        `${config.horizonUrl}/accounts/${encodeURIComponent(result.stellar_address)}`,
        { signal: AbortSignal.timeout(4000) },
      );
      if (checkRes.status === 404) {
        await fetch(
          `https://friendbot.stellar.org/?addr=${encodeURIComponent(result.stellar_address)}`,
          { signal: AbortSignal.timeout(6000) },
        );
      }
    } catch {
      // Best-effort Friendbot auto-funding on Testnet
    }
  }

  return result;
}

export function cancel({ user, params, body }) {
  return transaction((db) =>
    executeCancelCampaignEscrow(db, {
      user,
      campaignId: params.campaignId,
      body,
    }),
  );
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function report(title, records, footer = "") {
  const items = records
    .map((record) => "<p>" + record.map(escapeHtml).join(" · ") + "</p>")
    .join("");
  return new Response(
    `<!doctype html><html lang="es"><meta charset="utf-8"><title>${title}</title>
    <body><h1>${title}</h1>${items}${footer}</body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy":
          "default-src 'none'; img-src data:; frame-ancestors 'none'",
      },
    },
  );
}

export async function impact() {
  const list = await projects();
  return report(
    "Impacto por proyecto · COP",
    list.map((p) => [
      p.title,
      p.organization,
      "Credencial " + (p.credential_status === "Active" ? "activa" : "revocada"),
      "Meta " + p.goal_cop,
      "Fondeado " + p.raised,
      "Liberado " + p.released,
      "Saldo " + p.balance,
      p.deploy_tx_hash ? "Escrow " + p.deploy_tx_hash : "Escrow simulado",
    ]),
    `<p>${list.length ? "" : "Aún no hay proyectos publicados. "}Sin datos de donantes, evidencias ni facturas. Usa Imprimir del navegador para guardarlo como PDF.</p>`,
  );
}

// Datos del informe privado. Lo usan la ruta HTML y el informe imprimible del panel.
export async function privateReportData({ user }) {
  const { payments, items, balances, logs } = await transaction(async (db) => {
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const payments = await donations({ user, db });
    const items = await reviewQueue(user, db);
    const balances = await rows(
      "SELECT title,goal_cop,raised,released FROM project_balances ORDER BY title",
      [],
      db,
    );
    const logs = await auditLog({ db });
    return { payments, items, balances, logs };
  });
  const sum = (list, key) =>
    list.reduce((total, record) => total + Number(record[key]), 0);
  const totalRaised = sum(balances, "raised");
  const funded = sum(
    payments.filter((d) => d.receipt_status === "EscrowFunded"),
    "amount_cop",
  );
  const pending = sum(
    payments.filter((d) => d.receipt_status === "ReceivedByFoundation"),
    "amount_cop",
  );
  const totalReleased = sum(balances, "released");
  const releasedMilestones = sum(
    items.filter((m) => m.status === "Released"),
    "amount_cop",
  );
  return {
    payments,
    items,
    balances,
    logs,
    totals: { totalRaised, funded, pending, totalReleased, releasedMilestones },
  };
}

export async function privateReport({ user }) {
  const { payments, items, balances, logs, totals } = await privateReportData({
    user,
  });
  const { totalRaised, funded, pending, totalReleased, releasedMilestones } =
    totals;
  return report(
    "Ejecución presupuestal · COP",
    [
      ...balances.map((p) => [
        "SALDO",
        p.title,
        "Meta " + p.goal_cop,
        "Recaudado " + p.raised,
        "Liberado " + p.released,
        "Disponible " + (Number(p.raised) - Number(p.released)),
      ]),
      ...items.map((m) => [
        "HITO",
        m.project_name,
        m.title,
        m.id,
        m.status,
        m.amount_cop,
        ...(m.invoice_id
          ? ["XML", m.invoice_id, m.invoice_type, m.validation_status, m.invoice_total_cop]
          : ["Sin XML"]),
      ]),
      ...payments.map((d) => [
        "APORTE",
        d.title,
        d.id,
        d.donation_channel,
        d.receipt_status,
        d.amount_cop,
        d.tax_eligible
          ? (d.tax_validated ? "Fiscal validado" : "Fiscal pendiente")
          : "Sin certificado fiscal",
        d.stellar_tx_hash ?? "Simulación",
        d.funding_tx_hash ?? "",
      ]),
      ...logs.slice(0, 40).map((l) => [
        "AUDITORÍA",
        l.entity_type,
        l.entity_id,
        l.action,
        l.actor_role,
        l.created_at.toISOString(),
      ]),
    ],
    `<p>Conciliación · Recaudado ${totalRaised} · Aportes en escrow ${funded} · ` +
      `Pendiente de traslado ${pending} · Liberado ${totalReleased} · Hitos liberados ${releasedMilestones} · ` +
      `Saldo disponible ${totalRaised - totalReleased}.</p>` +
      `<p>${balances.length} proyectos · ${payments.length} aportes · ${items.length} hitos · ` +
      `${Math.min(logs.length, 40)} de ${logs.length} eventos de auditoría.</p>`,
  );
}

export async function certificate(ctx) {
  const item = await receipt(ctx);
  const safeQr = resolveSafeTxQr({ href: item.qr_url });
  const qr = safeQr ? await QRCode.toDataURL(safeQr.url) : null;
  const fiscal = item.tax_eligible && item.tax_validated && item.tax_validated_at;
  const document = fiscal ? "Certificado de donación" : "Comprobante de aporte";
  const title = item.simulated ? `${document} · Simulación` : document;
  const state =
    item.receipt_status === "EscrowFunded"
      ? "Protegido en escrow"
      : "Recibido por la fundación";
  let verification = "<p>El QR aparece tras confirmar el traslado al escrow.</p>";
  if (item.simulated) verification = "<p>Simulación sin transacción en Testnet.</p>";
  if (qr && safeQr) {
    verification = `<a href="${escapeHtml(safeQr.url)}"><img alt="Ver transacción en Stellar Testnet" src="${qr}"></a>` +
      "<p>Este QR solo enlaza el hash de la transacción en Stellar Testnet y no incluye llaves públicas.</p>";
  }
  return report(
    title,
    [
      [item.title, item.organization],
      fiscal && !item.simulated
        ? ["Validación fiscal registrada por Reciclando Sonrisas", item.tax_validated_at.toISOString()]
        : ["Sin validez fiscal."],
      ["Monto", item.amount_cop + " COP"],
      ["Canal", item.donation_channel],
      ["Estado", state],
      ["Fecha", item.issued_at.toISOString()],
      item.donation_channel === "DirectToOrg"
        ? ["Transacción", item.stellar_tx_hash ?? "Simulación"]
        : [
            "Recepción",
            item.stellar_tx_hash ?? "Simulación",
            "Traslado",
            item.funding_tx_hash ?? "Pendiente",
          ],
      ...(item.identity
        ? [["Titular", item.identity.name, item.identity.document]]
        : []),
    ],
    verification + "<p>Usa la opción Imprimir del navegador para guardar el documento como PDF.</p>",
  );
}
