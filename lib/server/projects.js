import { z } from "zod";
import { audit, check, one, rows, transaction } from "./db.js";
import {
  executeCreateProjectEscrow,
  executeCredentialTransition,
  readOrganizationCredential,
  readProjectEscrowState,
  explorerTxUrl,
} from "./stellar/index.js";

/*
  Proyecciones públicas: lista cerrada de columnas. Nunca exponen donantes, identidades, evidencias, XML ni
  wallets. Los hashes solo salen cuando hay una transacción confirmada en Testnet (la demo los deja vacíos).
*/
function txLink(hash) {
  if (!hash) return null;
  try {
    return explorerTxUrl(hash);
  } catch {
    return null;
  }
}

const withCredentialLink = (org) => ({
  ...org,
  credential_tx_url: txLink(org.credential_tx_hash),
});

const PUBLIC_ORG = `o.id, o.name, o.credential_status, o.credential_tx_hash,
  (SELECT count(*)::integer FROM campaigns c
   WHERE c.org_id=o.id AND c.status <> 'Cancelled' AND c.escrow_status <> 'pending') AS project_count`;

export const organizations = async () =>
  (
    await rows(`SELECT ${PUBLIC_ORG} FROM organizations o
    WHERE o.credential_status <> 'None' ORDER BY o.name`)
  ).map(withCredentialLink);

export const organization = async ({ params }) =>
  withCredentialLink(
    await one(
      `SELECT ${PUBLIC_ORG} FROM organizations o
      WHERE o.id=$1 AND o.credential_status <> 'None'`,
      [params.orgId],
    ),
  );
export async function credential({ params }) {
  const org = await one(
    `SELECT o.id, o.credential_status, o.credential_tx_hash,
            o.credential_contract_id, o.credential_updated_at,
            u.stellar_address AS org_stellar_address
     FROM organizations o
     JOIN users u ON u.id = o.user_id
     WHERE o.id=$1`,
    [params.orgId],
  );
  return readOrganizationCredential(org);
}

const PUBLIC_PROJECT = `pb.id, pb.org_id, pb.organization, pb.title, pb.category, pb.public_summary,
  pb.goal_cop, pb.status, pb.raised, pb.released, (pb.raised - pb.released) AS balance,
  o.credential_status, c.trustless_contract_id, c.deploy_tx_hash, c.escrow_status`;
const PUBLIC_FROM = `FROM project_balances pb
  JOIN campaigns c ON c.id = pb.id
  JOIN organizations o ON o.id = pb.org_id
  WHERE c.escrow_status <> 'pending'`;

const withProjectLinks = (p) => ({
  ...p,
  deploy_tx_url: txLink(p.deploy_tx_hash),
});

export const projects = async () =>
  (
    await rows(
      `SELECT ${PUBLIC_PROJECT} ${PUBLIC_FROM} AND pb.status <> 'Cancelled'
       ORDER BY pb.title`,
    )
  ).map(withProjectLinks);

// El detalle sí muestra campañas canceladas (con su estado), pero nunca las que esperan el despliegue del escrow.
export async function project({ params }) {
  const campaign = await one(`SELECT ${PUBLIC_PROJECT} ${PUBLIC_FROM} AND pb.id=$1`, [
    params.campaignId,
  ]);
  const milestones = await rows(
    `SELECT id,title,amount_cop,status,release_tx_hash,
    (SELECT sha256_hash FROM evidence_files WHERE milestone_id=m.id ORDER BY uploaded_at DESC LIMIT 1) AS evidence_hash
    FROM milestones m WHERE campaign_id=$1 ORDER BY position`,
    [campaign.id],
  );
  return {
    ...withProjectLinks(campaign),
    // `locked` se conserva por compatibilidad con las vistas del donante
    locked: campaign.balance,
    milestones: milestones.map((m) => ({
      ...m,
      release_tx_url: txLink(m.release_tx_hash),
    })),
  };
}

function requireOwner(user, orgId) {
  check(
    user.role === "admin" || user.org_id === orgId,
    "Organización no encontrada.",
    404,
  );
}

export function ownProjects({ user, params }) {
  requireOwner(user, params.orgId);
  return rows("SELECT * FROM project_balances WHERE org_id=$1 ORDER BY title", [
    params.orgId,
  ]);
}

const moduleKeys = ["marketing", "proyectos", "contabilidad"];
const folioPrefix = {
  marketing: "MKT",
  proyectos: "PRY",
  contabilidad: "CON",
};

function requireModuleKey(moduleKey) {
  check(moduleKeys.includes(moduleKey), "Módulo desconocido.", 400);
}

async function ensureCertificateSchema(db) {
  const [{ ready }] = await rows(
    `SELECT
       to_regclass('course_certificate_seq') IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'module_progress'
           AND column_name = 'certificate_folio'
       ) AS ready`,
    [],
    db,
  );
  if (ready) return true;
  await db.query("SAVEPOINT certificate_schema");
  try {
    await db.query("CREATE SEQUENCE IF NOT EXISTS course_certificate_seq");
    await db.query(
      "ALTER TABLE module_progress DROP CONSTRAINT IF EXISTS module_progress_status_check",
    );
    await db.query(
      `ALTER TABLE module_progress
         ADD COLUMN IF NOT EXISTS certificate_folio text UNIQUE,
         ADD COLUMN IF NOT EXISTS certificate_issued_at timestamptz,
         ADD COLUMN IF NOT EXISTS rejection_reason text`,
    );
    await db.query(
      `ALTER TABLE module_progress
         ADD CONSTRAINT module_progress_status_check
         CHECK (status IN ('pending', 'completed', 'approved', 'rejected'))`,
    );
    await db.query("RELEASE SAVEPOINT certificate_schema");
    return true;
  } catch {
    await db.query("ROLLBACK TO SAVEPOINT certificate_schema");
    return false;
  }
}

