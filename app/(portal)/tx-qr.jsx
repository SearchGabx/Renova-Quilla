"use client";
import { useEffect, useId, useRef, useState } from "react";
import QRCode from "qrcode";
import Modal from "@quilla-design/modals/Modal";
import Button from "@quilla-design/ui/Button";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import { resolveSafeTxQr } from "@/lib/tx-qr";
import { CopyHash } from "./receipt-tools";

// Botón que abre una modal con el QR propio de una transacción confirmada (solo hash, sin llave pública).
export function TxQrButton({ href, hash, label = "Transacción", compact = false }) {
  const resolved = resolveSafeTxQr({ href, hash });
  const [open, setOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState(null);
  const [qrError, setQrError] = useState(false);
  const triggerRef = useRef(null);
  const titleId = useId();

  useEffect(() => {
    if (!open || !resolved) return;
    let active = true;
    QRCode.toDataURL(resolved.url, { margin: 1, width: 240 })
      .then((url) => {
        if (!active) return;
        setQrError(false);
        setQrDataUrl(url);
      })
      .catch(() => {
        if (!active) return;
        setQrDataUrl(null);
        setQrError(true);
      });
    return () => {
      active = false;
    };
  }, [open, resolved]);

  if (!resolved) return null;

  return (
    <>
      <Button
        ref={triggerRef}
        variant="ghost"
        shape="pill"
        iconOnly={compact}
        className={compact ? undefined : "px-3 py-1.5 type-label-md"}
        aria-label={"Ver código QR de " + label.toLowerCase()}
        onClick={() => setOpen(true)}
        data-print-hide=""
      >
        <Icon name="qr_code_2" size="sm" />
        {!compact && "Ver QR"}
      </Button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={triggerRef}
        swipeToClose
        className="w-[min(92vw,420px)] p-6"
      >
        <div className="stack" role="region" aria-labelledby={titleId}>
          <div className="row">
            <Text as="h3" id={titleId} variant="title-md">
              QR · {label}
            </Text>
            <Button
              variant="ghost"
              shape="pill"
              iconOnly
              aria-label="Cerrar modal del código QR"
              onClick={() => setOpen(false)}
            >
              <Icon name="close" size="sm" />
            </Button>
          </div>

          <div className="flex justify-center py-2">
            {qrDataUrl ? (
              <div className="rounded-lg bg-white p-3 shadow-sm">
                {/* eslint-disable-next-line @next/next/no-img-element -- data URL generado en el navegador */}
                <img
                  src={qrDataUrl}
                  width={240}
                  height={240}
                  alt={
                    "Código QR de la transacción " +
                    label +
                    " en Stellar Expert Testnet"
                  }
                />
              </div>
            ) : (
              <Text variant="body-sm" tone="muted">
                {qrError
                  ? "No se pudo generar el código QR. Usa el enlace de abajo."
                  : "Generando código QR…"}
              </Text>
            )}
          </div>

          <div className="stack gap-tight">
            <Text as="span" variant="label-md" tone="muted">
              Hash de la transacción
            </Text>
            <CopyHash
              hash={resolved.hash}
              label={"Hash de " + label.toLowerCase()}
              full
            />
          </div>

          <Text variant="body-sm" tone="muted">
            Este código QR enlaza únicamente el hash de la transacción en Stellar
            Testnet y no contiene llaves públicas ni direcciones de wallet.
          </Text>

          <div className="row pt-2">
            <a
              className="inline-link inline-flex items-center gap-1"
              href={resolved.url}
              target="_blank"
              rel="noreferrer"
            >
              Abrir en Stellar Expert
              <Icon name="open_in_new" size="sm" />
            </a>
            <Button
              variant="ghost"
              shape="pill"
              className="px-4 py-1.5"
              onClick={() => setOpen(false)}
            >
              Cerrar
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
