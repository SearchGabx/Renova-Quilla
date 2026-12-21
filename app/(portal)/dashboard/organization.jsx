import { notFound } from "next/navigation";
import Link from "next/link";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import {
  credential,
  modules,
  ownProjects,
  projectEscrow,
} from "@/lib/server/projects";
import { reviewQueue } from "@/lib/server/milestones";
import { cop } from "@/lib/navigation";
import { ProjectList, statusName } from "../shared";
import { AcademyComplete, WalletPanel } from "./credentials";
import CourseCertificate from "./course-certificate";
import { DeployEscrowAction, DisputeAction, MilestoneSupport } from "./campaigns";
import { CampaignForm } from "./campaign-wizard";
import { Figures, TxLink } from "../cards";

export const courses = {
  marketing: [
    "Marketing digital",
    "Marca el curso como terminado para recibir el certificado.",
  ],
  proyectos: [
    "Formulación de proyectos",
    "Marca el curso como terminado para recibir el certificado.",
  ],
  contabilidad: [
    "Contabilidad",
    "Marca el curso como terminado para recibir el certificado.",
  ],
};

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

const milestoneTone = { Released: "good", Approved: "good", Rejected: "bad" };

const courseStatus = {
  completed: "Certificado · en revisión",
  approved: "Aceptado",
  pending: "Pendiente",
  rejected: "Rechazado",
};

