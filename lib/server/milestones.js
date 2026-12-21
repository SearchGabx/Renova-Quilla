import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { audit, check, one, rows, transaction } from "./db";
import { decrypt, decryptBytes, encrypt } from "./private";
import { signEvidenceUrl, verifyEvidenceUrl } from "./signed-url";
import {
  executeMilestoneApproveReleaseWorkflow,
  executeMilestoneDisputeWorkflow,
  executeMilestoneEvidenceOnChain,
} from "./stellar/index.js";
import {
  assertNoPii,
  buildSupportXml,
  detectImageType,
  lineItem,
  nit,
  parseSupportXml,
} from "./support";

async function milestoneContext(db, user, params) {
  const { campaignId, milestoneId } = params;
  const project = await one(
    `SELECT c.id, c.org_id, c.status, c.trustless_contract_id, c.escrow_status,
            u.stellar_address AS org_stellar_address
     FROM campaigns c
     JOIN organizations o ON o.id = c.org_id
     JOIN users u ON u.id = o.user_id
     WHERE c.id=$1 FOR UPDATE OF c`,
    [campaignId],
    db,
  );
  check(
    user.role === "admin" || user.org_id === project.org_id,
    "Proyecto no encontrado.",
    404,
  );
  check(project.status === "Active", "El proyecto está cerrado.");
  const item = await one(
    "SELECT * FROM milestones WHERE campaign_id=$1 AND id=$2 FOR UPDATE",
    [campaignId, milestoneId],
    db,
  );
  return { project, item };
}

