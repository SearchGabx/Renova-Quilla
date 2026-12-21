"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import FormError from "@quilla-design/ui/FormError";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import { cop } from "@/lib/navigation";
import { EmptyPanel } from "../cards";
import { CopyHash } from "../receipt-tools";
import { ReportFrame } from "../reports/report-dialog";

const historyHref = "/dashboard/donor/donations";

const channelName = {
  DirectToOrg: "Directo al proyecto",
  ViaFoundation: "A través de Reciclando Sonrisas",
};

const when = (date) =>
  new Date(date).toLocaleString("es-CO", {
    timeZone: "America/Bogota",
    dateStyle: "long",
    timeStyle: "short",
  });
const receiptDate = new Intl.DateTimeFormat("es-CO", {
  timeZone: "America/Bogota",
  dateStyle: "medium",
});

function donationStatus(item) {
  if (item.simulated) return "Registrado";
  return item.receipt_status === "EscrowFunded" ? "En el proyecto" : "En la fundación";
}

function Transaction({ label, transaction, pending }) {
  return (
    <li className="receipt-transaction border-t border-border py-block">
      <div className="grid min-w-0 gap-group">
        <h4 className="type-title-sm">{label}</h4>
        {transaction ? (
          <>
            <span className="print:hidden">
              <CopyHash hash={transaction.hash} label={"Hash de " + label.toLowerCase()} />
            </span>
            <code className="hidden break-all type-body-sm print:block">{transaction.hash}</code>
          </>
        ) : (
          <Text variant="body-sm" tone="muted">{pending}</Text>
        )}
      </div>
      {transaction && (
        <a className="receipt-qr" href={transaction.url} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element -- QR generado en el servidor como data URL */}
          <img src={transaction.qr} width={144} height={144} alt={`Código QR · ${label}`} />
          <span className="inline-link type-label-md">Abrir transacción en Testnet</span>
        </a>
      )}
    </li>
  );
}

function Receipt({ item, onCertificate }) {
  const via = item.donation_channel === "ViaFoundation";
  const fiscal = via && item.tax_eligible && item.tax_validated && item.tax_validated_at;
  const issuedAt = new Date(item.issued_at);
  const { directTx, transferTx } = item;

  return (
    <>
      <section className="stack" aria-label="Resumen del aporte">
        <div className="row items-start">
          <div className="grid gap-tight">
            <p className="type-headline-lg type-emphasis tabular-nums">{cop(item.amount_cop)}</p>
            <Link className="inline-link type-title-md" href={"/projects/" + item.campaign_id}>
              {item.title}
            </Link>
          </div>
          <span className="receipt-status">{donationStatus(item)}</span>
        </div>
        <dl className="figures">
          <div>
            <dt className="type-label-md text-text-muted">Organización</dt>
            <dd className="type-body-md">{item.organization}</dd>
          </div>
          <div>
            <dt className="type-label-md text-text-muted">Fecha</dt>
            <dd className="type-body-md">
              <time dateTime={issuedAt.toISOString()}>{receiptDate.format(issuedAt)}</time>
            </dd>
          </div>
          <div>
            <dt className="type-label-md text-text-muted">Canal</dt>
            <dd className="type-body-md">{channelName[item.donation_channel]}</dd>
          </div>
        </dl>
      </section>

      <section className="stack border-t border-border pt-block">
        <h3>Stellar Testnet</h3>
        {!item.simulated && (
          <ul>
            <Transaction
              label={via ? "Aporte a la fundación" : "Aporte directo"}
              transaction={directTx}
              pending="Pendiente de confirmación"
            />
            {via && (
              <Transaction
                label="Traslado al proyecto"
                transaction={transferTx}
                pending="Pendiente de traslado por la fundación"
              />
            )}
          </ul>
        )}
        {!directTx && !transferTx && (
          <Text variant="body-sm" tone="muted">
            {item.simulated
              ? "Este aporte anterior no se registró en Testnet."
              : "El QR del aporte estará disponible cuando se confirme la transacción."}
          </Text>
        )}
      </section>

      <footer className="row border-t border-border pt-block">
        {fiscal ? (
          <button
            type="button"
            className="inline-link type-label-lg"
            data-print-hide=""
            onClick={onCertificate}
          >
            Ver certificado fiscal
          </button>
        ) : via && !item.simulated ? (
          <Text variant="body-sm" tone="muted">Certificado fiscal en revisión por Reciclando Sonrisas.</Text>
        ) : (
          <Text variant="body-sm" tone="muted">Este comprobante no tiene validez fiscal.</Text>
        )}
      </footer>
    </>
  );
}