export default async function Organization({ user, page, id }) {
  const orgId = user.org_id;
  const ctx = { user, params: { orgId } };
  if (page === "profile") {
    const [cred, list] = await Promise.all([
      credential({ params: { orgId } }),
      modules(ctx),
    ]);
    const approved = list.filter((m) => m.status === "approved").length;
    return (
      <div className="profile-columns">
        <section className="profile-column grid gap-card" aria-labelledby="perfil-datos">
          <header className="section-heading">
            <h3 id="perfil-datos" className="type-title-lg">
              Organización
            </h3>
          </header>
          <ul className="record-list" role="list">
            <li className="record">
              <div className="record-head">
                <h4 className="type-title-md">RUT</h4>
                <StatusPill tone={user.rut_status === "Approved" ? "good" : undefined}>
                  {statusName(user.rut_status)}
                </StatusPill>
              </div>
            </li>
            <li className="record">
              <div className="record-head">
                <h4 className="type-title-md">Credencial RENOVA</h4>
                <StatusPill
                  tone={
                    cred.credential_status === "Active"
                      ? "good"
                      : cred.credential_status === "Revoked"
                        ? "bad"
                        : undefined
                  }
                >
                  {statusName(cred.credential_status)}
                </StatusPill>
              </div>
              {cred.explorer_url && (
                <TxLink
                  href={cred.explorer_url}
                  label="Ver credencial en Testnet"
                  qrLabel="Credencial RENOVA"
                />
              )}
            </li>
            <li className="record">
              <WalletPanel linked={Boolean(user.stellar_address)} />
            </li>
          </ul>
        </section>

        <section className="profile-column grid gap-card" aria-labelledby="perfil-academia">
          <header className="section-heading">
            <h3 id="perfil-academia" className="type-title-lg">
              Academia · {approved} de 3 aceptados
            </h3>
          </header>
          <ol className="record-list" role="list">
            {Object.entries(courses).map(([key, [name, task]]) => {
              const item = list.find((m) => m.module_key === key);
              const issuedAt = item.certificate_issued_at
                ? new Date(item.certificate_issued_at).toISOString()
                : null;
              return (
                <li key={key} className="record">
                  <div className="record-head">
                    <div className="record-title">
                      <h4 className="type-title-md">{name}</h4>
                      <Text variant="body-md" tone="muted">
                        {item.status === "rejected" && item.rejection_reason
                          ? "Rechazado · " + item.rejection_reason
                          : item.status === "approved"
                            ? "Curso terminado y certificado aceptado."
                            : task}
                      </Text>
                      {item.certificate_folio && (
                        <Text variant="body-sm" tone="muted">
                          Folio {item.certificate_folio}
                        </Text>
                      )}
                    </div>
                    <StatusPill
                      tone={
                        item.status === "approved"
                          ? "good"
                          : item.status === "rejected"
                            ? "bad"
                            : undefined
                      }
                    >
                      {courseStatus[item.status]}
                    </StatusPill>
                  </div>
                  {item.status !== "approved" && (
                    <AcademyComplete
                      courseName={name}
                      rejected={item.status === "rejected"}
                      path={"/orgs/" + orgId + "/modules/" + key + "/complete"}
                    />
                  )}
                  {item.certificate_folio && (
                    <CourseCertificate
                      organization={user.name}
                      courseName={name}
                      folio={item.certificate_folio}
                      issuedAt={issuedAt}
                      status={item.status}
                      rejectionReason={item.rejection_reason}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    );
  }
  const list = await ownProjects(ctx);
  if (!id)
    return (
      <>
        {user.credential_status === "Active" && user.stellar_address ? (
          <CampaignForm />
        ) : user.credential_status === "Active" ? (
          <Link className="inline-link" href="/dashboard/org/profile">
            Vincula tu wallet de Testnet para crear campañas.
          </Link>
        ) : user.credential_status === "Revoked" ? (
          <Text variant="body-md" tone="muted">
            La credencial está revocada. No puedes abrir campañas nuevas.
          </Text>
        ) : (
          <Link className="inline-link" href="/dashboard/org/profile">
            Completa la academia y solicita tu credencial para crear campañas.
          </Link>
        )}
        <ProjectList items={list} base="/dashboard/org/projects/" />
      </>
    );
  const item = list.find((p) => p.id === id);
  if (!item) notFound();
  const escrow = await projectEscrow({ params: { campaignId: id } });
  const queue = (await reviewQueue(user)).filter((m) => m.campaign_id === id);
  const pendingFoundation = Number(escrow.escrow.liquidity.pending_foundation_cop);
  return (
    <div className="grid gap-page">
      <div className="grid gap-card">
        <Link
          className="inline-flex items-center gap-1.5 self-start text-text-muted transition-colors hover:text-text type-label-lg"
          href="/dashboard/org/projects"
        >
          <Icon name="arrow_back" size="sm" />
          Mis proyectos
        </Link>
        <header className="record-head">
          <h2 className="type-headline-lg type-emphasis">{item.title}</h2>
          <StatusPill tone={item.status === "Active" ? "good" : undefined}>
            {statusName(item.status)}
          </StatusPill>
        </header>
        <Figures item={item} />
        {item.status === "Active" && !item.trustless_contract_id && (
          <div className="flex flex-wrap items-center justify-between gap-block">
            <Text variant="body-md" tone="muted">Escrow pendiente de activación</Text>
            {user.stellar_address && user.credential_status === "Active" ? (
              <DeployEscrowAction campaignId={item.id} />
            ) : (
              <Link className="inline-link" href="/dashboard/org/profile">
                {user.stellar_address
                  ? "Consulta tu credencial RENOVA"
                  : "Vincula la wallet de la organización"}
              </Link>
            )}
          </div>
        )}
        {(pendingFoundation > 0 || escrow.escrow.deploy_explorer_url) && (
          <div className="flex flex-wrap items-center gap-block">
            {pendingFoundation > 0 && (
              <Text variant="body-md" tone="muted" className="tabular-nums">
                Pendiente en fundación · {cop(pendingFoundation)}
              </Text>
            )}
            {escrow.escrow.deploy_explorer_url && (
              <TxLink
                href={escrow.escrow.deploy_explorer_url}
                label="Ver despliegue del escrow"
                qrLabel="Despliegue del escrow"
              />
            )}
          </div>
        )}
      </div>

      <section className="grid gap-block" aria-labelledby="hitos-titulo">
        <h3 id="hitos-titulo" className="type-title-lg">
          Hitos
        </h3>
        <ol className="record-list" role="list">
          {queue.map((m) => {
            const path = "/projects/" + id + "/milestones/" + m.id;
            const editable = item.status === "Active";
            return (
              <li key={m.id} className="record">
                <div className="flex flex-wrap items-center justify-between gap-block">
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
                          Rechazado · {m.reason_code}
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
                    {editable && m.status === "Rejected" && (
                      <DisputeAction path={path + "/dispute"} />
                    )}
                    {(editable || m.invoice_id) && (
                      <MilestoneSupport
                        path={path}
                        amount={m.amount_cop}
                        status={m.status}
                        invoiceId={m.invoice_id}
                        rawValidationStatus={m.validation_status}
                        validationStatus={statusName(m.validation_status)}
                        project={item.title}
                        milestone={m.title}
                      />
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
