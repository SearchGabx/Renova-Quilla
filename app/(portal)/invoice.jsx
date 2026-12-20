"use client";
import { useId } from "react";
import Button from "@quilla-design/ui/Button";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import Modal from "@quilla-design/modals/Modal";
import { cop } from "@/lib/navigation";

/*
  Visor del soporte XML privado de un hito (cotización o factura).
  El backend guarda el XML en una sola línea (lib/server/support.js): aquí se lee y se muestra
  como un documento, con el XML original indentado al final para quien necesite revisarlo.
*/

const docNames = { quote: "Cotización", invoice: "Factura" };
const statusText = {
  pending: ["Pendiente de validación", "hourglass_top"],
  valid: ["Validado por la fundación", "verified"],
  rejected: ["Rechazado", "block"],
};

// Lee el XML de soporte en el navegador. Devuelve null si no tiene la forma esperada.
export function parseSupport(xml) {
  if (!xml) return null;
  const tree = new DOMParser().parseFromString(xml, "application/xml");
  if (tree.querySelector("parsererror")) return null;
  const root = tree.querySelector("support");
  if (!root) return null;
  const field = (name, node = root) =>
    node.querySelector(":scope > " + name)?.textContent?.trim() ?? "";
  const items = [...root.querySelectorAll(":scope > items")].map((node) => ({
    description: field("description", node),
    amount_cop: Number(field("amount_cop", node)),
  }));
  return {
    doc_type: field("doc_type"),
    supplier_nit: field("supplier_nit"),
    campaign_id: field("campaign_id"),
    milestone_id: field("milestone_id"),
    items,
    subtotal: Number(field("subtotal")),
    total: Number(field("total")),
  };
}

// Indenta el XML (dos espacios por nivel) para leerlo en el bloque de código.
export function prettyXml(xml) {
  if (!xml) return "";
  let depth = 0;
  return xml
    .replace(/>\s*</g, ">\n<")
    .split("\n")
    .map((line) => {
      if (/^<\//.test(line)) depth = Math.max(depth - 1, 0);
      const out = "  ".repeat(depth) + line;
      if (/^<[^!?/][^>]*[^/]>$/.test(line) && !/<\/[^>]+>$/.test(line)) depth += 1;
      return out;
    })
    .join("\n");
}

const money = (value) => (Number.isFinite(value) ? cop(value) : "—");

function Field({ label, children }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="type-label-md text-text-muted">{label}</span>
      <span className="type-body-md break-words text-text">{children}</span>
    </div>
  );
}

export function InvoiceView({ xml, status, project, milestone }) {
  const doc = parseSupport(xml);
  const [statusLabel, statusIcon] = statusText[status] ?? [];
  const metaCount = 1 + (project ? 1 : 0) + (milestone ? 1 : 0);

  return (
    // documento a la izquierda y XML original a la derecha; ambos con la misma altura
    <div className="grid grid-cols-1 items-stretch gap-section md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      {doc ? (
        <article
          aria-label={(docNames[doc.doc_type] ?? "Documento") + " del hito"}
          className="flex flex-col justify-between gap-section rounded-2xl border border-border bg-surface p-card text-text"
        >
          <div className="flex flex-col gap-section">
            <header className="flex flex-wrap items-center justify-between gap-group">
              <div className="flex flex-col gap-0.5">
                <span className="type-label-md text-text-muted">
                  Documento de soporte
                </span>
                <span className="type-headline-sm type-emphasis">
                  {docNames[doc.doc_type] ?? doc.doc_type}
                </span>
              </div>
              {statusLabel && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-high px-3 py-1.5 type-label-md">
                  <Icon name={statusIcon} size="sm" />
                  {statusLabel}
                </span>
              )}
            </header>

            <div
              className={
                "grid grid-cols-1 gap-block border-y border-border py-block " +
                (metaCount === 3
                  ? "sm:grid-cols-3"
                  : metaCount === 2
                    ? "sm:grid-cols-2"
                    : "")
              }
            >
              <Field label="NIT del proveedor">{doc.supplier_nit || "—"}</Field>
              {project && <Field label="Proyecto">{project}</Field>}
              {milestone && <Field label="Hito">{milestone}</Field>}
            </div>

            <table className="w-full border-collapse type-body-md">
              <caption className="sr-only">Conceptos del documento</caption>
              <thead>
                <tr className="border-b border-border text-left type-label-md text-text-muted">
                  <th scope="col" className="pb-2 pr-group font-normal">
                    Concepto
                  </th>
                  <th scope="col" className="pb-2 text-right font-normal">
                    Valor
                  </th>
                </tr>
              </thead>
              <tbody>
                {doc.items.map((item, i) => (
                  <tr key={i} className="border-b border-border">
                    <td className="py-3 pr-group break-words">
                      {item.description}
                    </td>
                    <td className="py-3 text-right whitespace-nowrap tabular-nums">
                      {money(item.amount_cop)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <dl className="flex w-full flex-col gap-2">
            <div className="flex items-baseline justify-between gap-group type-body-md">
              <dt className="text-text-muted">Subtotal</dt>
              <dd className="m-0 tabular-nums">{money(doc.subtotal)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-group border-t border-border pt-2 type-title-md type-emphasis">
              <dt>Total</dt>
              <dd className="m-0 tabular-nums">{money(doc.total)}</dd>
            </div>
          </dl>
        </article>
      ) : (
        <Text variant="body-md" tone="muted">
          No pudimos leer el documento como factura. Revisa el XML original.
        </Text>
      )}

      <section
        aria-label="XML original"
        className="flex min-w-0 flex-col gap-block rounded-2xl border border-border bg-surface-mid p-card"
      >
        <span className="inline-flex items-center gap-2 type-label-lg text-text">
          <Icon name="code" size="sm" />
          XML original
        </span>
        <pre className="m-0 max-h-[22rem] flex-1 overflow-auto type-body-sm leading-relaxed whitespace-pre text-text md:max-h-[60dvh]">
          <code>{prettyXml(xml)}</code>
        </pre>
      </section>
    </div>
  );
}

export function InvoiceModal({
  open,
  onClose,
  triggerRef,
  xml,
  status,
  project,
  milestone,
}) {
  const titleId = useId();
  return (
    <Modal
      open={open}
      onClose={onClose}
      triggerRef={triggerRef}
      labelledBy={titleId}
      className="portal-form-dialog invoice-dialog"
    >
      <div className="portal grid gap-card">
        <header className="flex items-center justify-between gap-block">
          <div className="grid gap-tight">
            <h2
              id={titleId}
              className="form-dialog-title type-headline-md type-emphasis"
            >
              Soporte privado del hito
            </h2>
            <Text variant="body-sm" tone="muted">
              Solo lo ven la organización emisora y la fundación. No se publica.
            </Text>
          </div>
          <Button
            variant="ghost"
            iconOnly
            shape="pill"
            className="shrink-0"
            aria-label="Cerrar soporte"
            onClick={onClose}
          >
            <Icon name="close" filled={false} />
          </Button>
        </header>
        <div className="border-t border-border pt-block">
          <InvoiceView
            xml={xml}
            status={status}
            project={project}
            milestone={milestone}
          />
        </div>
      </div>
    </Modal>
  );
}