async function milestone(db, user, params) {
  const { item } = await milestoneContext(db, user, params);
  return item;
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

const evidenceRequest = z
  .object({
    privacy_checked: z.literal(true),
    text: z.string().trim().min(5).max(20000).optional(),
    file: z
      .object({
        mime_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
        data: z
          .string()
          .regex(/^[A-Za-z0-9+/]+={0,2}$/)
          .max(2_500_000),
      })
      .optional(),
  })
  .refine((value) => (value.text ? !value.file : Boolean(value.file)), {
    message: "Adjunta un texto o un archivo de imagen, no ambos.",
  });

export function submit({ user, params, body }) {
  // Phase 2: Reconcile an already-prepared on-chain evidence submission intent
  if (body?.intent_id) {
    return transaction(async (db) => {
      const { project, item } = await milestoneContext(db, user, params);
      return executeMilestoneEvidenceOnChain(db, {
        user,
        campaign: project,
        milestoneItem: item,
        body,
      });
    });
  }

  // El XML ya guardado sirve como soporte cuando no se adjunta texto o foto.
  if (body?.invoice_id) {
    const { invoice_id } = z.strictObject({ invoice_id: z.uuid() }).parse(body);
    return transaction(async (db) => {
      const { project, item } = await milestoneContext(db, user, params);
      check(["Pending", "Rejected"].includes(item.status), "El hito ya fue enviado.");
      const [doc] = await rows(
        `SELECT id, validation_status, sha256_hash, encrypted_xml FROM invoice_xml
         WHERE milestone_id=$1 ORDER BY uploaded_at DESC LIMIT 1`,
        [item.id],
        db,
      );
      check(doc?.id === invoice_id, "Recarga el hito para enviar el último XML.");
      check(doc.validation_status !== "rejected", "Corrige primero el XML rechazado.");
      const hash = createHash("sha256").update(decrypt(doc.encrypted_xml)).digest("hex");
      check(!doc.sha256_hash || doc.sha256_hash === hash, "Hash inconsistente.");
      if (process.env.RENOVA_DEMO === "true" && !project.trustless_contract_id) {
        return changeStatus(db, user, item, "Submitted");
      }
      return executeMilestoneEvidenceOnChain(db, {
        user,
        campaign: project,
        milestoneItem: item,
        invoice: { id: doc.id, sha256_hash: hash },
      });
    });
  }

  const input = evidenceRequest.parse(body);
  const content = input.text
    ? Buffer.from(input.text, "utf8")
    : Buffer.from(input.file.data, "base64");
  const mimeType = input.text ? "text/plain" : input.file.mime_type;
  if (input.text) assertNoPii(input.text);
  else {
    check(
      content.length <= 2_000_000,
      "El archivo supera el tamaño permitido.",
      400,
    );
    check(
      detectImageType(content) === input.file.mime_type,
      "El archivo no coincide con el tipo declarado.",
      400,
    );
  }
  return transaction(async (db) => {
    const { project, item } = await milestoneContext(db, user, params);
    check(
      ["Pending", "Rejected"].includes(item.status),
      "El hito ya fue enviado.",
    );
    const nonce = randomBytes(32);
    const hash = createHash("sha256").update(content).update(nonce).digest("hex");
    const file = await one(
      `INSERT INTO evidence_files(milestone_id,encrypted_file,mime_type,privacy_checked,private_nonce,sha256_hash)
      VALUES ($1,$2,$3,true,$4,$5) RETURNING id, sha256_hash`,
      [item.id, encrypt(content), mimeType, nonce, hash],
      db,
    );

    const demoEnabled = process.env.RENOVA_DEMO === "true";
    if (demoEnabled && !project.trustless_contract_id && !body?.action) {
      const status = await changeStatus(db, user, item, "Submitted");
      return { ...status, id: file.id, sha256_hash: hash };
    }

    return executeMilestoneEvidenceOnChain(db, {
      user,
      campaign: project,
      milestoneItem: item,
      evidenceFile: file,
      body,
    });
  });
}

export async function evidence({ params }) {
  const file = await one(
    `SELECT e.id,e.sha256_hash,e.mime_type,e.uploaded_at FROM evidence_files e
    JOIN milestones m ON e.milestone_id=m.id WHERE m.id=$1 AND m.campaign_id=$2
    ORDER BY e.uploaded_at DESC LIMIT 1`,
    [params.milestoneId, params.campaignId],
  );
  return {
    id: file.id,
    sha256_hash: file.sha256_hash,
    mime_type: file.mime_type,
    uploaded_at: file.uploaded_at,
    url: `/api/v1/admin/evidence/${signEvidenceUrl(file.id)}`,
  };
}

export async function downloadEvidence({ params }) {
  const signed = verifyEvidenceUrl(params.token);
  check(signed, "El enlace caducó o no es válido.", 403);
  const file = await one(
    `SELECT encrypted_file,sha256_hash,private_nonce,mime_type
    FROM evidence_files WHERE id=$1`,
    [signed.id],
  );
  const content = decryptBytes(file.encrypted_file);
  check(
    createHash("sha256")
      .update(content)
      .update(file.private_nonce)
      .digest("hex") === file.sha256_hash,
    "Hash inconsistente.",
  );
  return {
    mime_type: file.mime_type,
    ...(file.mime_type.startsWith("image/")
      ? { data: content.toString("base64") }
      : { text: content.toString("utf8") }),
  };
}

export function approve({ user, params, body }) {
  return transaction(async (db) => {
    const { project, item } = await milestoneContext(db, user, params);
    let request = body;
    if (!body?.intent_id && project.trustless_contract_id) {
      // Una liberación enviada puede haber reducido ya el saldo del contrato.
      // Conciliarla antes de volver a comprobar la liquidez o pedir otra firma.
      const [pending] = await rows(
        `SELECT id, tx_hash FROM stellar_intents
         WHERE actor_id=$1 AND entity_type='milestone' AND entity_id=$2
           AND operation_type=$3 AND status='submitted'
         ORDER BY created_at DESC LIMIT 1`,
        [user.id, item.id, item.status === "Approved" ? "milestone_release" : "milestone_approve"],
        db,
      );
      if (pending) request = { intent_id: pending.id, tx_hash: pending.tx_hash };
    }
    return executeMilestoneApproveReleaseWorkflow(db, {
      user,
      campaign: project,
      milestoneItem: item,
      body: request,
    });
  });
}

export function reject({ user, params, body }) {
  const reason = z
    .string()
    .trim()
    .regex(/^[A-Za-z_]{3,40}$/)
    .parse(body.reason_code);
  return transaction(async (db) => {
    const { project, item } = await milestoneContext(db, user, params);
    check(item.status === "Submitted", "Se necesita una entrega en revisión.");
    const simulated =
      process.env.RENOVA_DEMO === "true" && !project.trustless_contract_id;
    await db.query("UPDATE milestones SET status='Rejected',reason_code=$1 WHERE id=$2", [
      reason,
      item.id,
    ]);
    await audit(db, user, "milestone", item.id, "Rejected", {
      simulated,
      reason,
      reason_code: reason,
    });
    return { status: "Rejected", reason_code: reason, simulated };
  });
}

export function dispute({ user, params, body }) {
  return transaction(async (db) => {
    const { project, item } = await milestoneContext(db, user, params);
    return executeMilestoneDisputeWorkflow(db, {
      user,
      campaign: project,
      milestoneItem: item,
      orgStellarAddress: project.org_stellar_address,
      body,
    });
  });
}

const invoiceRequest = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("generate"),
    doc_type: z.enum(["quote", "invoice"]),
    supplier_nit: nit,
    items: z.array(lineItem).min(1).max(50),
  }),
  z.object({
    mode: z.literal("upload"),
    xml: z.string().trim().min(1).max(100_000),
  }),
]);

