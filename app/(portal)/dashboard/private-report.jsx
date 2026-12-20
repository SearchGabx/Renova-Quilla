"use client";
import { useId, useRef, useState } from "react";
import Button from "@quilla-design/ui/Button";
import Icon from "@quilla-design/ui/Icon";
import Modal from "@quilla-design/modals/Modal";
import Text from "@quilla-design/ui/Text";
import { cop } from "@/lib/navigation";
import { PrintButton } from "../receipt-tools";

// Informe privado de la fundación con el mismo formato que el comprobante del
// donante: se abre en un diálogo y "Imprimir" lo guarda como PDF. Reutiliza las
// clases receipt-dialog y donation-receipt para heredar sus reglas de impresión.

const generatedFormat = new Intl.DateTimeFormat("es-CO", {
  timeZone: "America/Bogota",
  dateStyle: "long",
  timeStyle: "short",
});
const shortDate = new Intl.DateTimeFormat("es-CO", {
  timeZone: "America/Bogota",
  dateStyle: "medium",
  timeStyle: "short",
});

function Section({ title, count, children }) {
  return (
    <section className="grid gap-block border-t border-border pt-block report-section">
      <div className="flex flex-wrap items-baseline justify-between gap-group">
        <h3>{title}</h3>
        {count !== undefined && (
          <Text variant="body-sm" tone="muted">
            {count}
          </Text>
        )}
      </div>
      {children}
    </section>
  );
}

function Table({ label, head, rows, empty }) {
  if (!rows.length)
    return (
      <Text variant="body-sm" tone="muted">
        {empty}
      </Text>
    );
  return (
    <div className="report-table-wrap">
      <table className="report-table" aria-label={label}>
        <thead>
          <tr>
            {head.map(([text, numeric]) => (
              <th
                key={text}
                scope="col"
                className={numeric ? "text-end" : undefined}
              >
                {text}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, index) => (
            <tr key={index}>
              {cells.map((cell, i) => (
                <td
                  key={i}
                  className={head[i][1] ? "text-end tabular-nums" : undefined}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Hash({ value, fallback }) {
  if (!value)
    return <span className="text-text-muted">{fallback}</span>;
  return <code className="break-all type-body-sm">{value}</code>;
}

function Report({ data }) {
  const { totals, balances, items, payments, logs, generatedAt } = data;
  const available = totals.totalRaised - totals.totalReleased;
  return (
    <>
      <section className="stack" aria-label="Conciliación">
        <div className="row items-start">
          <div className="grid gap-tight">
            <Text variant="label-md" tone="muted">
              Saldo disponible
            </Text>
            <p className="type-headline-lg type-emphasis tabular-nums">
              {cop(available)}
            </p>
            <Text variant="body-sm" tone="muted">
              Generado el{" "}
              <time dateTime={generatedAt}>
                {generatedFormat.format(new Date(generatedAt))}
              </time>
            </Text>
          </div>
          <span className="receipt-status">Solo fundación</span>
        </div>
        <dl className="figures">
          {[
            ["Recaudado", totals.totalRaised],
            ["Aportes en escrow", totals.funded],
            ["Pendiente de traslado", totals.pending],
            ["Liberado", totals.totalReleased],
            ["Hitos liberados", totals.releasedMilestones],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="type-label-md text-text-muted">{label}</dt>
              <dd className="type-title-md tabular-nums">{cop(value)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <Section title="Saldos por proyecto" count={balances.length + " proyectos"}>
        <Table
          label="Saldos por proyecto"
          head={[
            ["Proyecto"],
            ["Meta", true],
            ["Recaudado", true],
            ["Liberado", true],
            ["Disponible", true],
          ]}
          rows={balances.map((p) => [
            p.title,
            cop(p.goal_cop),
            cop(p.raised),
            cop(p.released),
            cop(Number(p.raised) - Number(p.released)),
          ])}
          empty="Aún no hay proyectos."
        />
      </Section>

      <Section title="Hitos y soportes" count={items.length + " hitos"}>
        <Table
          label="Hitos y soportes"
          head={[["Hito"], ["Estado"], ["Soporte XML"], ["Monto", true]]}
          rows={items.map((m) => [
            <span key="t" className="grid">
              <span>{m.title}</span>
              <span className="type-body-sm text-text-muted">
                {m.project_name}
              </span>
            </span>,
            m.status,
            m.invoice
              ? m.invoice.type + " · " + m.invoice.validation + " · " + cop(m.invoice.total)
              : "Sin XML",
            cop(m.amount_cop),
          ])}
          empty="Aún no hay hitos."
        />
      </Section>

      <Section title="Aportes" count={payments.length + " aportes"}>
        <Table
          label="Aportes"
          head={[["Proyecto"], ["Estado"], ["Transacciones"], ["Monto", true]]}
          rows={payments.map((d) => [
            <span key="t" className="grid">
              <span>{d.title}</span>
              <span className="type-body-sm text-text-muted">
                {d.channel} · {d.fiscal}
              </span>
            </span>,
            d.status,
            <span key="h" className="grid gap-tight">
              <Hash value={d.stellar_tx_hash} fallback="Simulación" />
              {d.via && (
                <Hash value={d.funding_tx_hash} fallback="Traslado pendiente" />
              )}
            </span>,
            cop(d.amount_cop),
          ])}
          empty="Aún no hay aportes."
        />
      </Section>

      <Section
        title="Auditoría"
        count={Math.min(logs.length, 40) + " de " + logs.length + " eventos"}
      >
        <Table
          label="Auditoría"
          head={[["Evento"], ["Rol"], ["Fecha"]]}
          rows={logs.map((l) => [
            <span key="t" className="grid">
              <span>
                {l.entity_type} · {l.action}
              </span>
              <code className="break-all type-body-sm text-text-muted">
                {l.entity_id}
              </code>
            </span>,
            l.actor_role,
            shortDate.format(new Date(l.created_at)),
          ])}
          empty="Sin eventos registrados."
        />
      </Section>

      <footer className="border-t border-border pt-block">
        <Text variant="body-sm" tone="muted">
          Documento privado de Reciclando Sonrisas. No incluye evidencias ni el
          contenido de los XML.
        </Text>
      </footer>
    </>
  );
}

export default function PrivateReport({ data }) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const triggerRef = useRef(null);
  return (
    <>
      <Button
        ref={triggerRef}
        shape="pill"
        className="self-start"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon name="receipt_long" size="sm" />
        Informe privado imprimible
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={triggerRef}
        labelledBy={titleId}
        className="portal-form-dialog receipt-dialog"
      >
        <article className="portal donation-receipt grid gap-card">
          <header className="flex items-start justify-between gap-block">
            <h2
              id={titleId}
              className="form-dialog-title type-headline-md type-emphasis"
            >
              Informe privado · Ejecución presupuestal
            </h2>
            <div className="flex shrink-0 items-center gap-group">
              <PrintButton />
              <Button
                variant="ghost"
                shape="pill"
                iconOnly
                aria-label="Cerrar informe"
                onClick={() => setOpen(false)}
              >
                <Icon name="close" filled={false} />
              </Button>
            </div>
          </header>
          <Report data={data} />
        </article>
      </Modal>
    </>
  );
}
