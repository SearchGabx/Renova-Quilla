"use client";
import { useEffect, useId, useRef, useState } from "react";
import QRCode from "qrcode";
import Modal from "@quilla-design/modals/Modal";
import Button from "@quilla-design/ui/Button";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";

export default function QrButton({
  href, label, linkLabel, description, buttonLabel = "Ver QR", compact = false, children,
}) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(null);
  const [result, setResult] = useState(null);
  const triggerRef = useRef(null);
  const titleId = useId();

  const showQr = () => {
    setUrl(new URL(href, window.location.origin).href);
    setOpen(true);
  };

  useEffect(() => {
    if (!open || !url) return;
    let active = true;
    QRCode.toDataURL(url, { margin: 4, width: 240 })
      .then((dataUrl) => {
        if (active) setResult({ url, dataUrl });
      })
      .catch(() => {
        if (active) setResult({ url, dataUrl: null });
      });
    return () => {
      active = false;
    };
  }, [open, url]);

  const currentResult = result?.url === url ? result : null;

  return (
    <>
      <Button
        ref={triggerRef}
        variant="ghost"
        shape="pill"
        iconOnly={compact}
        aria-label={`${buttonLabel} · ${label}`}
        aria-haspopup="dialog"
        onClick={showQr}
        data-print-hide=""
      >
        <Icon name="qr_code_2" size="sm" />
        {!compact && buttonLabel}
      </Button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={triggerRef}
        labelledBy={titleId}
        swipeToClose
        className="portal-form-dialog qr-dialog"
      >
        <div className="portal stack">
          <div className="row">
            <Text as="h3" id={titleId} variant="title-md">Código QR · {label}</Text>
            <Button
              variant="ghost"
              shape="pill"
              iconOnly
              aria-label="Cerrar código QR"
              onClick={() => setOpen(false)}
            >
              <Icon name="close" size="sm" />
            </Button>
          </div>

          <div className="flex justify-center py-2">
            {currentResult?.dataUrl ? (
              <div className="rounded-lg bg-white p-3 shadow-sm">
                {/* eslint-disable-next-line @next/next/no-img-element -- data URL generado en el navegador */}
                <img
                  src={currentResult.dataUrl}
                  width={240}
                  height={240}
                  className="h-auto max-w-full"
                  alt={"Código QR · " + label}
                />
              </div>
            ) : (
              <Text variant="body-sm" tone="muted">
                {currentResult
                  ? "No se pudo generar el código QR. Usa el enlace de abajo."
                  : "Generando código QR…"}
              </Text>
            )}
          </div>

          {children}
          <Text variant="body-sm" tone="muted">{description}</Text>
          <a
            className="inline-link inline-flex items-center gap-1 self-start"
            href={url ?? href}
            target="_blank"
            rel="noreferrer"
          >
            {linkLabel}
            <Icon name="open_in_new" size="sm" />
          </a>
        </div>
      </Modal>
    </>
  );
}