export function invoice({ user, params, body }) {
  const input = invoiceRequest.parse(body);
  return transaction(async (db) => {
    const item = await milestone(db, user, params);
    check(
      ["Pending", "Rejected", "Submitted"].includes(item.status),
      "El hito está cerrado.",
    );
    const data =
      input.mode === "generate"
        ? {
            doc_type: input.doc_type,
            supplier_nit: input.supplier_nit,
            items: input.items,
            subtotal: input.items.reduce((sum, i) => sum + i.amount_cop, 0),
            total: input.items.reduce((sum, i) => sum + i.amount_cop, 0),
          }
        : parseSupportXml(input.xml, {
            campaignId: params.campaignId,
            milestoneId: params.milestoneId,
          });
    check(
      data.total <= item.amount_cop,
      "El total supera el presupuesto del hito.",
    );
    const xml = buildSupportXml({
      ...data,
      campaign_id: params.campaignId,
      milestone_id: item.id,
    });
    const hash = createHash("sha256").update(xml).digest("hex");
    const doc = await one(
      `INSERT INTO invoice_xml(milestone_id,doc_type,subtotal_cop,total_cop,encrypted_xml,sha256_hash)
      VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,validation_status`,
      [item.id, data.doc_type, data.subtotal, data.total, encrypt(xml), hash],
      db,
    );
    await audit(db, user, "invoice_xml", doc.id, "pending");
    return doc;
  });
}

export async function getInvoice({ user, params }) {
  const doc = await one(
    `SELECT i.id,encrypted_xml,validation_status,doc_type,subtotal_cop,total_cop,sha256_hash
    FROM invoice_xml i JOIN milestones m ON m.id=i.milestone_id
    JOIN campaigns c ON m.campaign_id=c.id WHERE m.id=$1 AND c.id=$2 AND ($3 OR c.org_id=$4)
    ORDER BY i.uploaded_at DESC LIMIT 1`,
    [params.milestoneId, params.campaignId, user.role === "admin", user.org_id],
  );
  const xml = decrypt(doc.encrypted_xml);
  if (doc.sha256_hash)
    check(
      createHash("sha256").update(xml).digest("hex") === doc.sha256_hash,
      "Hash inconsistente.",
    );
  return {
    id: doc.id,
    doc_type: doc.doc_type,
    subtotal: doc.subtotal_cop,
    total: doc.total_cop,
    validation_status: doc.validation_status,
    xml,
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

export const auditLog = ({ db } = {}) =>
  rows("SELECT * FROM audit_log ORDER BY created_at DESC, id DESC", [], db);

export function reviewQueue(user, db) {
  return rows(
    `SELECT m.*,c.title AS project_name, c.status AS campaign_status,
            c.trustless_contract_id IS NOT NULL AS has_contract,
            c.raised - c.released AS available_cop, i.id AS invoice_id, i.validation_status,
            i.doc_type AS invoice_type, i.total_cop AS invoice_total_cop
    FROM milestones m JOIN project_balances c ON c.id=m.campaign_id LEFT JOIN LATERAL
    (SELECT id,validation_status,doc_type,total_cop FROM invoice_xml
     WHERE milestone_id=m.id ORDER BY uploaded_at DESC LIMIT 1) i ON true
    WHERE ($1 OR c.org_id=$2) ORDER BY c.title,m.position`,
    [user.role === "admin", user.org_id],
    db,
  );
}
