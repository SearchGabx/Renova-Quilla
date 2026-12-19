import { StrKey } from "@stellar/stellar-sdk";
import QRCode from "qrcode";
import { z } from "zod";
import { audit, check, one, transaction } from "./db";
import { projects } from "./projects";
import { receipt, donations } from "./donations";
import { reviewQueue } from "./milestones";

export function wallet({ user, body }) {
  const address = z
    .string()
    .refine((value) => StrKey.isValidEd25519PublicKey(value))
    .parse(body.stellar_address);
  return one(
    "UPDATE users SET stellar_address=$1 WHERE id=$2 RETURNING stellar_address",
    [address, user.id],
  );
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
