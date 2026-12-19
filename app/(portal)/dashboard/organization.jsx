import { notFound } from "next/navigation";
import Link from "next/link";
import Input from "@quilla-design/ui/Input";
import { modules, ownProjects } from "@/lib/server/projects";
import { reviewQueue } from "@/lib/server/milestones";
import { cop } from "@/lib/navigation";
import { Action, CampaignForm, Support } from "../forms";
import { ProjectList, statusName } from "../shared";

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
  if (page === "profile")
    return (
      <div className="stack panel max-w-reading">
        <h2>{user.name}</h2>
        <p>RUT · {statusName(user.rut_status)}</p>
        <p>Credencial RENOVA · {statusName(user.credential_status)}</p>
        <p>Wallet · {user.stellar_address ?? "Sin vincular"}</p>
        <Action
          path="/me/wallet"
          method="PATCH"
          label="Guardar dirección de prueba"
        >
          <Input
            name="stellar_address"
            label="Dirección pública de Stellar"
            required
          />
        </Action>
      </div>
    );
  if (page === "academy") {
    const list = await modules(ctx);
    return (
      <>
        <p>
          {list.filter((m) => m.status === "approved").length} de 3 cursos
          aprobados
        </p>
        <div className="cards">
          {Object.entries(courses).map(([key, [name, task]]) => {
            const item = list.find((m) => m.module_key === key);
            return (
              <section key={key} className="panel stack">
                <h3>{name}</h3>
                <p>{task}</p>
                <strong>{statusName(item.status)}</strong>
                {item.status === "pending" ? (
                  <Action
                    path={"/orgs/" + orgId + "/modules/" + key + "/complete"}
                    label="Enviar entrega"
                  >
                    <Input
                      name="mock_deliverable"
                      label="Tu respuesta"
                      minLength={3}
                      required
                    />
                  </Action>
                ) : (
                  <p>{item.mock_deliverable}</p>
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
