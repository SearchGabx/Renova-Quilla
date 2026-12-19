import { z } from "zod";
import { audit, check, one, rows, transaction } from "./db";
import { amount } from "./projects";
import { encrypt, decrypt } from "./private";

const donation = z.discriminatedUnion("donation_channel", [
  z.object({ donation_channel: z.literal("DirectToOrg"), amount_cop: amount }),
  z.object({
    donation_channel: z.literal("ViaFoundation"),
    amount_cop: amount,
    donor_legal_name: z.string().trim().min(2).max(120),
    donor_id_doc: z.string().trim().min(4).max(30),
  }),
]);

export async function donate({ user, params, body }) {
  const data = donation.parse(body);
  const via = data.donation_channel === "ViaFoundation";
  const identity = via
    ? encrypt(
        JSON.stringify({
          name: data.donor_legal_name,
          document: data.donor_id_doc,
        }),
      )
    : null;
  return transaction(async (db) => {
    const campaign = await one(
      "SELECT * FROM campaigns WHERE id=$1 FOR UPDATE",
      [params.campaignId],
      db,
    );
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
        identity,
      ],
      db,
    );
    await audit(db, user, "donation", receipt.id, receipt.receipt_status, {
      simulated: true,
    });
    return receipt;
  });
}

export async function forward({ user, params }) {
  return transaction(async (db) => {
    const [result] = await rows(
      `UPDATE donation_receipts SET receipt_status='EscrowFunded'
      WHERE id=$1 AND simulated AND donation_channel='ViaFoundation' AND receipt_status='ReceivedByFoundation'
      AND campaign_id IN (SELECT id FROM campaigns WHERE status='Active') RETURNING id,receipt_status`,
      [params.receiptId],
      db,
    );
    check(result, "El aporte ya fue trasladado o no admite traslado.");
    await audit(db, user, "donation", result.id, "forwarded", {
      simulated: true,
    });
    return result;
  });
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
