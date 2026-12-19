import Link from "next/link";
import { notFound } from "next/navigation";
import { donations, receipt } from "@/lib/server/donations";
import { projects, project } from "@/lib/server/projects";
import { cop } from "@/lib/navigation";
import { Balance, ProjectList, statusName } from "../shared";
import { demo } from "@/lib/server/db";
import { getStellarConfig } from "@/lib/server/stellar/index.js";
import DonateForm from "../donate";
import { WalletPanel } from "./credentials";

export default async function Donor({ user, page, id }) {
  if (page === "donate") {
    const item = await project({ params: { campaignId: id } }).catch(
      (error) => {
        if (error.status === 404) notFound();
        throw error;
      },
    );
    const { horizonUrl, asset } = getStellarConfig();
    // mismo criterio del backend (#12): en la demo, un proyecto sin escrow desplegado registra el aporte simulado
    const simulated = demo && !item.trustless_contract_id;
    return (
      <section className="stack panel max-w-reading">
        <Link
          className="inline-link self-start"
          href={"/projects/" + item.id}
        >
          {item.organization}
        </Link>
        <h2>{item.title}</h2>
        <Balance item={item} />
        {item.status === "Active" && !simulated && (
          <div className="stack">
            <p className="type-body-md">
              {user.stellar_address
                ? "Firmarás con esta wallet de Stellar Testnet. Si quieres usar otra, vincúlala antes de aportar."
                : "Para aportar en Stellar Testnet, primero vincula tu Varial Wallet."}
            </p>
            <WalletPanel address={user.stellar_address} demo={demo} />
          </div>
        )}
        {item.status === "Active" ? (
          <DonateForm
            campaign={{
              id: item.id,
              title: item.title,
              goal_cop: item.goal_cop,
              raised: item.raised,
            }}
            asset={{ code: asset.code, copPerToken: asset.copPerToken }}
            horizonUrl={horizonUrl}
            simulated={simulated}
          />
        ) : (
          <p>Esta campaña está cerrada y ya no recibe aportes.</p>
        )}
      </section>
    );
  }
  if (id) {
    const item = await receipt({ user, params: { receiptId: id } }).catch(
      (error) => {
        if (error.status === 404) notFound();
        throw error;
      },
    );
    return (
      <section className="panel stack max-w-reading">
        <h2>{cop(item.amount_cop)}</h2>
        <h3>{item.title}</h3>
        <p>{item.organization}</p>
        <p>
          {item.issued_at.toLocaleString("es-CO", {
            timeZone: "America/Bogota",
          })}{" "}
          · {statusName(item.receipt_status)}
        </p>
        <p>
          {item.tax_eligible
            ? "A través de Reciclando Sonrisas"
            : "Aporte directo al proyecto"}
        </p>
        {item.simulated && (
          <p>Simulación sin validez fiscal ni transacción en Testnet.</p>
        )}
        {item.qr_url && (
          <a className="inline-link" href={item.qr_url}>
            Ver en Testnet
          </a>
        )}
        <a
          href={"/api/v1/donations/" + item.id + "/certificate"}
          className="action"
        >
          Comprobante imprimible
        </a>
      </section>
    );
  }
  const list = await donations({ user });
  if (page === "impact") {
    const funded = new Set(
      list
        .filter((d) => d.receipt_status === "EscrowFunded")
        .map((d) => d.campaign_id),
    );
    return (
      <ProjectList items={(await projects()).filter((p) => funded.has(p.id))} />
    );
  }
  return (
    <>
      <Link className="inline-link" href="/projects">
        Explorar proyectos
      </Link>
      {!list.length && <p>Aquí verás los comprobantes de tus aportes.</p>}
      {list.map((item) => (
        <Link
          className="panel row"
          key={item.id}
          href={"/dashboard/donor/donations/" + item.id}
        >
          <strong>
            {item.title} · {cop(item.amount_cop)}
          </strong>
          <span>{statusName(item.receipt_status)} →</span>
        </Link>
      ))}
    </>
  );
}
