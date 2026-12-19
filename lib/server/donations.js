import { one, rows, transaction } from "./db";
import { encrypt, decrypt } from "./private";
import {
  executeDonationWorkflow,
  executeForwardDonationWorkflow,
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

export function donations({ user, query }) {
  return rows(
    `SELECT d.id,campaign_id,title,donation_channel,receipt_status,amount_cop,
    tax_eligible,stellar_tx_hash,funding_tx_hash,simulated,issued_at
    FROM donation_receipts d JOIN campaigns c ON c.id=d.campaign_id
    WHERE ($1::uuid IS NULL OR donor_user_id=$1) AND ($2::text IS NULL OR receipt_status=$2)
    AND ($3::text IS NULL OR donation_channel=$3) ORDER BY issued_at DESC`,
    [
      user.role === "admin" ? null : user.id,
      query?.get("receipt_status"),
      query?.get("donation_channel"),
    ],
  );
}

export async function receipt({ user, params }) {
  const { encrypted_identity, ...item } = await one(
    `SELECT d.*,c.title,o.name AS organization
    FROM donation_receipts d JOIN campaigns c ON c.id=d.campaign_id JOIN organizations o ON o.id=c.org_id
    WHERE d.id=$1 AND ($2::uuid IS NULL OR d.donor_user_id=$2)`,
    [params.receiptId, user.role === "admin" ? null : user.id],
  );
  const hash =
    item.donation_channel === "ViaFoundation"
      ? item.funding_tx_hash
      : item.stellar_tx_hash;
  const qr_url =
    hash && !item.simulated
      ? "https://stellar.expert/explorer/testnet/tx/" + hash
      : null;
  return {
    ...item,
    qr_url,
    identity: encrypted_identity
      ? JSON.parse(decrypt(encrypted_identity))
      : null,
  };
}
