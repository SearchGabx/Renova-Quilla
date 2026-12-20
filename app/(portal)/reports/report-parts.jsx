import Text from "@quilla-design/ui/Text";
import { cop } from "@/lib/navigation";

// Piezas de los informes, sin estado: se usan desde el servidor y el cliente.

export const reportDate = new Intl.DateTimeFormat("es-CO", {
  timeZone: "America/Bogota",
  dateStyle: "long",
  timeStyle: "short",
});
export const reportShortDate = new Intl.DateTimeFormat("es-CO", {
  timeZone: "America/Bogota",
  dateStyle: "medium",
  timeStyle: "short",
});

export function ReportSummary({ label, amount, note, status, figures, children }) {
  return (
    <section className="stack" aria-label="Resumen">
      <div className="row items-start">
        <div className="grid gap-tight">
          <Text variant="label-md" tone="muted">
            {label}
          </Text>
          <p className="type-headline-lg type-emphasis tabular-nums">{amount}</p>
          {note && (
            <Text variant="body-sm" tone="muted">
              {note}
            </Text>
          )}
        </div>
        {status && <span className="receipt-status">{status}</span>}
      </div>
      {figures && (
        <dl className="figures">
          {figures.map(([name, value]) => (
            <div key={name}>
              <dt className="type-label-md text-text-muted">{name}</dt>
              <dd className="type-title-md tabular-nums">
                {typeof value === "number" ? cop(value) : value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {children}
    </section>
  );
}

export function ReportSection({ title, count, children }) {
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

// head: [[texto, numérico?], ...]
export function ReportTable({ label, head, rows, empty }) {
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
              <th key={text} scope="col" className={numeric ? "text-end" : undefined}>
                {text}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, index) => (
            <tr key={index}>
              {cells.map((cell, i) => (
                <td key={i} className={head[i][1] ? "text-end tabular-nums" : undefined}>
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

export function TwoLines({ main, sub }) {
  return (
    <span className="grid">
      <span>{main}</span>
      <span className="type-body-sm text-text-muted">{sub}</span>
    </span>
  );
}

export function ReportHash({ value, fallback }) {
  if (!value) return <span className="text-text-muted">{fallback}</span>;
  return <code className="break-all type-body-sm">{value}</code>;
}

export function ReportNote({ children }) {
  return (
    <footer className="border-t border-border pt-block">
      <Text variant="body-sm" tone="muted">
        {children}
      </Text>
    </footer>
  );
}
