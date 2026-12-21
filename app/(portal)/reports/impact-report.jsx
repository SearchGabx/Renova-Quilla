import { connection } from "next/server";
import { projects } from "@/lib/server/projects";
import { cop } from "@/lib/navigation";
import { ReportButton } from "./report-dialog";
import {
  ReportHash,
  ReportNote,
  ReportSection,
  ReportSummary,
  ReportTable,
  TwoLines,
  reportDate,
} from "./report-parts";

const sum = (list, key) => list.reduce((total, p) => total + Number(p[key]), 0);

// Informe público de impacto, con el mismo formato imprimible del comprobante.
// Recibe la lista si la página ya la cargó; si no, la consulta.
export default async function ImpactReport({ list, className }) {
  if (!list) {
    await connection();
    list = process.env.DATABASE_URL ? await projects() : [];
  }
  const raised = sum(list, "raised");
  const released = sum(list, "released");
  return (
    <ReportButton
      label="Ver informe de impacto"
      title="Informe de impacto"
      className={className}
    >
      <ReportSummary
        label="Recaudado en proyectos comunitarios"
        amount={cop(raised)}
        note={"Generado el " + reportDate.format(new Date())}
        status="Público"
        figures={[
          ["Proyectos", String(list.length)],
          ["Meta total", sum(list, "goal_cop")],
          ["Liberado", released],
          ["Saldo en escrow", sum(list, "balance")],
        ]}
      />
      <ReportSection title="Impacto por proyecto" count={list.length + " proyectos"}>
        <ReportTable
          label="Impacto por proyecto"
          head={[["Proyecto"], ["Credencial"], ["Meta", true], ["Fondeado", true], ["Liberado", true], ["Saldo", true]]}
          rows={list.map((p) => [
            <TwoLines key="t" main={p.title} sub={p.organization} />,
            p.credential_status === "Active" ? "Activa" : "Revocada",
            cop(p.goal_cop),
            cop(p.raised),
            cop(p.released),
            cop(p.balance),
          ])}
          empty="Aún no hay proyectos publicados."
        />
      </ReportSection>
      <ReportSection title="Escrow en Stellar Testnet">
        <ReportTable
          label="Escrow en Stellar Testnet"
          head={[["Proyecto"], ["Despliegue"]]}
          rows={list.map((p) => [
            p.title,
            <ReportHash key="h" value={p.deploy_tx_hash} fallback="Escrow simulado" />,
          ])}
          empty="Aún no hay proyectos publicados."
        />
      </ReportSection>
      <ReportNote>
        Sin datos de donantes, evidencias ni facturas. Las cifras están en pesos colombianos.
      </ReportNote>
    </ReportButton>
  );
}
