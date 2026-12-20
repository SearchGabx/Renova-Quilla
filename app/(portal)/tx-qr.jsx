"use client";
import Text from "@quilla-design/ui/Text";
import { resolveSafeTxQr } from "@/lib/tx-qr";
import QrButton from "./qr-button";
import { CopyHash } from "./receipt-tools";

export function TxQrButton({ href, hash, label = "Transacción", compact = false }) {
  const resolved = resolveSafeTxQr({ href, hash });
  if (!resolved) return null;

  return (
    <QrButton
      href={resolved.url}
      label={label}
      linkLabel="Abrir en Stellar Expert"
      description="Escanea el código para abrir esta transacción en Stellar Testnet."
      compact={compact}
    >
      <div className="stack gap-tight">
        <Text as="span" variant="label-md" tone="muted">Hash de la transacción</Text>
        <CopyHash hash={resolved.hash} label={"Hash de " + label.toLowerCase()} full />
      </div>
    </QrButton>
  );
}
