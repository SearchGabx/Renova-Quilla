import { demo, rows } from "@/lib/server/db";
import { modules, projects, projectEscrow } from "@/lib/server/projects";
import {
  auditLog,
  reviewQueue,
  evidence,
  getInvoice,
} from "@/lib/server/milestones";
import { donations, receipt } from "@/lib/server/donations";
import { cop } from "@/lib/navigation";
import { courses } from "./organization";
import { statusName } from "../shared";
import Text from "@quilla-design/ui/Text";
import { CredentialAction, ModuleApprove } from "./credentials";
import {
  CancelCampaign,
  EvidenceViewer,
  MilestoneDecision,
  TreasuryFilters,
  XmlReview,
} from "./admin-review";
import { Figures, TxLink } from "../cards";

function EmptyState({ children }) {
  return (
    <div className="panel">
      <Text variant="body-md" tone="muted">
        {children}
      </Text>
    </div>
  );
}

async function OrganizationReview({ org, user }) {
  const list = await modules({ user, params: { orgId: org.id } });
  const base = "/admin/orgs/" + org.id;
  const active = org.credential_status === "Active";
  const approved = list.filter((m) => m.status === "approved").length;
  const delivered = list.filter((m) => m.status === "completed").length;
  return (
    <section className="panel stack">
      <Text as="h2" variant="headline-sm">
        {org.name}
      </Text>
      <Text variant="body-md">
        Credencial RENOVA · {statusName(org.credential_status)}
      </Text>
      <Text variant="body-md">
        {approved} de 3 cursos aprobados
        {delivered
          ? " · " + delivered + " entregado" + (delivered === 1 ? "" : "s")
          : ""}
      </Text>
      <Text variant="body-md" tone="muted">
        Wallet de la organización · {org.stellar_address ?? "Sin vincular"}
      </Text>
      {list.map((m) => (
        <div className="row" key={m.id}>
          <div>
            <Text variant="title-sm">
              {courses[m.module_key][0]} ·{" "}
              {m.status === "completed"
                ? "Entregado · pendiente de aprobación"
                : m.status === "approved"
                  ? "Aprobado"
                  : "Pendiente"}
            </Text>
            <Text variant="body-md" tone="muted">
              {m.mock_deliverable ?? "Sin entrega todavía."}
            </Text>
          </div>
          {m.status === "completed" && (
            <ModuleApprove
              courseName={courses[m.module_key][0]}
              path={base + "/modules/" + m.module_key + "/approve"}
            />
          )}
        </div>
      ))}
      <CredentialAction
        path={base + "/credential/" + (active ? "revoke" : "grant")}
        active={active}
        approvedCount={approved}
        adminWallet={user.stellar_address}
        orgWallet={org.stellar_address}
        demo={demo}
      />
    </section>
  );
}

async function Review({ user, item }) {
  const params = { campaignId: item.campaign_id, milestoneId: item.id };
  const path = "/admin/projects/" + item.campaign_id + "/milestones/" + item.id;
  const doc = item.invoice_id ? await getInvoice({ user, params }) : null;
  const file = item.status === "Submitted" ? await evidence({ params }) : null;
  const escrow = await projectEscrow({
    params: { campaignId: item.campaign_id },
  });
  const liquidity = escrow.escrow.liquidity;
  const fundedEnough =
    liquidity.raised_cop >= liquidity.released_cop + item.amount_cop;
  const canApprove =
    item.status === "Submitted" &&
    doc?.validation_status === "valid" &&
    fundedEnough;
  const approveHint = !doc
    ? "Falta el XML de cotización o factura."
    : doc.validation_status !== "valid"
      ? "Valida primero el XML."
      : !fundedEnough
        ? "Saldo insuficiente para liberar este hito."
        : "";

  return (
    <section className="panel stack">
      <Text as="h3" variant="title-md">
        {item.project_name} · {item.title}
      </Text>
      <Text variant="body-md">
        {cop(item.amount_cop)} · {statusName(item.status)}
      </Text>
      <Figures
        item={{
          goal_cop: liquidity.goal_cop,
          raised: liquidity.raised_cop,
          released: liquidity.released_cop,
          balance: liquidity.locked_cop,
        }}
      />
      <Text variant="body-md" tone="muted">
        Liquidez disponible para liberar ·{" "}
        {cop(liquidity.available_to_release_cop)} · pendiente en fundación ·{" "}
        {cop(liquidity.pending_foundation_cop)}
      </Text>
      <Text variant="body-md" tone="muted">
        Aprobación y liberación usan firmas separadas en Testnet. En la demo
        local ambas quedan simuladas.
      </Text>
      {doc && (
        <XmlReview
          path={path + "/invoice-xml"}
          doc={doc}
          project={item.project_name}
          milestone={item.title}
        />
      )}
      {file && (
        <EvidenceViewer
          url={file.url}
          mimeType={file.mime_type}
          hash={file.sha256_hash}
        />
      )}
      {item.status === "Submitted" && (
        <MilestoneDecision
          approvePath={path + "/approve"}
          rejectPath={path + "/reject"}
          canApprove={canApprove}
          approveHint={approveHint}
        />
      )}
    </section>
  );
}

