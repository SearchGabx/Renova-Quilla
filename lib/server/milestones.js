import { createHash, randomBytes } from "node:crypto";
import { XMLBuilder } from "fast-xml-parser";
import { z } from "zod";
import { audit, check, one, rows, transaction } from "./db";
import { decrypt, encrypt } from "./private";
import { amount } from "./projects";

async function milestone(db, user, params) {
  const { campaignId, milestoneId } = params;
  const project = await one(
    "SELECT org_id,status FROM campaigns WHERE id=$1 FOR UPDATE",
    [campaignId],
    db,
  );
  check(
    user.role === "admin" || user.org_id === project.org_id,
    "Proyecto no encontrado.",
    404,
  );
  check(project.status === "Active", "El proyecto está cerrado.");
  return one(
    "SELECT * FROM milestones WHERE campaign_id=$1 AND id=$2 FOR UPDATE",
    [campaignId, milestoneId],
    db,
  );
}

async function changeStatus(db, user, item, status, reason = null) {
  await db.query("UPDATE milestones SET status=$1,reason_code=$2 WHERE id=$3", [
    status,
    reason,
    item.id,
  ]);
  await audit(db, user, "milestone", item.id, status, {
    simulated: true,
    reason,
  });
  return { status, simulated: true };
}

export function submit({ user, params, body }) {
  const { text } = z
    .object({
      text: z.string().trim().min(5).max(1500),
      privacy_checked: z.literal(true),
    })
    .parse(body);
  check(
    !/@|https?:|\d{6,}/i.test(text),
    "Retira datos personales o enlaces del soporte.",
    400,
  );
  return transaction(async (db) => {
    const item = await milestone(db, user, params);
    check(
      ["Pending", "Rejected"].includes(item.status),
      "El hito ya fue enviado.",
    );
    const nonce = randomBytes(32);
    const hash = createHash("sha256").update(text).update(nonce).digest("hex");
    await db.query(
      `INSERT INTO evidence_files(milestone_id,encrypted_file,mime_type,privacy_checked,private_nonce,sha256_hash)
      VALUES ($1,$2,'text/plain',true,$3,$4)`,
      [item.id, encrypt(text), nonce, hash],
    );
    return changeStatus(db, user, item, "Submitted");
  });
}

export async function evidence({ params }) {
  const file = await one(
    `SELECT encrypted_file,sha256_hash,private_nonce FROM evidence_files e
    JOIN milestones m ON e.milestone_id=m.id WHERE m.id=$1 AND m.campaign_id=$2
    ORDER BY uploaded_at DESC LIMIT 1`,
    [params.milestoneId, params.campaignId],
  );
  const text = decrypt(file.encrypted_file);
  check(
    createHash("sha256")
      .update(text)
      .update(file.private_nonce)
      .digest("hex") === file.sha256_hash,
    "Hash inconsistente.",
  );
  return { text, sha256_hash: file.sha256_hash };
}

export function approve({ user, params }) {
  return transaction(async (db) => {
    const item = await milestone(db, user, params);
    check(item.status === "Submitted", "Se necesita una entrega en revisión.");
    const { raised, released } = await one(
      "SELECT raised,released FROM project_balances WHERE id=$1",
      [params.campaignId],
      db,
    );
    check(
      raised >= released + item.amount_cop,
      "Saldo insuficiente para liberar este hito.",
    );
    const [doc] = await rows(
      "SELECT validation_status FROM invoice_xml WHERE milestone_id=$1 ORDER BY uploaded_at DESC LIMIT 1",
      [item.id],
      db,
    );
    check(
      doc?.validation_status === "valid",
      "Valida primero la cotización o factura.",
    );
    await changeStatus(db, user, item, "Approved");
    return changeStatus(db, user, item, "Released");
  });
}

export function reject({ user, params, body }) {
  const reason = z
    .string()
    .trim()
    .regex(/^[A-Za-z_]{3,40}$/)
    .parse(body.reason_code);
  return transaction(async (db) => {
    const item = await milestone(db, user, params);
    check(item.status === "Submitted", "Se necesita una entrega en revisión.");
    return changeStatus(db, user, item, "Rejected", reason);
  });
}

export function dispute({ user, params }) {
  return transaction(async (db) => {
    const item = await milestone(db, user, params);
    check(item.status === "Rejected", "Solo se puede disputar un rechazo.");
    return changeStatus(db, user, item, "Disputed", item.reason_code);
  });
}

export function invoice({ user, params, body }) {
  const data = z
    .object({
      doc_type: z.enum(["quote", "invoice"]),
      supplier_nit: z.string().regex(/^\d{6,12}$/),
      item: z.string().trim().min(2).max(150),
      total_cop: amount,
    })
    .parse(body);
  return transaction(async (db) => {
    const item = await milestone(db, user, params);
    check(
      ["Pending", "Rejected", "Submitted"].includes(item.status),
      "El hito está cerrado.",
    );
    check(
      data.total_cop <= item.amount_cop,
      "El total supera el presupuesto del hito.",
    );
    const xml = new XMLBuilder().build({
      support: {
        campaign_id: params.campaignId,
        milestone_id: item.id,
        ...data,
        subtotal: data.total_cop,
      },
    });
    const doc = await one(
      `INSERT INTO invoice_xml(milestone_id,doc_type,total_cop,encrypted_xml)
      VALUES ($1,$2,$3,$4) RETURNING id,validation_status`,
      [item.id, data.doc_type, data.total_cop, encrypt(xml)],
      db,
    );
    await audit(db, user, "invoice_xml", doc.id, "pending");
    return doc;
  });
}

export async function getInvoice({ user, params }) {
  const doc = await one(
    `SELECT i.id,encrypted_xml,validation_status FROM invoice_xml i JOIN milestones m ON m.id=i.milestone_id
    JOIN campaigns c ON m.campaign_id=c.id WHERE m.id=$1 AND c.id=$2 AND ($3 OR c.org_id=$4)
    ORDER BY i.uploaded_at DESC LIMIT 1`,
    [params.milestoneId, params.campaignId, user.role === "admin", user.org_id],
  );
  return {
    id: doc.id,
    xml: decrypt(doc.encrypted_xml),
    validation_status: doc.validation_status,
  };
}

export function reviewInvoice({ user, params, body }) {
  const status = z.enum(["valid", "rejected"]).parse(body.validation_status);
  return transaction(async (db) => {
    const item = await milestone(db, user, params);
    const [doc] = await rows(
      `UPDATE invoice_xml SET validation_status=$1 WHERE validation_status='pending'
      AND id=(SELECT id FROM invoice_xml WHERE milestone_id=$2 ORDER BY uploaded_at DESC LIMIT 1)
      AND id=$3 RETURNING id`,
      [status, item.id, z.uuid().parse(body.id)],
      db,
    );
    check(doc, "Recarga el soporte antes de revisar.");
    await audit(db, user, "invoice_xml", doc.id, status);
    return { validation_status: status };
  });
}

export const auditLog = () =>
  rows("SELECT * FROM audit_log ORDER BY created_at DESC");

export function reviewQueue(user) {
  return rows(
    `SELECT m.*,c.title AS project_name, i.id AS invoice_id, i.validation_status
    FROM milestones m JOIN campaigns c ON c.id=m.campaign_id LEFT JOIN LATERAL
    (SELECT id,validation_status FROM invoice_xml WHERE milestone_id=m.id ORDER BY uploaded_at DESC LIMIT 1) i ON true
    WHERE ($1 OR c.org_id=$2) ORDER BY c.title,m.position`,
    [user.role === "admin", user.org_id],
  );
}
