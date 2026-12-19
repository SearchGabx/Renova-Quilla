import { z } from "zod";
import { audit, check, one, rows, transaction } from "./db";

export const organizations = () =>
  rows(`SELECT id,name,credential_status FROM organizations
  WHERE credential_status <> 'None' ORDER BY name`);
export const organization = ({ params }) =>
  one(
    `SELECT id,name,credential_status FROM organizations
  WHERE id=$1 AND credential_status <> 'None'`,
    [params.orgId],
  );
export const credential = ({ params }) =>
  one("SELECT credential_status FROM organizations WHERE id=$1", [
    params.orgId,
  ]);

export const projects = () =>
  rows(
    "SELECT * FROM project_balances WHERE status <> 'Cancelled' ORDER BY title",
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

export function changeCredential({ user, params }, status) {
  return transaction(async (db) => {
    const org = await one(
      "SELECT * FROM organizations WHERE id=$1 FOR UPDATE",
      [params.orgId],
      db,
    );
    if (status === "Active") {
      const courses = await rows(
        "SELECT id FROM module_progress WHERE org_id=$1 AND status='approved'",
        [org.id],
        db,
      );
      check(
        courses.length === 3 && org.credential_status !== "Active",
        "Se requieren tres cursos aprobados y una credencial inactiva.",
      );
    } else
      check(
        org.credential_status === "Active",
        "La credencial debe estar activa.",
      );
    await db.query(
      "UPDATE organizations SET credential_status=$1 WHERE id=$2",
      [status, org.id],
    );
    await audit(db, user, "credential", org.id, status, { simulated: true });
    return { credential_status: status, simulated: true };
  });
}
export const grant = (ctx) => changeCredential(ctx, "Active");
export const revoke = (ctx) => changeCredential(ctx, "Revoked");

export const amount = z.number().int().positive().max(2_000_000_000);
const title = z.string().trim().min(3).max(100);
const plan = z.object({
  title,
  category: title,
  public_summary: z.string().trim().min(10).max(500),
  goal_cop: amount,
  milestones: z
    .array(z.object({ title, amount_cop: amount }))
    .min(1)
    .max(20),
});

export function createProject({ user, body }) {
  const data = plan.parse(body);
  check(
    data.milestones.reduce((sum, item) => sum + item.amount_cop, 0) ===
      data.goal_cop,
    "Los hitos deben sumar la meta.",
    400,
  );
  return transaction(async (db) => {
    const org = await one(
      "SELECT credential_status FROM organizations WHERE id=$1 FOR UPDATE",
      [user.org_id],
      db,
    );
    check(
      org.credential_status === "Active",
      "Necesitas una credencial activa.",
      403,
    );
    const campaign = await one(
      `INSERT INTO campaigns(org_id,title,category,public_summary,goal_cop)
      VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [
        user.org_id,
        data.title,
        data.category,
        data.public_summary,
        data.goal_cop,
      ],
      db,
    );
    for (const [i, item] of data.milestones.entries()) {
      await db.query(
        "INSERT INTO milestones(campaign_id,position,title,amount_cop) VALUES ($1,$2,$3,$4)",
        [campaign.id, i + 1, item.title, item.amount_cop],
      );
    }
    await audit(db, user, "campaign", campaign.id, "created", {
      simulated: true,
    });
    return campaign;
  });
}
