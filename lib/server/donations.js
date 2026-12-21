import QRCode from "qrcode";
import { resolveSafeTxQr } from "../tx-qr";
import { audit, check, one, rows, transaction } from "./db";
import { encrypt, decrypt } from "./private";
import {
  executeDonationWorkflow,
  executeForwardDonationWorkflow,
  explorerTxUrl,
} from "./stellar/index.js";

export async function donate({ user, params, body }) {
  return transaction((db) =>
    executeDonationWorkflow(db, {
      user,
      campaignId: params.campaignId,
      body,
      encryptFn: encrypt,
    }),
  );
}

export async function forward({ user, params, body }) {
  return transaction((db) =>
    executeForwardDonationWorkflow(db, {
      user,
      receiptId: params.receiptId,
      body,
    }),
  );
}

export function donations({ user, query, db }) {
  const validated = query?.get("tax_validated") ?? null;
  check(
    validated === null || validated === "true" || validated === "false",
    "El filtro tax_validated debe ser true o false.",
    400,
  );
  return rows(
    `SELECT d.id,campaign_id,title,donation_channel,receipt_status,amount_cop,
    tax_eligible,tax_validated,stellar_tx_hash,funding_tx_hash,simulated,issued_at
    FROM donation_receipts d JOIN campaigns c ON c.id=d.campaign_id
    WHERE ($1::uuid IS NULL OR donor_user_id=$1) AND ($2::text IS NULL OR receipt_status=$2)
    AND ($3::text IS NULL OR donation_channel=$3) AND ($4::boolean IS NULL OR tax_validated=$4)
    ORDER BY issued_at DESC`,
    [
      user.role === "admin" ? null : user.id,
      query?.get("receipt_status"),
      query?.get("donation_channel"),
      validated,
    ],
    db,
  );
}

function findReceipt({ user, params }, fields) {
  return one(
    `SELECT ${fields},c.title,o.name AS organization
    FROM donation_receipts d JOIN campaigns c ON c.id=d.campaign_id JOIN organizations o ON o.id=c.org_id
    WHERE d.id=$1 AND ($2::uuid IS NULL OR d.donor_user_id=$2)`,
    [params.receiptId, user.role === "admin" ? null : user.id],
  );
}

async function receiptTransaction(hash) {
  const transaction = resolveSafeTxQr({ hash });
  if (!transaction) return null;
  const qr = await QRCode.toDataURL(transaction.url, { margin: 4, width: 240 });
  return { ...transaction, qr };
}

export async function receiptForDisplay(context) {
  const { stellar_tx_hash, funding_tx_hash, ...item } = await findReceipt(
    context,
    `d.id,d.campaign_id,d.amount_cop,d.donation_channel,d.receipt_status,d.issued_at,
     d.simulated,d.tax_eligible,d.tax_validated,d.tax_validated_at,d.stellar_tx_hash,d.funding_tx_hash`,
  );
  const [directTx, transferTx] = await Promise.all([
    receiptTransaction(item.simulated ? null : stellar_tx_hash),
    receiptTransaction(item.simulated || item.donation_channel !== "ViaFoundation" ? null : funding_tx_hash),
  ]);
  return { ...item, directTx, transferTx };
}

// Certificado fiscal para mostrar en el diálogo imprimible: el comprobante más
// el titular validado. Solo existe cuando la fundación ya validó el aporte.
export async function certificateForDisplay(context) {
  const item = await receiptForDisplay(context);
  check(
    item.donation_channel === "ViaFoundation" &&
      item.tax_eligible &&
      item.tax_validated &&
      item.tax_validated_at &&
      !item.simulated,
    "El certificado fiscal aún no está disponible.",
    409,
  );
  const { encrypted_identity } = await findReceipt(context, "d.encrypted_identity");
  return {
    ...item,
    identity: encrypted_identity ? JSON.parse(decrypt(encrypted_identity)) : null,
  };
}

export async function receipt(context) {
  const { encrypted_identity, ...item } = await findReceipt(context, "d.*");
  const hash =
    item.donation_channel === "ViaFoundation"
      ? item.funding_tx_hash
      : item.stellar_tx_hash;
  const qr_url = hash && !item.simulated ? explorerTxUrl(hash) : null;
  return {
    ...item,
    qr_url,
    identity: encrypted_identity
      ? JSON.parse(decrypt(encrypted_identity))
      : null,
  };
}

export function validateTax({ user, params }) {
  return transaction(async (db) => {
    const record = await one(
      `SELECT id, tax_eligible, encrypted_identity IS NOT NULL AS has_identity, tax_validated
       FROM donation_receipts WHERE id=$1 FOR UPDATE`,
      [params.receiptId],
      db,
    );
    check(
      record.tax_eligible,
      "Solo los aportes ViaFoundation admiten certificado fiscal.",
      409,
    );
    check(
      record.has_identity,
      "El aporte no registra identidad para validar.",
      409,
    );
    check(!record.tax_validated, "El certificado fiscal ya fue validado.", 409);
    const updated = await one(
      `UPDATE donation_receipts SET tax_validated=true, tax_validated_at=now()
      WHERE id=$1 RETURNING id, tax_validated, tax_validated_at`,
      [record.id],
      db,
    );
    await audit(db, user, "donation", updated.id, "tax_validated");
    return updated;
  });
}
