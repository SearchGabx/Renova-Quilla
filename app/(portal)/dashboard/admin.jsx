import Link from "next/link";
import { notFound } from "next/navigation";
import { demo, rows } from "@/lib/server/db";
import { project, projects, projectEscrow } from "@/lib/server/projects";
import {
  auditLog,
  reviewQueue,
  evidence,
  getInvoice,
} from "@/lib/server/milestones";
import { donations, receipt } from "@/lib/server/donations";
import { getStellarConfig } from "@/lib/server/stellar/config.js";
import { cop, roleLabels } from "@/lib/navigation";
import { courses } from "./organization";
import { statusName } from "../shared";
import Text from "@quilla-design/ui/Text";
import Icon from "@quilla-design/ui/Icon";
import { CredentialAction, ModuleApprove, ModuleReject, WalletPanel } from "./credentials";
import CourseCertificate from "./course-certificate";
import { CertificateScope, OrgDirectory, OrgMatch } from "./admin-organizations";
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

function StatusPill({ children, tone }) {
  return (
    <span
      className={
        "receipt-status inline-flex items-center gap-1.5 whitespace-nowrap" +
        (tone === "good"
          ? " bg-primary-soft! text-on-primary-soft!"
          : tone === "bad"
            ? " bg-danger-soft! text-danger!"
            : "")
      }
    >
      {children}
    </span>
  );
}

const credentialTone = { Active: "good", Revoked: "bad" };
const milestoneTone = { Released: "good", Approved: "good", Rejected: "bad" };

const courseState = {
  approved: { icon: "check_circle", label: "Aceptado", tone: "good" },
  completed: { icon: "schedule", label: "Por revisar" },
  pending: { icon: "radio_button_unchecked", label: "Sin certificado" },
  rejected: { icon: "cancel", label: "Rechazado", tone: "bad" },
};

const shortAddress = (a) => a.slice(0, 4) + "…" + a.slice(-4);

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

const courseOrder = Object.keys(courses);
const certificateOrder = { completed: 0, rejected: 1, approved: 2 };

