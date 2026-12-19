import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import { donations, receipt } from "@/lib/server/donations";
import { project } from "@/lib/server/projects";
import { cop } from "@/lib/navigation";
import { demo } from "@/lib/server/db";
import {
  explorerTxUrl,
  getStellarConfig,
} from "@/lib/server/stellar/index.js";
import {
  Balance,
  BridgeSteps,
  EmptyPanel,
  Figures,
  TxLink,
} from "../cards";
import { statusName } from "../shared";
import DonateForm from "../donate";
import { WalletPanel } from "./credentials";
import { CopyHash, PrintButton } from "../receipt-tools";

const channelName = {
  DirectToOrg: "Directo al proyecto",
  ViaFoundation: "A través de Reciclando Sonrisas",
};

// Fecha y hora en Barranquilla: el comprobante y el QR muestran la hora del aporte.
const when = (date) =>
  new Date(date).toLocaleString("es-CO", {
    timeZone: "America/Bogota",
    dateStyle: "long",
    timeStyle: "short",
  });

function txUrl(hash) {
  if (!hash) return null;
  try {
    return explorerTxUrl(hash);
  } catch {
    return null;
  }
}

const notFoundOn404 = (error) => {
  if (error.status === 404) notFound();
  throw error;
};

function Transaction({ label, hash, pending }) {
  return (
    <div className="row">
      <Text as="span" variant="body-md">
        {label}
      </Text>
      {hash ? (
        <span className="inline-flex flex-wrap items-center gap-group">
          <CopyHash
            hash={hash}
            label={"Hash de " + label.toLowerCase()}
            full
          />
          <TxLink href={txUrl(hash)} label="Ver en Testnet" />
        </span>
      ) : (
        <Text as="span" variant="body-sm" tone="muted">
          {pending}
        </Text>
      )}
    </div>
  );
}

async function Receipt({ user, id }) {
  // receipt() filtra por titular: el comprobante de otra persona responde 404, igual que uno inexistente
  const item = await receipt({ user, params: { receiptId: id } }).catch(
    notFoundOn404,
  );
  const via = item.donation_channel === "ViaFoundation";
  // mismo criterio que /donations/:id/certificate (#14): solo un aporte ViaFoundation validado es fiscal
  const fiscal = Boolean(
    via && item.tax_eligible && item.tax_validated && item.tax_validated_at,
  );
  const qr = item.qr_url
    ? await QRCode.toDataURL(item.qr_url, { margin: 1, width: 220 })
    : null;
  const simulated = "Simulación de la demo, sin transacción en Testnet";

  return (
    <div className="stack max-w-reading">
      <section className="panel stack" aria-labelledby="receipt-title">
        <div className="row">
          <Text as="p" variant="label-lg" tone="muted">
            Comprobante de aporte
          </Text>
          <PrintButton />
        </div>
        <h2 id="receipt-title">{cop(item.amount_cop)}</h2>
        <Link
          className="inline-link self-start"
          href={"/projects/" + item.campaign_id}
        >
          {item.title}
        </Link>
        <dl className="figures">
          <div>
            <dt className="type-label-md text-text-muted">Organización</dt>
            <dd className="type-title-md">{item.organization}</dd>
          </div>
          <div>
            <dt className="type-label-md text-text-muted">Fecha y hora</dt>
            <dd className="type-title-md">{when(item.issued_at)}</dd>
          </div>
          <div>
            <dt className="type-label-md text-text-muted">Canal</dt>
            <dd className="type-title-md">{channelName[item.donation_channel]}</dd>
          </div>
        </dl>
        <BridgeSteps channel={item.donation_channel} status={item.receipt_status} />
      </section>

      <section className="panel stack" aria-labelledby="tx-title">
        <h3 id="tx-title">Transacciones en Stellar Testnet</h3>
        <Transaction
          label={via ? "Aporte a la cuenta puente" : "Aporte al escrow"}
          hash={item.stellar_tx_hash}
          pending={item.simulated ? simulated : "Pendiente de confirmación"}
        />
        {via && (
          <Transaction
            label="Traslado al escrow"
            hash={item.funding_tx_hash}
            pending={
              item.simulated
                ? simulated
                : "Pendiente: la Fundación aún no traslada el aporte"
            }
          />
        )}
        {qr ? (
          <div className="stack items-start">
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL generado en el servidor */}
            <img
              src={qr}
              width={220}
              height={220}
              alt={
                "Código QR que abre la transacción " +
                (via ? "de traslado al escrow" : "del aporte") +
                " en Stellar Expert"
              }
            />
            <p className="type-body-md inline-flex items-start gap-group">
              <Icon name="warning" />
              Compartir este QR revela tu wallet, el monto y la hora del aporte.
            </p>
          </div>
        ) : (
          <Text variant="body-sm" tone="muted">
            {item.simulated
              ? "La demo no genera QR porque no hay transacción en Testnet."
              : via
                ? "El QR aparece cuando la Fundación traslade el aporte al escrow."
                : "El QR aparece cuando Testnet confirme el aporte."}
          </Text>
        )}
      </section>

      <section className="panel stack" aria-labelledby="docs-title">
        <h3 id="docs-title">Documentos</h3>
        <div className="stack">
          <div className="row">
            <span className="stack gap-tight">
              <strong>Comprobante de aporte</strong>
              <Text as="span" variant="body-sm" tone="muted">
                Constancia del aporte y sus hashes. No tiene validez fiscal.
                Imprímelo o guárdalo como PDF con el botón Imprimir.
              </Text>
            </span>
            <Text as="span" variant="label-lg">
              Disponible
            </Text>
          </div>
          <div className="row">
            <span className="stack gap-tight">
              <strong>Certificado de donación (fiscal)</strong>
              <Text as="span" variant="body-sm" tone="muted">
                {!via
                  ? "No aplica: los aportes directos al proyecto no generan beneficio fiscal."
                  : item.simulated
                    ? "No aplica: un aporte simulado no tiene validez fiscal."
                    : fiscal
                      ? "Reciclando Sonrisas validó tu identidad el " +
                        when(item.tax_validated_at)
                      : "Solo Reciclando Sonrisas lo expide, después de revisar manualmente tu identidad."}
              </Text>
            </span>
            {fiscal ? (
              <a
                className="inline-link"
                href={"/api/v1/donations/" + item.id + "/certificate"}
                target="_blank"
                rel="noreferrer"
              >
                Abrir certificado
              </a>
            ) : (
              <Text as="span" variant="label-lg" tone="muted">
                {via && !item.simulated ? "En revisión" : "No aplica"}
              </Text>
            )}
          </div>
        </div>
        {item.simulated && (
          <Text variant="body-sm" tone="muted">
            Aporte simulado en la demo local: sin fondos reales ni validez fiscal.
          </Text>
        )}
      </section>
    </div>
  );
}

