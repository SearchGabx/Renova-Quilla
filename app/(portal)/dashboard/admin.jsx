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
import { privateReportData } from "@/lib/server/extras";
import PrivateReport from "./private-report";

const channelLabel = {
  DirectToOrg: "Directo al proyecto",
  ViaFoundation: "A través de Reciclando Sonrisas",
};

// Solo datos ya rotulados y serializables para el informe imprimible (cliente).
async function reportProps(user) {
  const { payments, items, balances, logs, totals } = await privateReportData({
    user,
  });
  return {
    generatedAt: new Date().toISOString(),
    totals,
    balances: balances.map((p) => ({
      title: p.title,
      goal_cop: Number(p.goal_cop),
      raised: Number(p.raised),
      released: Number(p.released),
    })),
    items: items.map((m) => ({
      title: m.title,
      project_name: m.project_name,
      status: statusName(m.status),
      amount_cop: Number(m.amount_cop),
      invoice: m.invoice_id
        ? {
            type: m.invoice_type === "invoice" ? "Factura" : "Cotización",
            validation: statusName(m.validation_status),
            total: Number(m.invoice_total_cop),
          }
        : null,
    })),
    payments: payments.map((d) => ({
      title: d.title,
      channel: channelLabel[d.donation_channel] ?? d.donation_channel,
      via: d.donation_channel === "ViaFoundation",
      status: statusName(d.receipt_status),
      amount_cop: Number(d.amount_cop),
      fiscal: d.tax_eligible
        ? d.tax_validated
          ? "Fiscal validado"
          : "Fiscal pendiente"
        : "Sin certificado fiscal",
      stellar_tx_hash: d.stellar_tx_hash ?? null,
      funding_tx_hash: d.funding_tx_hash ?? null,
    })),
    logTotal: logs.length,
    logs: logs.slice(0, 40).map((l) => ({
      entity_type: l.entity_type,
      entity_id: String(l.entity_id),
      action: l.action,
      actor_role: l.actor_role,
      created_at: l.created_at.toISOString(),
    })),
  };
}

function StatusPill({ children }) {
  return <span className="receipt-status">{children}</span>;
}

