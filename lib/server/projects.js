import { z } from "zod";
import { audit, check, one, rows, transaction } from "./db";
import {
  executeCreateProjectEscrow,
  executeCredentialTransition,
  readOrganizationCredential,
  readProjectEscrowState,
} from "./stellar/index.js";

export const organizations = () =>
  rows(`SELECT id,name,credential_status FROM organizations
  WHERE credential_status <> 'None' ORDER BY name`);
export const organization = ({ params }) =>
  one(
    `SELECT id,name,credential_status FROM organizations
  WHERE id=$1 AND credential_status <> 'None'`,
    [params.orgId],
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

export const projects = () =>
  rows(
    `SELECT pb.* FROM project_balances pb
     JOIN campaigns c ON c.id = pb.id
     WHERE pb.status <> 'Cancelled' AND c.escrow_status <> 'pending'
     ORDER BY pb.title`,
  );
export async function project({ params }) {
  const campaign = await one("SELECT * FROM project_balances WHERE id=$1", [
    params.campaignId,
  ]);
  const milestones = await rows(
    `SELECT id,title,amount_cop,status,release_tx_hash,
    (SELECT sha256_hash FROM evidence_files WHERE milestone_id=m.id ORDER BY uploaded_at DESC LIMIT 1) AS evidence_hash
    FROM milestones m WHERE campaign_id=$1 ORDER BY position`,
    [campaign.id],
  );
  return {
    ...campaign,
    locked: campaign.raised - campaign.released,
    milestones,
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

export function modules({ user, params }) {
  requireOwner(user, params.orgId);
  return rows(
    "SELECT * FROM module_progress WHERE org_id=$1 ORDER BY module_key",
    [params.orgId],
  );
}

export function reviewModule({ user, params, body }) {
  requireOwner(user, params.orgId);
  const approve = user.role === "admin";
  check(
    moduleKeys.includes(params.moduleKey),
    "Módulo desconocido.",
    400,
  );
  const deliverable = approve
    ? null
    : z.string().trim().min(3).max(2000).parse(body.mock_deliverable);
  return transaction(async (db) => {
    const [item] = await rows(
      `UPDATE module_progress SET status=$3,
      mock_deliverable=COALESCE($4,mock_deliverable),
      completed_at=COALESCE(completed_at,now()),
      reviewed_at=CASE WHEN $3='approved' THEN now() END
      WHERE org_id=$1 AND module_key=$2 AND status=$5 RETURNING *`,
      [
        params.orgId,
        params.moduleKey,
        approve ? "approved" : "completed",
        deliverable,
        approve ? "completed" : "pending",
      ],
      db,
    );
    check(item, "El módulo no está disponible para esta acción.");
    await audit(db, user, "module", item.id, item.status, {
      module: item.module_key,
      note: approve ? "Entrega aprobada" : "Entrega completada",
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

export function createProject({ user, body }) {
  return transaction((db) =>
    executeCreateProjectEscrow(db, {
      user,
      body,
    }),
  );
}
