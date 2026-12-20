import { Suspense } from "react";
import { notFound } from "next/navigation";
import { cop } from "@/lib/navigation";
import { organization, projects } from "@/lib/server/projects";
import { CredentialBadge, PageLoading, ProjectList } from "../../cards";
import { TxQrButton } from "../../tx-qr";
import { validId } from "../../shared";
import ImpactReport from "../../reports/impact-report";

async function Organization({ params }) {
  const orgId = validId((await params).orgId);
  const org = await organization({ params: { orgId } }).catch((error) => {
    if (error.status === 404) notFound();
    throw error;
  });
  const items = (await projects()).filter((p) => p.org_id === org.id);
  const raised = items.reduce((total, project) => total + project.raised, 0);
  const released = items.reduce((total, project) => total + project.released, 0);
  return (
    <div className="stack">
      <header className="row">
        <div className="stack">
          <h1>{org.name}</h1>
          <div className="flex flex-wrap items-center gap-group">
            <CredentialBadge status={org.credential_status} href={org.credential_tx_url} />
            {org.credential_tx_url && (
              <TxQrButton href={org.credential_tx_url} label="Credencial RENOVA" />
            )}
          </div>
        </div>
        <dl className="flex flex-wrap gap-card">
          <div>
            <dt className="type-label-md text-text-muted">Recaudado</dt>
            <dd className="type-title-md">{cop(raised)}</dd>
          </div>
          {released > 0 && (
            <div>
              <dt className="type-label-md text-text-muted">Liberado</dt>
              <dd className="type-title-md">{cop(released)}</dd>
            </div>
          )}
        </dl>
      </header>
      <section className="stack" aria-labelledby="proyectos-organizacion">
        <div className="row">
          <h2 id="proyectos-organizacion">Proyectos</h2>
          <Suspense fallback={null}>
            <ImpactReport />
          </Suspense>
        </div>
        <ProjectList
          items={items}
          empty="Esta organización aún no tiene proyectos publicados."
        />
      </section>
    </div>
  );
}

export default function Page(props) {
  return (
    <Suspense fallback={<PageLoading />}>
      <Organization {...props} />
    </Suspense>
  );
}