// Certificado de donación: mismo formato del comprobante, con el titular validado.
function Certificate({ item }) {
  const validatedAt = new Date(item.tax_validated_at);
  const issuedAt = new Date(item.issued_at);
  const { directTx, transferTx } = item;
  return (
    <>
      <section className="stack" aria-label="Datos del certificado">
        <div className="row items-start">
          <div className="grid gap-tight">
            <Text variant="label-md" tone="muted">Valor donado</Text>
            <p className="type-headline-lg type-emphasis tabular-nums">{cop(item.amount_cop)}</p>
            <p className="type-title-md">{item.title}</p>
          </div>
          <span className="receipt-status">Validado por la fundación</span>
        </div>
        <dl className="figures">
          <div>
            <dt className="type-label-md text-text-muted">Titular</dt>
            <dd className="type-body-md">{item.identity?.name ?? "—"}</dd>
          </div>
          <div>
            <dt className="type-label-md text-text-muted">Documento</dt>
            <dd className="type-body-md">{item.identity?.document ?? "—"}</dd>
          </div>
          <div>
            <dt className="type-label-md text-text-muted">Organización</dt>
            <dd className="type-body-md">{item.organization}</dd>
          </div>
          <div>
            <dt className="type-label-md text-text-muted">Fecha del aporte</dt>
            <dd className="type-body-md">
              <time dateTime={issuedAt.toISOString()}>{receiptDate.format(issuedAt)}</time>
            </dd>
          </div>
          <div>
            <dt className="type-label-md text-text-muted">Validación fiscal</dt>
            <dd className="type-body-md">
              <time dateTime={validatedAt.toISOString()}>{receiptDate.format(validatedAt)}</time>
            </dd>
          </div>
        </dl>
      </section>

      <section className="stack border-t border-border pt-block">
        <h3>Verificación en Stellar Testnet</h3>
        <ul>
          <Transaction label="Aporte a la fundación" transaction={directTx} pending="Pendiente de confirmación" />
          <Transaction label="Traslado al proyecto" transaction={transferTx} pending="Pendiente de traslado por la fundación" />
        </ul>
        <Text variant="body-sm" tone="muted">
          Los QR solo enlazan el hash de cada transacción y no incluyen llaves públicas.
        </Text>
      </section>

      <footer className="border-t border-border pt-block">
        <Text variant="body-sm" tone="muted">
          Reciclando Sonrisas certifica que recibió esta donación a través de Renova y la trasladó al
          proyecto indicado.
        </Text>
      </footer>
    </>
  );
}

function History({ list, onSelect }) {
  if (!list.length)
    return <EmptyPanel>Aún no tienes aportes.</EmptyPanel>;

  return (
    <ul className="donation-history" role="list" aria-label="Historial de aportes">
      {list.map((item) => (
        <li className="donation-history-row" key={item.id}>
          <div className="grid gap-tight">
            <h3>{item.title}</h3>
            <Text variant="body-sm" tone="muted">
              {when(item.issued_at)} · {channelName[item.donation_channel]}
            </Text>
          </div>
          <p className="donation-history-amount type-title-md tabular-nums">{cop(item.amount_cop)}</p>
          <span className="receipt-status">{donationStatus(item)}</span>
          <button
            id={`receipt-link-${item.id}`}
            type="button"
            className="donation-history-link inline-link type-label-lg"
            aria-haspopup="dialog"
            onClick={(event) => onSelect(item.id, event.currentTarget)}
          >
            Ver comprobante
            <Icon name="receipt_long" size="sm" />
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function DonationHistory({ list, initialReceipt = null }) {
  const [open, setOpen] = useState(Boolean(initialReceipt));
  const [item, setItem] = useState(initialReceipt);
  const [error, setError] = useState("");
  const [certificate, setCertificate] = useState(null);
  const [certificateError, setCertificateError] = useState("");
  const [view, setView] = useState("receipt");
  const triggerRef = useRef(null);
  const requestRef = useRef(null);

  useEffect(() => () => requestRef.current?.abort(), []);

  const openReceipt = async (id, trigger) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    triggerRef.current = trigger;
    setItem(null);
    setError("");
    setView("receipt");
    setCertificate(null);
    setOpen(true);

    try {
      const response = await fetch(`/api/v1/donations/${id}?view=comprobante`, {
        signal: controller.signal,
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.id !== id) {
        throw new Error(data?.message ?? "No se pudo cargar el comprobante.");
      }
      if (!controller.signal.aborted) setItem(data);
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message);
    }
  };

  const openCertificate = async () => {
    setView("certificate");
    setCertificateError("");
    if (certificate?.id === item.id) return;
    setCertificate(null);
    try {
      const response = await fetch(`/api/v1/donations/${item.id}?view=certificado`);
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.id !== item.id) {
        throw new Error(data?.message ?? "No se pudo cargar el certificado.");
      }
      setCertificate(data);
    } catch (err) {
      setCertificateError(err.message);
    }
  };

  const close = () => {
    requestRef.current?.abort();
    setOpen(false);
  };

  const restoreHistory = () => {
    if (initialReceipt && window.location.pathname === `${historyHref}/${initialReceipt.id}`) {
      window.history.replaceState(null, "", historyHref);
    }
    const trigger = triggerRef.current ?? document.getElementById(`receipt-link-${initialReceipt?.id}`);
    trigger?.focus({ preventScroll: true });
  };

  return (
    <>
      <History list={list} onSelect={openReceipt} />
      <ReportFrame
        open={open}
        onClose={close}
        onCloseComplete={restoreHistory}
        title={view === "certificate" ? "Certificado de donación" : "Comprobante de aporte"}
        printable={view === "certificate" ? Boolean(certificate) : Boolean(item)}
        leading={
          view === "certificate" && (
            <button
              type="button"
              className="inline-link type-label-lg justify-self-start"
              data-print-hide=""
              onClick={() => setView("receipt")}
            >
              ← Volver al comprobante
            </button>
          )
        }
      >
        {view === "certificate" ? (
          certificate ? (
            <Certificate item={certificate} />
          ) : certificateError ? (
            <FormError>{certificateError}</FormError>
          ) : (
            <p role="status" className="type-body-md text-text-muted">Cargando certificado…</p>
          )
        ) : item ? (
          <Receipt item={item} onCertificate={openCertificate} />
        ) : error ? (
          <FormError>{error}</FormError>
        ) : (
          <p role="status" className="type-body-md text-text-muted">Cargando comprobante…</p>
        )}
      </ReportFrame>
    </>
  );
}
