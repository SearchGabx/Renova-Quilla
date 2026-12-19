import { StrKey } from "@stellar/stellar-sdk";
import QRCode from "qrcode";
import { z } from "zod";
import { audit, check, one, rows, transaction } from "./db.js";
import { projects } from "./projects.js";
import { receipt, donations } from "./donations.js";
import { reviewQueue } from "./milestones.js";
import {
  assertNoSecretMaterial,
  buildWalletChallenge,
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
  return transaction(async (db) => {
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
}

export function cancel({ user, params }) {
  return transaction(async (db) => {
    const item = await one(
      "SELECT * FROM campaigns WHERE id=$1 FOR UPDATE",
      [params.campaignId],
      db,
    );
    const payments = await one(
      "SELECT count(*) AS total FROM donation_receipts WHERE campaign_id=$1",
      [item.id],
      db,
    );
    check(
      item.status === "Active" && payments.total === "0",
      "La demo solo cancela proyectos sin aportes.",
    );
    await db.query("UPDATE campaigns SET status='Cancelled' WHERE id=$1", [
      item.id,
    ]);
    await audit(db, user, "campaign", item.id, "Cancelled", {
      simulated: true,
    });
    return { status: "Cancelled" };
  });
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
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
      "Meta " + p.goal_cop,
      "Recaudado " + p.raised,
      "Liberado " + p.released,
    ]),
  );
}

export async function privateReport(ctx) {
  const payments = await donations(ctx);
  const items = await reviewQueue(ctx.user);
  return report("Ejecución presupuestal · COP", [
    ...items.map((m) => [
      m.project_name,
      m.title,
      m.status,
      m.amount_cop,
      m.validation_status ?? "Sin XML",
    ]),
    ...payments.map((d) => [
      d.title,
      d.donation_channel,
      d.receipt_status,
      d.amount_cop,
      d.stellar_tx_hash ?? "Simulación",
      d.funding_tx_hash ?? "",
    ]),
  ]);
}

export async function certificate(ctx) {
  const item = await receipt(ctx);
  const qr = item.qr_url ? await QRCode.toDataURL(item.qr_url) : null;
  return report(
    "Comprobante de aporte · Sin validez fiscal",
    [
      [
        item.title,
        item.organization,
        item.amount_cop + " COP",
        item.issued_at.toISOString(),
      ],
      [
        item.donation_channel,
        item.receipt_status,
        item.stellar_tx_hash ?? "Simulación",
        item.funding_tx_hash ?? "",
      ],
      ...(item.identity ? [[item.identity.name, item.identity.document]] : []),
    ],
    qr
      ? `<img alt="Transacción en Testnet" src="${qr}"><p>Compartir el QR expone la wallet, el monto y la hora.</p>`
      : "",
  );
}
