import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import { session } from "@/lib/server/session";
import { cop } from "@/lib/navigation";
import { project } from "@/lib/server/projects";
import {
  Balance,
  CredentialBadge,
  Figures,
  PageLoading,
  TxLink,
} from "../../cards";
import { statusName, validId } from "../../shared";
import { AuthButton } from "../../auth";

async function Detail({ params }) {
  const campaignId = validId((await params).campaignId);
  const p = await project({ params: { campaignId } }).catch((error) => {
    if (error.status === 404) notFound();
    throw error;
  });
  const user = await session();
  return (
    <div className="stack max-w-reading mx-auto w-full">
      <Link
        className="inline-link inline-flex items-center gap-1 self-start"
        href={"/organizations/" + p.org_id}
      >
        <Icon name="groups" size="sm" />
        {p.organization}
      </Link>
      <h1>{p.title}</h1>
      <div className="flex flex-wrap gap-group">
        <CredentialBadge status={p.credential_status} />
        <Text as="span" variant="label-lg" tone="muted">
          {p.category} · Campaña {statusName(p.status).toLowerCase()}
        </Text>
      </div>
      <Text variant="body-lg">{p.public_summary}</Text>
      <Balance item={p} summary={false} />
      <Figures item={p} />
      {p.status === "Active" && user?.role === "donor" && (
        <Link
          className="action self-start"
          href={"/dashboard/donor/donate/" + p.id}
        >
          Apoyar este proyecto
        </Link>
      )}
      {p.status === "Active" && !user && (
        <AuthButton className="action self-start" projectId={p.id}>
          Apoyar este proyecto
        </AuthButton>
      )}

      <section className="panel stack" aria-labelledby="trazabilidad">
        <h2 id="trazabilidad">Trazabilidad en Stellar Testnet</h2>
        <div className="row">
          <Text as="span" variant="body-md">
            Despliegue del escrow por hitos
          </Text>
          <TxLink
            href={p.deploy_tx_url}
            label="Ver despliegue"
            pending="Escrow simulado en la demo"
          />
        </div>
        <a
          className="inline-link self-start"
          href="/api/v1/public/reports/impact.pdf"
        >
          Informe de impacto imprimible
        </a>
      </section>

      <h2>Hitos</h2>
      {!p.milestones.length && (
        <Text variant="body-md" tone="muted">
          Este proyecto aún no tiene hitos publicados.
        </Text>
      )}
      <ol className="stack">
        {p.milestones.map((m, index) => (
          <li className="panel stack" key={m.id}>
            <div className="row">
              <strong>
                {index + 1}. {m.title}
              </strong>
              <Text as="span" variant="label-lg">
                {cop(m.amount_cop)} · {statusName(m.status)}
              </Text>
            </div>
            {m.evidence_hash && (
              <Text variant="body-sm" tone="muted" className="break-all">
                Huella SHA-256 de la evidencia · {m.evidence_hash}
              </Text>
            )}
            {m.status === "Released" && (
              <TxLink
                href={m.release_tx_url}
                label="Ver liberación en Testnet"
                pending="Liberación simulada en la demo"
              />
            )}
          </li>
        ))}
      </ol>
      <Text variant="body-sm" tone="muted">
        Las evidencias, facturas y datos de los donantes son privados. Aquí solo
        se publica la huella criptográfica de cada entrega.
      </Text>
    </div>
  );
}

export default function Page(props) {
  return (
    <Suspense fallback={<PageLoading />}>
      <Detail {...props} />
    </Suspense>
  );
}
