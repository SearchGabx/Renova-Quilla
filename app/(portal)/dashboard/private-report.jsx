import { cop } from "@/lib/navigation";
import { ReportButton } from "../reports/report-dialog";
import {
  ReportHash,
  ReportNote,
  ReportSection,
  ReportSummary,
  ReportTable,
  TwoLines,
  reportDate,
  reportShortDate,
} from "../reports/report-parts";

// Informe privado de la fundación con el formato de los comprobantes imprimibles.
export default function PrivateReport({ data }) {
  const { totals, balances, items, payments, logs, generatedAt } = data;
  return (
    <ReportButton
      label="Informe privado imprimible"
      title="Informe privado · Ejecución presupuestal"
      icon="receipt_long"
      className="inline-link type-label-lg inline-flex items-center gap-group self-start"
    >
      <ReportSummary
        label="Saldo disponible"
        amount={cop(totals.totalRaised - totals.totalReleased)}
        note={"Generado el " + reportDate.format(new Date(generatedAt))}
        status="Solo fundación"
        figures={[
          ["Recaudado", totals.totalRaised],
          ["Aportes en escrow", totals.funded],
          ["Pendiente de traslado", totals.pending],
          ["Liberado", totals.totalReleased],
          ["Hitos liberados", totals.releasedMilestones],
        ]}
      />
      <ReportSection title="Saldos por proyecto" count={balances.length + " proyectos"}>
        <ReportTable
          label="Saldos por proyecto"
          head={[["Proyecto"], ["Meta", true], ["Recaudado", true], ["Liberado", true], ["Disponible", true]]}
          rows={balances.map((p) => [
            p.title,
            cop(p.goal_cop),
            cop(p.raised),
            cop(p.released),
            cop(p.raised - p.released),
          ])}
          empty="Aún no hay proyectos."
        />
      </ReportSection>
      <ReportSection title="Hitos y soportes" count={items.length + " hitos"}>
        <ReportTable
          label="Hitos y soportes"
          head={[["Hito"], ["Estado"], ["Soporte XML"], ["Monto", true]]}
          rows={items.map((m) => [
            <TwoLines key="t" main={m.title} sub={m.project_name} />,
            m.status,
            m.invoice
              ? m.invoice.type + " · " + m.invoice.validation + " · " + cop(m.invoice.total)
              : "Sin XML",
            cop(m.amount_cop),
          ])}
          empty="Aún no hay hitos."
        />
      </ReportSection>
      <ReportSection title="Aportes" count={payments.length + " aportes"}>
        <ReportTable
          label="Aportes"
          head={[["Proyecto"], ["Estado"], ["Transacciones"], ["Monto", true]]}
          rows={payments.map((d) => [
            <TwoLines key="t" main={d.title} sub={d.channel + " · " + d.fiscal} />,
            d.status,
            <span key="h" className="grid gap-tight">
              <ReportHash value={d.stellar_tx_hash} fallback="Simulación" />
              {d.via && <ReportHash value={d.funding_tx_hash} fallback="Traslado pendiente" />}
            </span>,
            cop(d.amount_cop),
          ])}
          empty="Aún no hay aportes."
        />
      </ReportSection>
      <ReportSection title="Auditoría" count={logs.length + " de " + data.logTotal + " eventos"}>
        <ReportTable
          label="Auditoría"
          head={[["Evento"], ["Rol"], ["Fecha"]]}
          rows={logs.map((l) => [
            <span key="t" className="grid">
              <span>{l.entity_type} · {l.action}</span>
              <code className="break-all type-body-sm text-text-muted">{l.entity_id}</code>
            </span>,
            l.actor_role,
            reportShortDate.format(new Date(l.created_at)),
          ])}
          empty="Sin eventos registrados."
        />
      </ReportSection>
      <ReportNote>
        Documento privado de Reciclando Sonrisas. No incluye evidencias ni el contenido de los XML.
      </ReportNote>
    </ReportButton>
  );
}