export default async function Admin({ user, page }) {
  if (page === "organizations") {
    const list = await rows(
      `SELECT o.id,o.name,o.credential_status,u.stellar_address
       FROM organizations o
       JOIN users u ON u.id = o.user_id
       ORDER BY o.name`,
    );
    return list.length ? (
      list.map((org) => (
        <OrganizationReview key={org.id} org={org} user={user} />
      ))
    ) : (
      <EmptyState>Sin organizaciones registradas.</EmptyState>
    );
  }
  if (page === "milestones") {
    const queue = (await reviewQueue(user)).filter(
      (m) => m.invoice_id || m.status !== "Pending",
    );
    return queue.length ? (
      queue.map((item) => <Review key={item.id} item={item} user={user} />)
    ) : (
      <EmptyState>No hay entregas para revisar.</EmptyState>
    );
  }
  if (page === "treasury") {
    const payments = await donations({ user });
    const list = await projects();
    const detailed = await Promise.all(
      payments.map(async (item) => {
        if (item.donation_channel !== "ViaFoundation") return item;
        const full = await receipt({ user, params: { receiptId: item.id } });
        return { ...item, identity: full.identity };
      }),
    );
    const campaignRows = await Promise.all(
      list.map(async (campaign) => {
        const escrow = await projectEscrow({
          params: { campaignId: campaign.id },
        });
        const hasPayments = payments.some((d) => d.campaign_id === campaign.id);
        return { campaign, escrow, hasPayments };
      }),
    );
    return (
      <>
        <Text as="h2" variant="headline-sm">
          Aportes
        </Text>
        {!detailed.length && <EmptyState>Aún no hay aportes.</EmptyState>}
        {detailed.length > 0 && (
          <TreasuryFilters payments={detailed} campaigns={list} />
        )}
        <Text as="h2" variant="headline-sm">
          Campañas
        </Text>
        {campaignRows.map(({ campaign, escrow, hasPayments }) => {
          const liquidity = escrow.escrow.liquidity;
          const cancelBlocked =
            campaign.status !== "Active" || (demo && hasPayments);
          const hint =
            campaign.status !== "Active"
              ? "La campaña ya está cerrada."
              : demo && hasPayments
                ? "La demo solo cancela proyectos sin aportes. El reembolso con saldo queda para Testnet."
                : "";
          return (
            <div key={campaign.id} className="panel stack">
              <Text variant="title-sm">
                {campaign.title} · {statusName(campaign.status)}
              </Text>
              <Figures item={campaign} />
              <Text variant="body-md" tone="muted">
                Escrow · {escrow.escrow.escrow_status} · saldo bloqueado{" "}
                {cop(liquidity.locked_cop)} · pendiente en fundación{" "}
                {cop(liquidity.pending_foundation_cop)}
              </Text>
              {(escrow.escrow.deploy_explorer_url ||
                escrow.escrow.cancel_explorer_url) && (
                <div className="flex flex-wrap items-center gap-group">
                  {escrow.escrow.deploy_explorer_url && (
                    <TxLink
                      href={escrow.escrow.deploy_explorer_url}
                      label="Ver despliegue"
                      qrLabel={"Despliegue · " + campaign.title}
                    />
                  )}
                  {escrow.escrow.cancel_explorer_url && (
                    <TxLink
                      href={escrow.escrow.cancel_explorer_url}
                      label="Ver cancelación"
                      qrLabel={"Cancelación · " + campaign.title}
                    />
                  )}
                </div>
              )}
              {escrow.escrow.refund_policy && (
                <Text variant="body-md">
                  Reembolso · {escrow.escrow.refund_policy}
                </Text>
              )}
              <CancelCampaign
                path={"/projects/" + campaign.id + "/cancel"}
                disabled={cancelBlocked}
                hint={hint}
                demo={demo}
              />
            </div>
          );
        })}
      </>
    );
  }
  const entries = await auditLog();
  return (
    <>
      <Text variant="body-md" tone="muted">
        El informe privado es solo para la fundación. No incluye evidencias ni
        XML en las vistas públicas.
      </Text>
      <a className="inline-link" href="/api/v1/admin/reports/private.pdf">
        Informe privado imprimible
      </a>
      {!entries.length && <EmptyState>Sin eventos registrados.</EmptyState>}
      {entries.map((e) => (
        <div key={e.id} className="row panel">
          <Text variant="title-sm">
            {e.entity_type} · {e.action}
          </Text>
          <Text variant="body-md">
            {e.actor_role} · {e.actor_id}
          </Text>
          <time>
            {e.created_at.toLocaleString("es-CO", {
              timeZone: "America/Bogota",
            })}
          </time>
        </div>
      ))}
    </>
  );
}
