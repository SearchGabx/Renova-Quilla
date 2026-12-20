import { notFound } from "next/navigation";
import Link from "next/link";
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
import { AcademyDelivery, WalletPanel } from "./credentials";
import { CampaignForm, DisputeAction, MilestoneSupport } from "./campaigns";
import { Figures, TxLink } from "../cards";

export const courses = {
  marketing: [
    "Marketing digital",
    "Resume tu iniciativa y el público al que quieres llegar.",
  ],
  proyectos: [
    "Formulación de proyectos",
    "Define la meta, el presupuesto y los hitos de tu proyecto.",
  ],
  contabilidad: [
    "Contabilidad",
    "Enumera los gastos previstos y los soportes de cada compra.",
  ],
};

function StatusPill({ children }) {
  return <span className="receipt-status">{children}</span>;
}

const courseStatus = {
  completed: "Entregado · pendiente de aprobación",
  approved: "Aprobado",
  pending: "Pendiente",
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
    const delivered = list.filter((m) => m.status === "completed").length;
    return (
      <div className="profile-columns">
        <section className="grid gap-card" aria-labelledby="perfil-datos">
          <header className="section-heading">
            <h3 id="perfil-datos" className="type-title-lg">
              Organización
            </h3>
            <Text variant="body-md" tone="muted">
              Estado legal, credencial y wallet de tu organización.
            </Text>
          </header>
          <ul className="record-list" role="list">
            <li className="record">
              <div className="record-head">
                <h4 className="type-title-md">RUT</h4>
                <StatusPill>{statusName(user.rut_status)}</StatusPill>
              </div>
            </li>
            <li className="record">
              <div className="record-head">
                <h4 className="type-title-md">Credencial RENOVA</h4>
                <StatusPill>{statusName(cred.credential_status)}</StatusPill>
              </div>
              <Text variant="body-md" tone="muted">
                {cred.on_chain_verified
                  ? "Estado comprobado en Stellar Testnet."
                  : "Estado local de la demo. La verificación on-chain aparece cuando el contrato está configurado."}
              </Text>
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

        <section className="grid gap-card" aria-labelledby="perfil-academia">
          <header className="section-heading">
            <h3 id="perfil-academia" className="type-title-lg">
              Academia · {approved} de 3 cursos aprobados
            </h3>
            <Text variant="body-md" tone="muted">
              {approved === 3
                ? "Los tres cursos están aprobados."
                : delivered
                  ? delivered +
                    " entregado" +
                    (delivered === 1 ? "" : "s") +
                    " espera" +
                    (delivered === 1 ? "" : "n") +
                    " revisión. Entregado no cuenta como aprobado."
                  : "Completa cada curso para enviarlo a revisión. El avance de la credencial cuenta solo los aprobados."}
            </Text>
          </header>
          <ol className="record-list" role="list">
            {Object.entries(courses).map(([key, [name, task]]) => {
              const item = list.find((m) => m.module_key === key);
              return (
                <li key={key} className="record">
                  <div className="record-head">
                    <div className="record-title">
                      <h4 className="type-title-md">{name}</h4>
                      <Text variant="body-md" tone="muted">
                        {task}
                      </Text>
                    </div>
                    <StatusPill>{courseStatus[item.status]}</StatusPill>
                  </div>
                  {item.status === "pending" ? (
                    <AcademyDelivery
                      path={"/orgs/" + orgId + "/modules/" + key + "/complete"}
                    />
                  ) : (
                    <Text variant="body-md">{item.mock_deliverable}</Text>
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
        {user.credential_status === "Active" ? (
          <details className="panel">
            <summary>Crear campaña</summary>
            <CampaignForm />
          </details>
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
  return (
    <div className="grid gap-card">
      <header className="record-head">
        <div className="record-title">
          <Link
            className="inline-link type-label-lg"
            href="/dashboard/org/projects"
          >
            ← Mis proyectos
          </Link>
          <h2 className="type-headline-sm type-emphasis">{item.title}</h2>
        </div>
        <StatusPill>{statusName(item.status)}</StatusPill>
      </header>
      <Figures item={item} />
      <div className="grid gap-group border-t border-border pt-block">
        <Text variant="body-md" tone="muted">
          Liquidez · saldo bloqueado {cop(escrow.locked)} · pendiente en
          fundación {cop(escrow.escrow.liquidity.pending_foundation_cop)}
        </Text>
        {escrow.escrow.deploy_explorer_url && (
          <TxLink
            href={escrow.escrow.deploy_explorer_url}
            label="Ver despliegue del escrow"
            qrLabel="Despliegue del escrow"
          />
        )}
      </div>
      <section className="grid gap-block" aria-labelledby="hitos-titulo">
        <h3 id="hitos-titulo">Hitos y soportes</h3>
        <ol className="milestones" role="list">
          {queue.map((m) => {
            const path = "/projects/" + id + "/milestones/" + m.id;
            const editable = item.status === "Active";
            return (
              <li key={m.id} className="milestone-row">
                <h4 className="type-title-md">{m.title}</h4>
                <p className="milestone-amount type-body-md tabular-nums">
                  {cop(m.amount_cop)}
                </p>
                <StatusPill>{statusName(m.status)}</StatusPill>
                {(m.reason_code || editable) && (
                  <div className="milestone-detail grid gap-block">
                    {m.reason_code && (
                      <Text variant="body-md">Motivo · {m.reason_code}</Text>
                    )}
                    {editable && (
                      <MilestoneSupport
                        path={path}
                        amount={m.amount_cop}
                        status={m.status}
                        invoiceId={m.invoice_id}
                        validationStatus={statusName(m.validation_status)}
                        project={item.title}
                        milestone={m.title}
                      />
                    )}
                    {editable && m.status === "Rejected" && (
                      <DisputeAction path={path + "/dispute"} />
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
