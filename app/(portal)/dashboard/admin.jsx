import Input from "@quilla-design/ui/Input";
import { demo, rows } from "@/lib/server/db";
import { modules, projects } from "@/lib/server/projects";
import {
  auditLog,
  reviewQueue,
  evidence,
  getInvoice,
} from "@/lib/server/milestones";
import { donations } from "@/lib/server/donations";
import { cop } from "@/lib/navigation";
import { courses } from "./organization";
import { Action } from "../forms";
import { statusName } from "../shared";
import Text from "@quilla-design/ui/Text";
import { CredentialAction, ModuleApprove } from "./credentials";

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
  return (
    <section className="panel stack">
      <h3>
        {item.project_name} · {item.title}
      </h3>
      <p>
        {cop(item.amount_cop)} · {statusName(item.status)}
      </p>
      {doc && (
        <details>
          <summary>XML · {statusName(doc.validation_status)}</summary>
          <pre>{doc.xml}</pre>
          {doc.validation_status === "pending" && (
            <div className="row">
              {["valid", "rejected"].map((status) => (
                <Action
                  key={status}
                  path={path + "/invoice-xml"}
                  method="PATCH"
                  values={{ validation_status: status, id: doc.id }}
                  label={status === "valid" ? "Validar XML" : "Rechazar XML"}
                />
              ))}
            </div>
          )}
        </details>
      )}
      {file && (
        <>
          <p>{file.text}</p>
          <code>{file.sha256_hash}</code>
          {doc?.validation_status === "valid" && (
            <Action label="Aprobar y liberar" path={path + "/approve"} />
          )}
          <Action
            label="Rechazar entrega"
            path={path + "/reject"}
            variant="danger"
          >
            <Input
              label="Código del motivo, p. ej. FALTA_SOPORTE"
              name="reason_code"
              pattern="[A-Za-z_]{3,40}"
              required
            />
          </Action>
        </>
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
    return (
      <>
        <h2>Aportes</h2>
        {!payments.length && <EmptyState>Aún no hay aportes.</EmptyState>}
        {payments.map((d) => (
          <div key={d.id} className="panel row">
            <div>
              <strong>
                {d.title} · {cop(d.amount_cop)}
              </strong>
              <p>{statusName(d.receipt_status)}</p>
            </div>
            {d.receipt_status === "ReceivedByFoundation" && (
              <Action
                label="Trasladar al proyecto"
                path={"/admin/donations/" + d.id + "/forward"}
              />
            )}
          </div>
        ))}
        <h2>Campañas</h2>
        {list.map((p) => (
          <div key={p.id} className="panel row">
            {p.title} · {cop(p.raised)}
            {!payments.some((d) => d.campaign_id === p.id) && (
              <Action
                label="Cancelar campaña"
                path={"/projects/" + p.id + "/cancel"}
                variant="danger"
              />
            )}
          </div>
        ))}
      </>
    );
  }
  const entries = await auditLog();
  return (
    <>
      <a className="inline-link" href="/api/v1/admin/reports/private.pdf">
        Informe privado imprimible
      </a>
      {!entries.length && <EmptyState>Sin eventos registrados.</EmptyState>}
      {entries.map((e) => (
        <div key={e.id} className="row panel">
          <strong>
            {e.entity_type} · {e.action}
          </strong>
          <span>
            {e.actor_role} · {e.actor_id}
          </span>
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
