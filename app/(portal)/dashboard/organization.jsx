import { notFound } from "next/navigation";
import Link from "next/link";
import Text from "@quilla-design/ui/Text";
import { demo } from "@/lib/server/db";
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

export default async function Organization({ user, page, id }) {
  const orgId = user.org_id;
  const ctx = { user, params: { orgId } };
  if (page === "profile") {
    const cred = await credential({ params: { orgId } });
    return (
      <div className="stack panel max-w-reading">
        <Text as="h2" variant="headline-sm">
          {user.name}
        </Text>
        <Text variant="body-md">RUT · {statusName(user.rut_status)}</Text>
        <Text variant="body-md">
          Credencial RENOVA · {statusName(cred.credential_status)}
        </Text>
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
        <WalletPanel address={user.stellar_address} demo={demo} />
      </div>
    );
  }
  if (page === "academy") {
    const list = await modules(ctx);
    const approved = list.filter((m) => m.status === "approved").length;
    const delivered = list.filter((m) => m.status === "completed").length;
    return (
      <>
        <Text variant="title-md">
          {approved} de 3 cursos aprobados
        </Text>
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
        <div className="cards">
          {Object.entries(courses).map(([key, [name, task]]) => {
            const item = list.find((m) => m.module_key === key);
            return (
              <section key={key} className="panel stack">
                <Text as="h3" variant="title-md">
                  {name}
                </Text>
                <Text variant="body-md">{task}</Text>
                <Text variant="label-lg">
                  {item.status === "completed"
                    ? "Entregado · pendiente de aprobación"
                    : item.status === "approved"
                      ? "Aprobado"
                      : "Pendiente"}
                </Text>
                {item.status === "pending" ? (
                  <AcademyDelivery
                    path={"/orgs/" + orgId + "/modules/" + key + "/complete"}
                  />
                ) : (
                  <Text variant="body-md">{item.mock_deliverable}</Text>
                )}
              </section>
            );
          })}
        </div>
      </>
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
          <Link className="inline-link" href="/dashboard/org/academy">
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
    <>
      <Text as="h2" variant="headline-sm">
        {item.title} · {statusName(item.status)}
      </Text>
      <Figures item={item} />
      <Text variant="body-md" tone="muted">
        Liquidez · saldo bloqueado {cop(escrow.locked)} · pendiente en fundación{" "}
        {cop(escrow.escrow.liquidity.pending_foundation_cop)}
      </Text>
      {escrow.escrow.deploy_explorer_url && (
        <TxLink
          href={escrow.escrow.deploy_explorer_url}
          label="Ver despliegue del escrow"
          qrLabel="Despliegue del escrow"
        />
      )}
      {queue.map((m) => {
        const path = "/projects/" + id + "/milestones/" + m.id;
        return (
          <section key={m.id} className="stack panel">
            <div className="row">
              <Text as="h3" variant="title-md">
                {m.title}
              </Text>
              <Text variant="body-md">
                {cop(m.amount_cop)} · {statusName(m.status)}
              </Text>
            </div>
            {m.reason_code && (
              <Text variant="body-md">Motivo · {m.reason_code}</Text>
            )}
            {item.status === "Active" && (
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
            {item.status === "Active" && m.status === "Rejected" && (
              <DisputeAction path={path + "/dispute"} />
            )}
          </section>
        );
      })}
    </>
  );
}
