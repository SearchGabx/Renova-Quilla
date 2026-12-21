import { notFound } from "next/navigation";
import { donations, receiptForDisplay } from "@/lib/server/donations";
import { project, projects } from "@/lib/server/projects";
import { EmptyPanel, ProjectList } from "../cards";
import ProjectDirectory from "../directory";
import DonationHistory from "./receipt-dialog";

// Proyectos apoyados: solo las cards, igual que el directorio público.
async function Impact({ list }) {
  const supportedIds = [...new Set(list.map((d) => d.campaign_id))];
  if (!supportedIds.length)
    return (
      <EmptyPanel>
        Cuando apoyes un proyecto, aparecerá aquí.
      </EmptyPanel>
    );
  const supported = (
    await Promise.all(
      supportedIds.map((campaignId) =>
        project({ params: { campaignId } }).catch(() => null),
      ),
    )
  ).filter(Boolean);
  return <ProjectList items={supported} />;
}

export default async function Donor({ user, page, id }) {
  if (page === "impact") return <Impact list={await donations({ user })} />;

  const [list, campaigns, initialReceipt] = await Promise.all([
    donations({ user }),
    projects(),
    id
      ? receiptForDisplay({ user, params: { receiptId: id } }).catch((error) => {
          if (error.status === 404) notFound();
          throw error;
        })
      : null,
  ]);

  const history = list.map(({ id, title, amount_cop, issued_at, donation_channel, receipt_status, simulated }) => (
    { id, title, amount_cop, issued_at, donation_channel, receipt_status, simulated }
  ));
  return (
    <>
      <div className="stack">
        <a className="inline-link self-start" href="#campanas-disponibles">
          Explorar campañas
        </a>
        <DonationHistory key={id ?? "history"} list={history} initialReceipt={initialReceipt} />
      </div>
      <section
        id="campanas-disponibles"
        aria-labelledby="titulo-campanas-disponibles"
        className="stack scroll-mt-block border-t border-border pt-block"
        tabIndex={-1}
      >
        <h2 id="titulo-campanas-disponibles" className="type-headline-sm">
          Campañas disponibles
        </h2>
        <ProjectDirectory items={campaigns} heading="h3" />
      </section>
    </>
  );
}