// El panel ya muestra el título de la sección; aquí va solo el texto de apoyo
// o, en tesorería, el subtítulo de cada bloque.
function SectionHeading({ title, children }) {
  return (
    <header className="section-heading">
      {title && <h2 className="type-title-lg">{title}</h2>}
      {children && (
        <Text variant="body-md" tone="muted">
          {children}
        </Text>
      )}
    </header>
  );
}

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
    <li className="record">
      <div className="record-head">
        <div className="record-title">
          <h3 className="type-title-lg">{org.name}</h3>
          <Text variant="body-md" tone="muted">
            {approved} de 3 cursos aprobados
            {delivered
              ? " · " + delivered + " entregado" + (delivered === 1 ? "" : "s")
              : ""}{" "}
            · Wallet {org.stellar_address ? "vinculada" : "sin vincular"}
          </Text>
        </div>
        <StatusPill>
          Credencial · {statusName(org.credential_status)}
        </StatusPill>
      </div>
      {org.stellar_address && (
        <Text variant="body-sm" tone="muted" className="break-all">
          {org.stellar_address}
        </Text>
      )}
      <ol className="milestones" role="list">
        {list.map((m) => (
          <li className="milestone-row" key={m.id}>
            <h4 className="type-title-sm">{courses[m.module_key][0]}</h4>
            <span />
            <StatusPill>
              {m.status === "completed"
                ? "Por aprobar"
                : m.status === "approved"
                  ? "Aprobado"
                  : "Pendiente"}
            </StatusPill>
            <div className="milestone-detail row">
              <Text variant="body-md" tone="muted">
                {m.mock_deliverable ?? "Sin entrega todavía."}
              </Text>
              {m.status === "completed" && (
                <ModuleApprove
                  courseName={courses[m.module_key][0]}
                  path={base + "/modules/" + m.module_key + "/approve"}
                />
              )}
            </div>
          </li>
        ))}
      </ol>
      <CredentialAction
        path={base + "/credential/" + (active ? "revoke" : "grant")}
        active={active}
        approvedCount={approved}
        adminWallet={user.stellar_address}
        orgWallet={org.stellar_address}
        demo={demo}
      />
    </li>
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
    <li className="record">
      <div className="record-head">
        <div className="record-title">
          <Text variant="label-md" tone="muted">
            {item.project_name}
          </Text>
          <h3 className="type-title-lg">{item.title}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-group">
          <span className="type-title-md tabular-nums">
            {cop(item.amount_cop)}
          </span>
          <StatusPill>{statusName(item.status)}</StatusPill>
        </div>
      </div>
      <Figures
        item={{
          goal_cop: liquidity.goal_cop,
          raised: liquidity.raised_cop,
          released: liquidity.released_cop,
          balance: liquidity.locked_cop,
        }}
      />
      <Text variant="body-md" tone="muted">
        Disponible para liberar ·{" "}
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
    </li>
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
    return (
      <div className="grid gap-card">
        <SectionHeading>
          Aprueba cursos y emite o revoca la credencial RENOVA.
        </SectionHeading>
        {list.length ? (
          <ul className="record-list" role="list">
            {list.map((org) => (
              <OrganizationReview key={org.id} org={org} user={user} />
            ))}
          </ul>
        ) : (
          <EmptyState>Sin organizaciones registradas.</EmptyState>
        )}
      </div>
    );
  }
  if (page === "milestones") {
    const queue = (await reviewQueue(user)).filter(
      (m) => m.invoice_id || m.status !== "Pending",
    );
    return (
      <div className="grid gap-card">
        <SectionHeading>
          Valida el XML, revisa la evidencia y decide cada hito.
        </SectionHeading>
        {queue.length ? (
          <ul className="record-list" role="list">
            {queue.map((item) => (
              <Review key={item.id} item={item} user={user} />
            ))}
          </ul>
        ) : (
          <EmptyState>No hay entregas para revisar.</EmptyState>
        )}
      </div>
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
      <div className="grid gap-page">
        <section className="grid gap-card">
          <SectionHeading title="Aportes">
            Recibidos por la fundación o protegidos en escrow.
          </SectionHeading>
          {!detailed.length && <EmptyState>Aún no hay aportes.</EmptyState>}
          {detailed.length > 0 && (
            <TreasuryFilters payments={detailed} campaigns={list} />
          )}
        </section>
        <section className="grid gap-card">
          <SectionHeading title="Campañas">
            Saldo de cada escrow y cancelación de campañas activas.
          </SectionHeading>
          <ul className="record-list" role="list">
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
            <li key={campaign.id} className="record">
              <div className="record-head">
                <h3 className="type-title-lg">{campaign.title}</h3>
                <StatusPill>{statusName(campaign.status)}</StatusPill>
              </div>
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
            </li>
          );
        })}
          </ul>
        </section>
      </div>
    );
  }
  const [entries, report] = await Promise.all([auditLog(), reportProps(user)]);
  return (
    <div className="grid gap-card">
      <SectionHeading>
        El informe privado es solo para la fundación. No incluye evidencias ni
        XML en las vistas públicas.
      </SectionHeading>
      <PrivateReport data={report} />
      {!entries.length && <EmptyState>Sin eventos registrados.</EmptyState>}
      {entries.length > 0 && (
        <ul
          className="donation-history"
          role="list"
          aria-label="Registro de auditoría"
        >
          {entries.map((e) => (
            <li key={e.id} className="donation-history-row">
              <div className="grid gap-tight">
                <h3 className="type-title-sm">
                  {e.entity_type} · {e.action}
                </h3>
                <Text variant="body-sm" tone="muted" className="break-all">
                  {e.actor_id}
                </Text>
              </div>
              <span className="receipt-status">{e.actor_role}</span>
              <time className="type-body-sm text-text-muted">
                {e.created_at.toLocaleString("es-CO", {
                  timeZone: "America/Bogota",
                })}
              </time>
              <span />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
