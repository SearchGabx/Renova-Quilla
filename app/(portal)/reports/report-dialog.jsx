"use client";
import { useId, useRef, useState } from "react";
import Button from "@quilla-design/ui/Button";
import Icon from "@quilla-design/ui/Icon";
import Modal from "@quilla-design/modals/Modal";

// Marco común de los informes imprimibles: el mismo diálogo del comprobante del
// donante, con Imprimir y Cerrar arriba. Las clases receipt-dialog y
// donation-receipt activan las reglas de impresión que dejan solo el documento.
export function ReportFrame({
  open,
  onClose,
  onCloseComplete,
  triggerRef,
  title,
  printable = true,
  leading,
  variant = "receipt",
  children,
}) {
  const titleId = useId();
  const certificate = variant === "certificate";
  return (
    <Modal
      open={open}
      onClose={onClose}
      onCloseComplete={onCloseComplete}
      triggerRef={triggerRef}
      labelledBy={titleId}
      className={
        "portal-form-dialog receipt-dialog" +
        (certificate ? " certificate-dialog" : "")
      }
    >
      <article
        className={
          "portal donation-receipt " +
          (certificate ? "course-certificate" : "grid gap-card")
        }
      >
        <header className="grid gap-group">
          {leading}
          <div
            className={
              "flex items-start gap-block " +
              (certificate ? "course-certificate-toolbar" : "justify-between")
            }
          >
            <h2
              id={titleId}
              className={
                "form-dialog-title report-title type-emphasis " +
                (certificate
                  ? "course-certificate-title"
                  : "type-headline-md")
              }
            >
              {title}
            </h2>
            <div className="flex shrink-0 items-center gap-group">
              {printable && (
                <Button
                  shape="pill"
                  aria-label="Imprimir o guardar como PDF"
                  onClick={() => window.print()}
                  data-print-hide=""
                >
                  <Icon name="print" size="sm" />
                  <span className="max-sm:hidden">Imprimir</span>
                </Button>
              )}
              <Button
                variant="ghost"
                shape="pill"
                iconOnly
                aria-label={"Cerrar · " + title}
                onClick={onClose}
              >
                <Icon name="close" filled={false} />
              </Button>
            </div>
          </div>
        </header>
        {children}
      </article>
    </Modal>
  );
}

// Botón que abre un informe ya renderizado (sirve con contenido del servidor).
export function ReportButton({ label, title, className, icon, children }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={className ?? "inline-link type-label-lg"}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {icon && <Icon name={icon} size="sm" />}
        {label}
      </button>
      <ReportFrame
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={triggerRef}
        title={title}
      >
        {children}
      </ReportFrame>
    </>
  );
}
