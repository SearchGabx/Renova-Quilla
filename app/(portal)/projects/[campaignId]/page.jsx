import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import { session } from "@/lib/server/session";
import { cop } from "@/lib/navigation";
import { project } from "@/lib/server/projects";
import { getStellarConfig } from "@/lib/server/stellar/index.js";
import {
  Balance,
  CredentialBadge,
  PageLoading,
  TxLink,
} from "../../cards";
import { statusName, validId } from "../../shared";
import { AuthButton } from "../../auth";
import { WalletPanel } from "../../dashboard/credentials";
import DonateForm from "../../donate";
import ImpactReport from "../../reports/impact-report";

function ProjectDonation({ item, user, initiallyOpen }) {
  const { horizonUrl, asset, accounts } = getStellarConfig();
  return (
    <DonateForm
      key={item.id}
      campaign={{ id: item.id, title: item.title, goal_cop: item.goal_cop, raised: item.raised }}
      asset={{ code: asset.code, copPerToken: asset.copPerToken }}
      horizonUrl={horizonUrl}
      foundationEnabled={Boolean(accounts.foundation)}
      walletLinked={Boolean(user.stellar_address)}
      initiallyOpen={initiallyOpen}
      wallet={<WalletPanel linked={Boolean(user.stellar_address)} />}
    />
  );
}

async function Detail({ params, searchParams }) {
  const campaignId = validId((await params).campaignId);
  const p = await project({ params: { campaignId } }).catch((error) => {
    if (error.status === 404) notFound();
    throw error;
  });
  const user = await session();
  const initiallyOpen = (await searchParams).aportar === "1";
  const active = p.status === "Active";
  const canReceive = active && p.escrow_status === "deployed" && Boolean(p.trustless_contract_id);
  return (
    <article className="grid gap-page">
      <header className="project-overview">
        <div className="stack">
          <Text variant="label-lg" tone="muted">
            {p.category}
            {p.status !== "Active" && ` · Campaña ${statusName(p.status).toLowerCase()}`}
          </Text>
          <h1>{p.title}</h1>
          <Text variant="body-lg" className="max-w-reading">{p.public_summary}</Text>
          {(p.problem_summary || p.beneficiary_profile || p.beneficiary_count || p.location_label) && (
            <dl className="grid gap-group rounded-2xl bg-surface-low p-block sm:grid-cols-2">
              {[
                ["Problema", p.problem_summary],
                ["Perfil beneficiario", p.beneficiary_profile],
                ["Cantidad estimada", p.beneficiary_count],
                ["Barrio o municipio", p.location_label],
              ].filter(([, value]) => value).map(([label, value]) => (
                <div key={label} className="grid gap-1">
                  <dt className="type-label-md text-text-muted">{label}</dt>
                  <dd className="type-body-md">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="flex flex-wrap items-center gap-group">
            <Link
              className="inline-link inline-flex items-center gap-group type-label-lg"
              href={"/organizations/" + p.org_id}
            >
              <Icon name="groups" size="sm" />
              {p.organization}
            </Link>
            <CredentialBadge status={p.credential_status} />
          </div>
          {p.deploy_tx_url && <TxLink href={p.deploy_tx_url} label="Ver despliegue en Stellar" />}
        </div>
        <section className="project-funding stack" aria-label="Financiación del proyecto">
          <div>
            <Text variant="label-md" tone="muted">Recaudado</Text>
            <p className="type-headline-md type-emphasis">{cop(p.raised)}</p>
          </div>
          <div className="grid gap-group">
            <Balance item={p} summary={false} />
            <div className="row">
              <Text variant="label-md" tone="muted">Meta {cop(p.goal_cop)}</Text>
              {p.released > 0 && (
                <Text variant="label-md" tone="muted">{cop(p.released)} liberados</Text>
              )}
            </div>
          </div>
          {canReceive && user?.role === "donor" && (
            <ProjectDonation item={p} user={user} initiallyOpen={initiallyOpen} />
          )}
          {canReceive && !user && (
            <AuthButton className="action self-start" projectId={p.id}>
              Apoyar este proyecto
            </AuthButton>
          )}
          {active && !canReceive && (
            <Text variant="body-md" tone="muted">
              La campaña podrá recibir aportes cuando se active su escrow.
            </Text>
          )}
        </section>
      </header>

      <section className="stack" aria-labelledby="hitos-proyecto">
        <div className="row">
          <h2 id="hitos-proyecto">Hitos</h2>
          <Suspense fallback={null}>
            <ImpactReport />
          </Suspense>
        </div>
        {p.milestones.length ? (
          <ol className="milestones" role="list">
            {p.milestones.map((milestone) => (
              <li className="milestone-row" key={milestone.id}>
                <h3>{milestone.title}</h3>
                <p className="milestone-amount type-body-md tabular-nums">
                  {cop(milestone.amount_cop)}
                </p>
                <p className="type-label-md text-text-muted text-end">
                  {statusName(milestone.status)}
                </p>
                {milestone.evidence_hash && (
                  <details className="type-body-sm">
                    <summary>Ver huella de la evidencia</summary>
                    <code className="break-all">{milestone.evidence_hash}</code>
                  </details>
                )}
                {milestone.status === "Released" && milestone.release_tx_url && (
                  <TxLink href={milestone.release_tx_url} label="Ver liberación en Stellar" />
                )}
              </li>
            ))}
          </ol>
        ) : (
          <Text variant="body-md" tone="muted">Este proyecto aún no tiene hitos publicados.</Text>
        )}
      </section>
    </article>
  );
}

export default function Page(props) {
  return (
    <Suspense fallback={<PageLoading />}>
      <Detail {...props} />
    </Suspense>
  );
}