async function nextCertificateFolio(db, moduleKey) {
  const [{ n }] = await rows(
    "SELECT nextval('course_certificate_seq') AS n",
    [],
    db,
  );
  return (
    "RNV-" +
    folioPrefix[moduleKey] +
    "-" +
    new Date().getFullYear() +
    "-" +
    String(n).padStart(4, "0")
  );
}

export function modules({ user, params }) {
  requireOwner(user, params.orgId);
  return rows(
    "SELECT * FROM module_progress WHERE org_id=$1 ORDER BY module_key",
    [params.orgId],
  );
}

export function reviewModule({ user, params }) {
  requireOwner(user, params.orgId);
  requireModuleKey(params.moduleKey);
  if (user.role === "admin") return approveModule({ user, params });
  return completeModule({ user, params });
}

export function completeModule({ user, params }) {
  requireOwner(user, params.orgId);
  requireModuleKey(params.moduleKey);
  check(user.role === "org", "Acceso denegado.", 403);
  return transaction(async (db) => {
    const hasCertificateSchema = await ensureCertificateSchema(db);
    const current = await one(
      `SELECT * FROM module_progress
       WHERE org_id=$1 AND module_key=$2 FOR UPDATE`,
      [params.orgId, params.moduleKey],
      db,
    );
    check(
      current.status !== "approved",
      "El módulo no está disponible para esta acción.",
    );
    let item;
    if (hasCertificateSchema) {
      const keepExistingFolio =
        current.status === "completed" && Boolean(current.certificate_folio);
      const folio = keepExistingFolio
        ? current.certificate_folio
        : await nextCertificateFolio(db, params.moduleKey);
      item = await one(
        `UPDATE module_progress SET
           status='approved',
           certificate_folio=$3,
           certificate_issued_at=CASE
             WHEN $4::boolean THEN COALESCE(certificate_issued_at, now())
             ELSE now()
           END,
           completed_at=COALESCE(completed_at, now()),
           reviewed_at=now(),
           rejection_reason=NULL
         WHERE id=$1 AND org_id=$2
         RETURNING *`,
        [current.id, params.orgId, folio, keepExistingFolio],
        db,
      );
    } else {
      item = await one(
        `UPDATE module_progress SET
           status='approved',
           completed_at=COALESCE(completed_at, now()),
           reviewed_at=now()
         WHERE id=$1 AND org_id=$2
         RETURNING *`,
        [current.id, params.orgId],
        db,
      );
    }
    await audit(db, user, "module", item.id, item.status, {
      module: item.module_key,
      note: "Curso terminado y aceptado",
      ...(item.certificate_folio
        ? { certificate_folio: item.certificate_folio }
        : {}),
    });
    return item;
  });
}

export function approveModule({ user, params }) {
  requireOwner(user, params.orgId);
  requireModuleKey(params.moduleKey);
  check(user.role === "admin", "Acceso denegado.", 403);
  return transaction(async (db) => {
    const hasCertificateSchema = await ensureCertificateSchema(db);
    const [item] = await rows(
      hasCertificateSchema
        ? `UPDATE module_progress SET
             status='approved',
             reviewed_at=now(),
             rejection_reason=NULL
           WHERE org_id=$1 AND module_key=$2 AND status='completed'
           RETURNING *`
        : `UPDATE module_progress SET
             status='approved',
             reviewed_at=now()
           WHERE org_id=$1 AND module_key=$2 AND status='completed'
           RETURNING *`,
      [params.orgId, params.moduleKey],
      db,
    );
    check(item, "El módulo no está disponible para esta acción.");
    await audit(db, user, "module", item.id, item.status, {
      module: item.module_key,
      note: "Certificado aceptado",
      ...(item.certificate_folio
        ? { certificate_folio: item.certificate_folio }
        : {}),
    });
    return item;
  });
}

export function rejectModule({ user, params, body }) {
  requireOwner(user, params.orgId);
  requireModuleKey(params.moduleKey);
  check(user.role === "admin", "Acceso denegado.", 403);
  const reason = z
    .string()
    .trim()
    .max(240)
    .optional()
    .parse(body?.reason || undefined);
  return transaction(async (db) => {
    await ensureCertificateSchema(db);
    const [item] = await rows(
      `UPDATE module_progress SET
         status='rejected',
         reviewed_at=now(),
         rejection_reason=$3
       WHERE org_id=$1 AND module_key=$2 AND status='completed'
       RETURNING *`,
      [params.orgId, params.moduleKey, reason ?? null],
      db,
    );
    check(item, "El módulo no está disponible para esta acción.");
    await audit(db, user, "module", item.id, item.status, {
      module: item.module_key,
      note: "Certificado rechazado",
      ...(item.certificate_folio
        ? { certificate_folio: item.certificate_folio }
        : {}),
    });
    return item;
  });
}

export function projectEscrow({ params }) {
  return readProjectEscrowState(undefined, { campaignId: params.campaignId });
}

export function changeCredential({ user, params, body }, status) {
  return transaction((db) =>
    executeCredentialTransition(db, {
      user,
      orgId: params.orgId,
      targetStatus: status,
      body,
    }),
  );
}
export const grant = (ctx) => changeCredential(ctx, "Active");
export const revoke = (ctx) => changeCredential(ctx, "Revoked");

export const amount = z.number().int().positive().max(2_000_000_000);

export function createProject({ user, params, body }) {
  return transaction((db) =>
    executeCreateProjectEscrow(db, {
      user,
      campaignId: params?.campaignId,
      body,
    }),
  );
}
