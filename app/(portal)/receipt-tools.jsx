"use client";
import Button from "@quilla-design/ui/Button";
import Icon from "@quilla-design/ui/Icon";
import { useToast } from "@quilla-design/contexts/ToastContext";

const short = (hash) => hash.slice(0, 8) + "…" + hash.slice(-8);

// Hash de transacción con botón para copiarlo. `full` lo muestra entero (comprobante imprimible);
// sin `full` se abrevia (historial).
export function CopyHash({ hash, label, full = false }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(hash);
      toast.success(label + " copiado");
    } catch {
      toast.danger("No se pudo copiar. Selecciona el hash y cópialo a mano.");
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-group">
      <code className="type-body-sm break-all" title={hash}>
        {full ? hash : short(hash)}
      </code>
      <Button
        variant="ghost"
        shape="pill"
        iconOnly
        aria-label={"Copiar " + label.toLowerCase()}
        onClick={copy}
      >
        <Icon name="content_copy" size="sm" />
      </Button>
    </span>
  );
}

export function PrintButton() {
  return (
    <Button shape="pill" onClick={() => window.print()} data-print-hide="">
      <Icon name="print" size="sm" />
      Imprimir
    </Button>
  );
}
