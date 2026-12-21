import Link from "next/link";
import { notFound } from "next/navigation";
import { donations, receiptForDisplay } from "@/lib/server/donations";
import { project } from "@/lib/server/projects";
import { EmptyPanel, ProjectList } from "../cards";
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
