import { notFound } from "next/navigation";
import Link from "next/link";
import Text from "@quilla-design/ui/Text";
import { demo } from "@/lib/server/db";
import { credential, modules, ownProjects } from "@/lib/server/projects";
import { reviewQueue } from "@/lib/server/milestones";
import { cop } from "@/lib/navigation";
import { Action, CampaignForm, Support } from "../forms";
import { ProjectList, statusName } from "../shared";
import { AcademyDelivery, WalletPanel } from "./credentials";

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
  const queue = (await reviewQueue(user)).filter((m) => m.campaign_id === id);
  return (
    <>
      <h2>
        {item.title} · {statusName(item.status)}
      </h2>
      {queue.map((m) => {
        const path = "/projects/" + id + "/milestones/" + m.id;
        return (
          <section key={m.id} className="stack panel">
            <div className="row">
              <h3>{m.title}</h3>
              {cop(m.amount_cop)} · {statusName(m.status)}
            </div>
            {m.invoice_id && (
              <a
                className="inline-link"
                href={"/api/v1" + path + "/invoice-xml"}
              >
                Consultar XML · {statusName(m.validation_status)}
              </a>
            )}
            {m.reason_code && <p>Motivo · {m.reason_code}</p>}
            {item.status === "Active" &&
              ["Pending", "Submitted", "Rejected"].includes(m.status) && (
                <Support path={path} submitted={m.status === "Submitted"} />
              )}
            {item.status === "Active" && m.status === "Rejected" && (
              <Action path={path + "/dispute"} label="Escalar disputa" />
            )}
          </section>
        );
      })}
    </>
  );
}