function History({ list }) {
  if (!list.length)
    return (
      <EmptyPanel>
        Aquí verás tus aportes y sus comprobantes. Elige un proyecto para hacer
        el primero.
      </EmptyPanel>
    );
  return (
    <ul className="stack" aria-label="Historial de aportes">
      {list.map((item) => {
        const hash =
          item.donation_channel === "ViaFoundation"
            ? item.funding_tx_hash ?? item.stellar_tx_hash
            : item.stellar_tx_hash;
        return (
          <li className="panel stack" key={item.id}>
            <div className="row">
              <strong className="type-title-md">
                {cop(item.amount_cop)} · {item.title}
              </strong>
              <Text as="span" variant="label-lg">
                {statusName(item.receipt_status)}
              </Text>
            </div>
            <Text variant="body-sm" tone="muted">
              {when(item.issued_at)} · {channelName[item.donation_channel]}
              {item.simulated ? " · Simulado" : ""}
              {item.tax_validated ? " · Certificado fiscal disponible" : ""}
            </Text>
            <div className="row">
              {hash ? (
                <CopyHash hash={hash} label="Hash de la transacción" />
              ) : (
                <span />
              )}
              <Link
                className="inline-link"
                href={"/dashboard/donor/donations/" + item.id}
              >
                Ver comprobante
              </Link>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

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
    <div className="stack">
      {supported.filter(Boolean).map((p) => {
        const mine = byCampaign.get(p.id);
        const released = p.milestones.filter((m) => m.status === "Released").length;
        return (
          <section key={p.id} className="panel stack" aria-labelledby={"p-" + p.id}>
            <div className="row">
              <h3 id={"p-" + p.id}>{p.title}</h3>
              <Link className="inline-link" href={"/projects/" + p.id}>
                Ver proyecto
              </Link>
            </div>
            <Text variant="body-md">
              Tu aporte: {cop(mine.funded)} protegidos en escrow
              {mine.bridge ? " · " + cop(mine.bridge) + " en la cuenta puente" : ""}
            </Text>
            <Balance item={p} summary={false} />
            <Figures item={p} />
            <Text as="p" variant="label-lg">
              {released} de {p.milestones.length} hitos liberados
            </Text>
            <ol className="stack">
              {p.milestones.map((m) => (
                <li key={m.id} className="row">
                  <span className="inline-flex items-center gap-group">
                    <Icon
                      name={
                        m.status === "Released"
                          ? "check_circle"
                          : m.status === "Approved"
                            ? "task_alt"
                            : "radio_button_unchecked"
                      }
                    />
                    {m.title}
                  </span>
                  <span className="inline-flex flex-wrap items-center gap-group">
                    <Text as="span" variant="label-lg">
                      {cop(m.amount_cop)} · {statusName(m.status)}
                    </Text>
                    {m.status === "Released" && (
                      <TxLink
                        href={m.release_tx_url}
                        label="Ver liberación"
                        pending="Liberación simulada"
                      />
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

export default async function Donor({ user, page, id }) {
  if (page === "donate") {
    const item = await project({ params: { campaignId: id } }).catch(
      notFoundOn404,
    );
    const { horizonUrl, asset } = getStellarConfig();
    // mismo criterio del backend (#12): en la demo, un proyecto sin escrow desplegado registra el aporte simulado
    const simulated = demo && !item.trustless_contract_id;
    return (
      <section className="stack panel max-w-reading">
        <Link className="inline-link self-start" href={"/projects/" + item.id}>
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
  if (id) return <Receipt user={user} id={id} />;
  const list = await donations({ user });
  if (page === "impact") return <Impact list={list} />;
  return (
    <div className="stack">
      <Link className="inline-link self-start" href="/projects">
        Explorar proyectos
      </Link>
      <History list={list} />
    </div>
  );
}
