import Link from "next/link";
import { notFound } from "next/navigation";
import Text from "@quilla-design/ui/Text";
import { donations, receiptForDisplay } from "@/lib/server/donations";
import { project } from "@/lib/server/projects";
import { cop } from "@/lib/navigation";
import { EmptyPanel, Figures, ProjectCard, TxLink } from "../cards";
import { statusName } from "../shared";
import DonationHistory from "./receipt-dialog";

// Proyectos apoyados con el estado en vivo de sus hitos: se relee en cada visita.
async function Impact({ list }) {
  const byCampaign = new Map();
  for (const d of list) {
    const entry = byCampaign.get(d.campaign_id) ?? { funded: 0, bridge: 0 };
    if (d.receipt_status === "EscrowFunded") entry.funded += d.amount_cop;
    else entry.bridge += d.amount_cop;
    byCampaign.set(d.campaign_id, entry);
  }
  if (!byCampaign.size)
    return (
      <EmptyPanel>
        Cuando apoyes un proyecto verás aquí cómo avanzan sus hitos.
      </EmptyPanel>
    );
  const supported = await Promise.all(
    [...byCampaign.keys()].map((campaignId) =>
      project({ params: { campaignId } }).catch(() => null),
    ),
  );
  return (
    <div className="cards">
      {supported.filter(Boolean).map((p) => {
        const mine = byCampaign.get(p.id);
        const released = p.milestones.filter((m) => m.status === "Released").length;
        return (
          <article key={p.id} className="impact-project flex min-w-0 flex-col gap-group">
            <ProjectCard item={p} href={"/projects/" + p.id}>
              <div className="grid gap-tight border-t border-border pt-group">
                <p className="type-label-lg">Tu aporte: {cop(mine.funded + mine.bridge)}</p>
                {mine.bridge > 0 && (
                  <Text variant="body-sm" tone="muted">{cop(mine.bridge)} en la fundación</Text>
                )}
                <Text variant="body-sm" tone="muted">
                  {released} de {p.milestones.length} hitos liberados
                </Text>
              </div>
            </ProjectCard>
            <details className="px-group type-body-sm">
              <summary>Ver avance e hitos</summary>
              <div className="stack pb-block">
                <Figures item={p} />
                <ol className="stack">
                  {p.milestones.map((milestone) => (
                    <li key={milestone.id} className="grid gap-tight border-t border-border pt-group">
                      <strong>{milestone.title}</strong>
                      <Text variant="body-sm" tone="muted">
                        {cop(milestone.amount_cop)} · {statusName(milestone.status)}
                      </Text>
                      {milestone.status === "Released" && (
                        <TxLink
                          href={milestone.release_tx_url}
                          label="Ver liberación"
                          pending="Sin transacción en Testnet"
                        />
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            </details>
          </article>
        );
      })}
    </div>
  );
}

export default async function Donor({ user, page, id }) {
  const list = await donations({ user });
  if (page === "impact") return <Impact list={list} />;
  const initialReceipt = id
    ? await receiptForDisplay({ user, params: { receiptId: id } }).catch((error) => {
        if (error.status === 404) notFound();
        throw error;
      })
    : null;

  const history = list.map(({ id, title, amount_cop, issued_at, donation_channel, receipt_status, simulated }) => (
    { id, title, amount_cop, issued_at, donation_channel, receipt_status, simulated }
  ));
  return (
    <div className="stack">
      <Link className="inline-link self-start" href="/projects">
        Explorar proyectos
      </Link>
      <DonationHistory key={id ?? "history"} list={history} initialReceipt={initialReceipt} />
    </div>
  );
}