function OrganizationReview({ org, user, list, orgCampaigns }) {
  const coursesInOrder = [...list].sort(
    (a, b) => courseOrder.indexOf(a.module_key) - courseOrder.indexOf(b.module_key),
  );
  const base = "/admin/orgs/" + org.id;
  const badgeConfigured = Boolean(getStellarConfig().badgeContractId);
  const active = org.credential_status === "Active" &&
    (!badgeConfigured || Boolean(org.credential_tx_hash));
  const approved = list.filter((m) => m.status === "approved").length;
  const certificates = list
    .filter((m) => m.certificate_folio)
    .sort(
      (a, b) =>
        (certificateOrder[a.status] ?? 9) - (certificateOrder[b.status] ?? 9),
    );
  return (
    <li className="record">
      <div className="record-head">
        <div className="record-title">
          <h3 className="type-title-lg">{org.name}</h3>
          <Text variant="body-md" tone="muted" className="inline-flex items-center gap-1.5">
            <Icon name="account_balance_wallet" size="sm" />
            {org.stellar_address ? shortAddress(org.stellar_address) : "Sin wallet"}
          </Text>
        </div>
        <StatusPill tone={credentialTone[org.credential_status]}>
          <Icon name="verified" size="sm" />
          {org.credential_status === "Active" && !active
            ? "Pendiente en Testnet"
            : statusName(org.credential_status)}
        </StatusPill>
      </div>

      <ul className="flex flex-wrap gap-group" aria-label={approved + " de 3 cursos aceptados"}>
        {coursesInOrder.map((m) => {
          const state = courseState[m.status] ?? courseState.pending;
          return (
            <li key={m.id}>
              <StatusPill tone={state.tone}>
                <Icon name={state.icon} size="sm" />
                {courses[m.module_key][0]}
                <span> · {state.label}</span>
              </StatusPill>
            </li>
          );
        })}
      </ul>

      {certificates.length > 0 && (
        <CertificateScope>
          {certificates.map((m) => {
            const state = courseState[m.status] ?? courseState.pending;
            return (
              <li
                key={m.id}
                data-certificate-status={m.status}
                className="grid items-center gap-block rounded-xl bg-surface-low px-block py-group sm:grid-cols-[minmax(0,1fr)_auto]"
              >
                <div className="grid min-w-0 gap-tight">
                  <Text as="span" variant="title-sm">
                    {courses[m.module_key][0]}
                  </Text>
                  <Text as="span" variant="body-md" tone="muted">
                    Folio {m.certificate_folio} · {state.label}
                  </Text>
                  {m.status === "rejected" && m.rejection_reason && (
                    <Text as="span" variant="body-sm" tone="muted">
                      {m.rejection_reason}
                    </Text>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-group sm:justify-end">
                  {m.status === "completed" && (
                    <>
                      <ModuleApprove
                        courseName={courses[m.module_key][0]}
                        path={base + "/modules/" + m.module_key + "/approve"}
                      />
                      <ModuleReject
                        courseName={courses[m.module_key][0]}
                        path={base + "/modules/" + m.module_key + "/reject"}
                      />
                    </>
                  )}
                  <CourseCertificate
                    organization={org.name}
                    courseName={courses[m.module_key][0]}
                    folio={m.certificate_folio}
                    issuedAt={
                      m.certificate_issued_at
                        ? new Date(m.certificate_issued_at).toISOString()
                        : null
                    }
                    status={m.status}
                    rejectionReason={m.rejection_reason}
                  />
                </div>
              </li>
            );
          })}
        </CertificateScope>
      )}

      {orgCampaigns.length > 0 && (
        <div className="grid gap-group">
          <Text as="p" variant="label-lg" tone="muted">
            Campañas ({orgCampaigns.length})
          </Text>
          <ul className="grid gap-group sm:grid-cols-2" role="list">
            {orgCampaigns.map((c) => {
              const inEscrow = Number(c.raised) - Number(c.released);
              return (
                <li key={c.id}>
                  <div
                    className="flex h-full flex-col justify-between gap-group rounded-2xl bg-surface-low p-block transition-colors hover:bg-surface-mid"
                  >
                    <div className="flex items-start justify-between gap-group">
                      <span className="type-title-md text-text">{c.title}</span>
                      <StatusPill tone={c.status === "Active" ? "good" : undefined}>
                        {statusName(c.status)}
                      </StatusPill>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-group">
                      <Text as="span" variant="body-sm" tone="muted" className="tabular-nums">
                        En escrow {cop(inEscrow)} · Liberado {cop(c.released)}
                      </Text>
                      {c.escrow_status !== "pending" && (
                        <Link href={"/dashboard/admin/organizations/" + c.id} className="inline-link">
                          Ver campaña
                        </Link>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="flex justify-end empty:hidden">
        <CredentialAction
          path={base + "/credential/" + (active ? "revoke" : "grant")}
          active={active}
          approvedCount={approved}
          adminWallet={user.stellar_address}
          orgWallet={org.stellar_address}
          demo={demo && !badgeConfigured}
        />
      </div>
    </li>
  );
}

async function MilestoneControls({ user, item, campaignActive = true, liquidity }) {
  const params = { campaignId: item.campaign_id, milestoneId: item.id };
  const path = "/admin/projects/" + item.campaign_id + "/milestones/" + item.id;
  const doc = item.invoice_id ? await getInvoice({ user, params }) : null;
  const hasEvidence = ["Submitted", "Approved", "Released"].includes(item.status);
  const file = hasEvidence ? await evidence({ params }).catch(() => null) : null;
  const actionable =
    campaignActive && ["Submitted", "Approved"].includes(item.status);
  const fundedEnough =
    liquidity.raised_cop >= liquidity.released_cop + Number(item.amount_cop);
  const canApprove =
    actionable && doc?.validation_status === "valid" && fundedEnough;
  const approveHint = !doc
    ? "Falta el XML de cotización o factura."
    : doc.validation_status !== "valid"
      ? "Valida primero el XML."
      : !fundedEnough
        ? "Saldo en escrow insuficiente (" +
          cop(liquidity.available_to_release_cop) +
          " disponibles)."
        : "";

  return (
    <>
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
      {actionable && (
        <MilestoneDecision
          approvePath={path + "/approve"}
          rejectPath={path + "/reject"}
          canApprove={canApprove}
          approveHint={approveHint}
          releaseOnly={item.status === "Approved"}
        />
      )}
    </>
  );
}

async function AdminCampaignDetail({ user, id }) {
  const item = await project({ params: { campaignId: id } }).catch((err) => {
    if (err.status === 404) notFound();
    throw err;
  });
  const [escrow, queue, payments] = await Promise.all([
    projectEscrow({ params: { campaignId: id } }),
    reviewQueue(user),
    donations({ user }),
  ]);
  const milestones = queue.filter((m) => m.campaign_id === id);
  const liquidity = escrow.escrow.liquidity;
  const hasPayments = payments.some((d) => d.campaign_id === id);
  const cancelBlocked = item.status !== "Active" || (demo && !item.trustless_contract_id && hasPayments);

  return (
    <div className="grid gap-page">
      <div className="grid gap-card">
        <Link
          href="/dashboard/admin/organizations"
          className="inline-flex items-center gap-1.5 self-start text-text-muted transition-colors hover:text-text type-label-lg"
        >
          <Icon name="arrow_back" size="sm" />
          Organizaciones
        </Link>
        <header className="record-head">
          <div className="record-title">
            <Text variant="label-lg" tone="muted">
              {item.organization}
            </Text>
            <h2 className="type-headline-lg type-emphasis">{item.title}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-group">
            <StatusPill tone={item.status === "Active" ? "good" : undefined}>
              {statusName(item.status)}
            </StatusPill>
            {item.status === "Active" && !cancelBlocked && (
              <CancelCampaign path={"/projects/" + item.id + "/cancel"} />
            )}
          </div>
        </header>
        <Figures item={item} />
        {(escrow.escrow.deploy_explorer_url || escrow.escrow.cancel_explorer_url) && (
          <div className="flex flex-wrap items-center gap-group">
            {escrow.escrow.deploy_explorer_url && (
              <TxLink
                href={escrow.escrow.deploy_explorer_url}
                label="Ver despliegue"
                qrLabel={"Despliegue · " + item.title}
              />
            )}
            {escrow.escrow.cancel_explorer_url && (
              <TxLink
                href={escrow.escrow.cancel_explorer_url}
                label="Ver cancelación"
                qrLabel={"Cancelación · " + item.title}
              />
            )}
          </div>
        )}
      </div>

      <section className="grid gap-block" aria-labelledby="admin-hitos">
        <h3 id="admin-hitos" className="type-title-lg">
          Hitos
        </h3>
        <ol className="record-list" role="list">
          {milestones.map((m) => {
            const publicM = item.milestones.find((pm) => pm.id === m.id);
            return (
              <li key={m.id} className="record">
                <div className="record-head">
                  <div className="flex min-w-0 items-center gap-block">
                    <Text
                      as="span"
                      variant="title-md"
                      tone="muted"
                      className="w-5 shrink-0 tabular-nums"
                    >
                      {m.position}
                    </Text>
                    <div className="record-title">
                      <h4 className="type-title-md">{m.title}</h4>
                      {m.reason_code && (
                        <Text variant="body-sm" tone="muted">
                          {m.reason_code}
                        </Text>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-block">
                    <span className="type-title-md tabular-nums">
                      {cop(m.amount_cop)}
                    </span>
                    <StatusPill tone={milestoneTone[m.status]}>
                      {statusName(m.status)}
                    </StatusPill>
                  </div>
                </div>
                {publicM?.release_tx_url && (
                  <TxLink
                    href={publicM.release_tx_url}
                    label="Ver liberación en Stellar"
                    qrLabel={"Liberación · " + m.title}
                  />
                )}
                <MilestoneControls
                  user={user}
                  item={m}
                  campaignActive={item.status === "Active"}
                  liquidity={liquidity}
                />
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}

async function Review({ user, item, campaign }) {
  const escrow = await projectEscrow({
    params: { campaignId: item.campaign_id },
  });
  const liquidity = escrow.escrow.liquidity;

  return (
    <li className="record">
      <div className="record-head">
        <div className="record-title">
          {campaign ? (
            <Link href={"/dashboard/admin/organizations/" + item.campaign_id} className="inline-link type-label-md self-start">
              {item.project_name}
            </Link>
          ) : <Text variant="label-md" tone="muted">{item.project_name}</Text>}
          <h3 className="type-title-lg">{item.title}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-block">
          <span className="type-title-lg tabular-nums">
            {cop(item.amount_cop)}
          </span>
          <StatusPill tone={milestoneTone[item.status]}>
            {statusName(item.status)}
          </StatusPill>
        </div>
      </div>
      <Text variant="body-md" tone="muted" className="tabular-nums">
        Disponible en escrow · {cop(liquidity.available_to_release_cop)}
      </Text>
      <MilestoneControls user={user} item={item} liquidity={liquidity} campaignActive={campaign?.status === "Active"} />
    </li>
  );
}

export default async function Admin({ user, page, id }) {
  if (page === "organizations") {
    if (id) return <AdminCampaignDetail user={user} id={id} />;
    const [list, progress, campaigns] = await Promise.all([
      rows(
        `SELECT o.id,o.name,o.credential_status,o.credential_tx_hash,u.stellar_address
         FROM organizations o
         JOIN users u ON u.id = o.user_id
         ORDER BY o.name`,
      ),
      rows(`SELECT * FROM module_progress`),
      rows(`SELECT * FROM project_balances ORDER BY title`),
    ]);
    const modulesByOrg = Map.groupBy(progress, (item) => item.org_id);
    const campaignsByOrg = Map.groupBy(campaigns, (item) => item.org_id);
    const pending = progress.filter((item) => item.status === "completed").length;
    const ordered = [...list].sort((a, b) => {
      const waiting = (org) =>
        (modulesByOrg.get(org.id) ?? []).some((item) => item.status === "completed")
          ? 0
          : 1;
      return waiting(a) - waiting(b) || a.name.localeCompare(b.name, "es");
    });
    return (
      <div className="grid gap-card">
        {/* La fundación firma la emisión y revocación de credenciales con su propia wallet. */}
        <section className="record-list" aria-label="Wallet de la fundación">
          <div className="record">
            <WalletPanel linked={Boolean(user.stellar_address)} />
            <Text variant="body-sm" tone="muted">
              Firma la emisión y la revocación de credenciales RENOVA en
              Stellar Testnet. Debe ser la wallet que administra el contrato
              de la credencial.
            </Text>
          </div>
        </section>
        {list.length ? (
          <OrgDirectory
            pending={pending}
            orgs={ordered.map((org) => {
              const modules = modulesByOrg.get(org.id) ?? [];
              return {
                name: org.name,
                pending: modules.some((item) => item.status === "completed"),
                rejected: modules.some((item) => item.status === "rejected"),
                credential: org.credential_status,
              };
            })}
          >
            {ordered.map((org) => {
              const modules = modulesByOrg.get(org.id) ?? [];
              return (
                <OrgMatch
                  key={org.id}
                  name={org.name}
                  pending={modules.some((item) => item.status === "completed")}
                  rejected={modules.some((item) => item.status === "rejected")}
                  credential={org.credential_status}
                >
                  <OrganizationReview
                    org={org}
                    user={user}
                    list={modules}
                    orgCampaigns={campaignsByOrg.get(org.id) ?? []}
                  />
                </OrgMatch>
              );
            })}
          </OrgDirectory>
        ) : (
          <EmptyState>Sin organizaciones registradas.</EmptyState>
        )}
      </div>
    );
  }
  if (page === "milestones") {
    const visibleCampaigns = await projects();
    const queue = (await reviewQueue(user)).filter(
      (m) => m.invoice_id || m.status !== "Pending",
    );
    return (
      <div className="grid gap-card">
        {queue.length ? (
          <ul className="record-list" role="list">
            {queue.map((item) => (
              <Review key={item.id} item={item} user={user} campaign={visibleCampaigns.find((c) => c.id === item.campaign_id)} />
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
    const list = await rows("SELECT pb.*, c.escrow_status FROM project_balances pb JOIN campaigns c ON c.id=pb.id ORDER BY pb.title");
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
          <SectionHeading title="Aportes" />
          {!detailed.length && <EmptyState>Aún no hay aportes.</EmptyState>}
          {detailed.length > 0 && (
            <TreasuryFilters payments={detailed} campaigns={list} demo={demo} />
          )}
        </section>
        <section className="grid gap-card">
          <SectionHeading title="Campañas" />
          <ul className="record-list" role="list">
        {campaignRows.map(({ campaign, escrow, hasPayments }) => {
          const liquidity = escrow.escrow.liquidity;
          const cancelBlocked =
            campaign.status !== "Active" || (demo && !campaign.trustless_contract_id && hasPayments);
          return (
            <li key={campaign.id} className="record">
              <div className="record-head">
                {campaign.escrow_status !== "pending" ? <Link
                  href={"/dashboard/admin/organizations/" + campaign.id}
                  className="inline-flex items-center gap-1.5 text-text transition-colors hover:text-primary type-title-lg"
                >
                  {campaign.title}
                  <Icon name="arrow_forward" size="sm" />
                </Link> : <span className="type-title-lg">{campaign.title}</span>}
                <div className="flex flex-wrap items-center gap-group">
                  <StatusPill tone={campaign.status === "Active" ? "good" : undefined}>
                    {statusName(campaign.status)}
                  </StatusPill>
                  {!cancelBlocked && (
                    <CancelCampaign path={"/projects/" + campaign.id + "/cancel"} />
                  )}
                </div>
              </div>
              <Figures item={campaign} />
              {Number(liquidity.pending_foundation_cop) > 0 && (
                <Text variant="body-md" tone="muted" className="tabular-nums">
                  Pendiente en fundación · {cop(liquidity.pending_foundation_cop)}
                </Text>
              )}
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
                <Text variant="body-md" tone="muted">
                  Reembolso · {escrow.escrow.refund_policy}
                </Text>
              )}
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
                {e.actor_id && (
                  <Text variant="body-sm" tone="muted" title={e.actor_id}>
                    {e.actor_id.length > 16 ? e.actor_id.slice(0, 8) + "…" : e.actor_id}
                  </Text>
                )}
              </div>
              <span className="receipt-status">{roleLabels[e.actor_role] ?? e.actor_role}</span>
              <time className="type-body-sm text-text-muted tabular-nums">
                {e.created_at.toLocaleDateString("es-CO", {
                  timeZone: "America/Bogota",
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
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
