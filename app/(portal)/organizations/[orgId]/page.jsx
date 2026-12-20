import { Suspense } from "react";
import { notFound } from "next/navigation";
import Text from "@quilla-design/ui/Text";
import { cop } from "@/lib/navigation";
import { organization, projects } from "@/lib/server/projects";
import { CredentialBadge, PageLoading, ProjectList } from "../../cards";
import { TxQrButton } from "../../tx-qr";
import { validId } from "../../shared";

async function Organization({ params }) {
  const orgId = validId((await params).orgId);
  const org = await organization({ params: { orgId } }).catch((error) => {
    if (error.status === 404) notFound();
    throw error;
  });
  const items = (await projects()).filter((p) => p.org_id === org.id);
  const sum = (key) => items.reduce((total, p) => total + p[key], 0);
  return (
    <div className="stack">
      <h1>{org.name}</h1>
      <div className="flex flex-wrap items-center gap-group">
        <CredentialBadge
          status={org.credential_status}
          href={org.credential_tx_url}
        />
        {org.credential_tx_url && (
          <TxQrButton
            href={org.credential_tx_url}
            label="Credencial RENOVA"
          />
        )}
      </div>
      {org.credential_status === "Revoked" && (
        <Text variant="body-md" tone="muted">
          La credencial fue revocada: la organización conserva su historial,
          pero no puede abrir proyectos nuevos.
        </Text>
      )}
      <dl className="figures">
        <div>
          <dt className="type-label-md text-text-muted">Fondeado</dt>
          <dd className="type-title-md">{cop(sum("raised"))}</dd>
        </div>
        <div>
          <dt className="type-label-md text-text-muted">Liberado</dt>
          <dd className="type-title-md">{cop(sum("released"))}</dd>
        </div>
        <div>
          <dt className="type-label-md text-text-muted">Saldo en escrow</dt>
          <dd className="type-title-md">{cop(sum("balance"))}</dd>
        </div>
      </dl>
      <a
        className="inline-link self-start"
        href="/api/v1/public/reports/impact.pdf"
      >
        Informe de impacto imprimible
      </a>
      <h2>Proyectos</h2>
      <ProjectList
        items={items}
        empty="Esta organización aún no tiene proyectos publicados."
      />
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
