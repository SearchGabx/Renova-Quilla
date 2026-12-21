"use client";
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@quilla-design/utils/cn";
import { pressHandlers } from "@quilla-design/animations/motion";
import { useContentSwap } from "@quilla-design/hooks/animations/useContentSwap";
import FullscreenModal from "@quilla-design/modals/FullscreenModal";
import Button from "@quilla-design/ui/Button";
import Icon from "@quilla-design/ui/Icon";
import Input from "@quilla-design/ui/Input";
import Text from "@quilla-design/ui/Text";
import FormError from "@quilla-design/ui/FormError";
import { useToast } from "@quilla-design/contexts/ToastContext";
import { useAsyncAction } from "@quilla-design/hooks/useAsyncAction";
import { cop } from "@/lib/navigation";
import { confirmSubmission } from "@/lib/confirm-submission";
import {
  api,
  signTransactionWithVarial,
  submitSignedXdr,
} from "@/lib/varial";
import { ConfirmModal } from "./credentials";
import { InvoiceModal, InvoiceView } from "../invoice";

export async function settleSigned(path, body, { stopBeforeRelease = false } = {}) {
  let current = await api(path, "POST", body);
  while (true) {
    current = await confirmSubmission(path, current, api);
    if (stopBeforeRelease && current.next_phase === "release") return current;
    if (!current.unsigned_xdr && !current.next_phase) break;
    if (!current.unsigned_xdr && current.next_phase) {
      current = await api(path, "POST", { phase: current.next_phase });
      continue;
    }
    try {
      const signed = await signTransactionWithVarial(
        current.unsigned_xdr,
        current.signer_address,
      );
      const submission = current.operation_type === "escrow_deploy"
        ? { signed_xdr: signed }
        : { tx_hash: await submitSignedXdr(signed) };
      current = await api(path, "POST", {
        intent_id: current.intent_id,
        status: "confirmed",
        ...submission,
      });
    } catch (error) {
      if (current.intent_id && error.rejected) {
        await api(path, "POST", {
          intent_id: current.intent_id,
          status: "cancelled",
          reason: "firma_cancelada_en_varial",
        }).catch(() => {});
        throw new Error(
          current.operation_type === "milestone_release"
            ? "Hito aprobado. La liberación sigue pendiente de firma."
            : "Firma cancelada en Varial Wallet.",
        );
      }
      throw error;
    }
  }
  return current;
}

export function DeployEscrowAction({ campaignId }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const { loading, error, run } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();

  const deploy = () =>
    run(async () => {
      const result = await settleSigned("/projects/" + campaignId + "/escrow", {});
      if (!result.trustless_contract_id) {
        throw new Error("El contrato todavía está pendiente de confirmación.");
      }
      setOpen(false);
      toast.success("Escrow activado en Stellar Testnet.");
      router.refresh();
    });

  return (
    <>
      <Button ref={triggerRef} variant="action" shape="pill" onClick={() => setOpen(true)}>
        Activar escrow
      </Button>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title="¿Activar el escrow de esta campaña?"
        body="Firma el despliegue con la wallet de la organización en Varial para habilitar los aportes y traslados."
        confirmLabel="Activar escrow"
        pendingLabel="Activando…"
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={deploy}
      />
    </>
  );
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
    reader.readAsDataURL(file);
  });
}

const digits = (value, max = 13) =>
  String(value).replace(/\D/g, "").replace(/^0+/, "").slice(0, max);
const nitDigits = (value) => String(value).replace(/\D/g, "").slice(0, 12);
const formatThousands = (value) =>
  value ? Number(value).toLocaleString("es-CO") : "";

const piiPattern = /@|https?:\/\/|www\.|\d{6,}/i;

const escapeXml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

function buildPreviewXml({ path, docType, nit, concept, total }) {
  const parts = path.split("/");
  const campaignId = parts[2] ?? "";
  const milestoneId = parts[4] ?? "";
  return (
    "<support>" +
    `<doc_type>${escapeXml(docType)}</doc_type>` +
    `<supplier_nit>${escapeXml(nit)}</supplier_nit>` +
    `<campaign_id>${escapeXml(campaignId)}</campaign_id>` +
    `<milestone_id>${escapeXml(milestoneId)}</milestone_id>` +
    "<items>" +
    `<description>${escapeXml(concept)}</description>` +
    `<amount_cop>${total}</amount_cop>` +
    "</items>" +
    `<subtotal>${total}</subtotal>` +
    `<total>${total}</total>` +
    "</support>"
  );
}

const docTypes = [
  { value: "quote", label: "Cotización", icon: "request_quote" },
  { value: "invoice", label: "Factura", icon: "receipt_long" },
];

function MilestoneSupportWizard({
  open,
  onClose,
  triggerRef,
  path,
  amount,
  project,
  milestone,
  includeEvidence,
}) {
  const steps = includeEvidence
    ? ["xml", "evidence", "confirm"]
    : ["xml", "confirm"];

  const [step, setStep] = useState(0);
  const [docType, setDocType] = useState("quote");
  const [nit, setNit] = useState("");
  const [concept, setConcept] = useState(milestone ?? "");
  const [total, setTotal] = useState(String(amount ?? ""));
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState(null);
  const [fileError, setFileError] = useState("");
  const [privacy, setPrivacy] = useState(false);
  const [showXmlCode, setShowXmlCode] = useState(false);
  const [savedXml, setSavedXml] = useState(null);

  const { loading, error, run, setError } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();
  const noteId = useId();
  const fileInputRef = useRef(null);
  const stepNodes = useRef({});

  const { ref: viewportRef, shownKey: shown } = useContentSwap(step, {
    animate: open,
    onSwapped: (s) => stepNodes.current[s]?.focus(),
  });

  const maxAmount = Number(amount) || 0;
  const totalValue = Number(total) || 0;
  const overBudget = maxAmount > 0 && totalValue > maxAmount;
  const validNit = /^\d{6,12}$/.test(nit);
  const validXml =
    validNit &&
    concept.trim().length >= 2 &&
    totalValue > 0 &&
    !overBudget;

  const trimmedText = text.trim();
  const hasEvidencePayload = Boolean(photo) || trimmedText.length > 0;
  const hasPii = !photo && piiPattern.test(trimmedText);
  // La foto (y la evidencia en este paso) son opcionales: si se deja vacío, avanza para enviar solo el XML.
  const validEvidence = !hasEvidencePayload
    ? true
    : privacy && (photo ? true : trimmedText.length >= 5 && !hasPii);

  const currentKey = steps[step];
  const shownKey = steps[shown] ?? steps[0];
  const isLast = step === steps.length - 1;
  const canAdvance =
    !loading &&
    (currentKey === "xml"
      ? validXml
      : currentKey === "evidence"
        ? validEvidence
        : true);

  const reset = () => {
    setStep(0);
    setDocType("quote");
    setNit("");
    setConcept(milestone ?? "");
    setTotal(String(amount ?? ""));
    setText("");
    setPhoto(null);
    setFileError("");
    setPrivacy(false);
    setShowXmlCode(false);
    setSavedXml(null);
    setError("");
  };

  const pickFile = async (file) => {
    setFileError("");
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setFileError("Usa una imagen JPEG, PNG o WebP.");
      return;
    }
    if (file.size > 2_000_000) {
      setFileError("La imagen supera el máximo de 2 MB.");
      return;
    }
    try {
      const data = await fileToBase64(file);
      setPhoto({ name: file.name, mime_type: file.type, data });
    } catch (err) {
      setFileError(err.message);
    }
  };

  const xmlSignature = `${docType}|${nit}|${concept.trim()}|${totalValue}`;
  const previewXml = buildPreviewXml({
    path,
    docType,
    nit,
    concept: concept.trim(),
    total: totalValue,
  });

  const submitAll = () =>
    run(async () => {
      let invoiceId = savedXml?.id;
      if (savedXml?.signature !== xmlSignature) {
        const doc = await api(path + "/invoice-xml", "POST", {
          mode: "generate",
          doc_type: docType,
          supplier_nit: nit,
          items: [
            {
              description: concept.trim(),
              amount_cop: totalValue,
            },
          ],
        });
        invoiceId = doc.id;
        setSavedXml({ signature: xmlSignature, id: invoiceId });
      }

      if (includeEvidence) {
        let support = { invoice_id: invoiceId };
        if (photo) {
          support = {
            privacy_checked: true,
            file: { mime_type: photo.mime_type, data: photo.data },
          };
        } else if (trimmedText) {
          support = { privacy_checked: true, text: trimmedText };
        }
        await settleSigned(path + "/evidence", support);
      }

      toast.success(includeEvidence ? "Hito enviado a revisión." : "XML actualizado.");
      onClose();
      router.refresh();
    });

  const advance = () => {
    if (!canAdvance) return;
    setError("");
    if (isLast) submitAll();
    else setStep(step + 1);
  };

  const back = () => {
    if (step > 0 && !loading) {
      setError("");
      setStep(step - 1);
    }
  };

  const onKeyDown = (event) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.target.tagName === "TEXTAREA" || event.target.tagName === "BUTTON")
      return;
    event.preventDefault();
    advance();
  };

  const stepTitle =
    shownKey === "xml"
      ? "Genera el soporte del hito"
      : shownKey === "evidence"
        ? "Adjunta la evidencia"
        : "¿Enviar este soporte?";

  const wideConfirm = shownKey === "confirm" && showXmlCode;

  return (
    <FullscreenModal
      open={open}
      onClose={loading ? undefined : onClose}
      onCloseComplete={reset}
      triggerRef={triggerRef}
      contentClassName="portal max-w-5xl"
    >
      <div className="mx-auto flex w-full max-w-[560px] shrink-0 items-center justify-between gap-block">
        <div
          className="flex flex-1 gap-1"
          role="progressbar"
          aria-label="Progreso"
          aria-valuemin={1}
          aria-valuemax={steps.length}
          aria-valuenow={step + 1}
        >
          {steps.map((key, i) => (
            <span
              key={key}
              className={cn(
                "h-1.5 flex-1 rounded-full transition-colors duration-300",
                i <= step ? "bg-primary" : "bg-surface-high",
              )}
            />
          ))}
        </div>
        <Button
          iconOnly
          shape="pill"
          quiet
          onClick={onClose}
          disabled={loading}
          aria-label="Cerrar"
          className="size-(--control-size-md) shrink-0 p-0"
          {...pressHandlers()}
        >
          <Icon name="close" size="lg" />
        </Button>
      </div>

      <div
        className="-mx-[6px] flex min-h-0 flex-1 items-center overflow-y-auto px-[6px] py-block"
        onKeyDown={onKeyDown}
      >
        <div ref={viewportRef} className="w-full">
          <div
            key={shown}
            ref={(node) => {
              stepNodes.current[shown] = node;
            }}
            role="group"
            tabIndex={-1}
            aria-label={stepTitle}
            className={cn(
              "mx-auto flex w-full flex-col gap-page outline-none",
              wideConfirm ? "max-w-5xl" : "max-w-[560px]",
            )}
          >
            <div className="flex flex-col items-center gap-group text-center">
              <Text as="p" variant="label-lg" tone="muted">
                {milestone}
              </Text>
              <h2 className="m-0 text-text type-display-sm md:type-display-md type-emphasis">
                {stepTitle}
              </h2>
            </div>

            {shownKey === "xml" && (
              <div className="flex flex-col gap-section">
                <div
                  role="group"
                  aria-label="Tipo de documento"
                  className="flex flex-wrap justify-center gap-group"
                >
                  {docTypes.map((d) => (
                    <button
                      key={d.value}
                      type="button"
                      aria-pressed={docType === d.value}
                      onClick={() => setDocType(d.value)}
                      className="mott-check-chip gap-2 pl-3"
                      {...pressHandlers()}
                    >
                      <Icon name={d.icon} size="md" />
                      {d.label}
                    </button>
                  ))}
                </div>

                <label className="flex flex-col items-center gap-group">
                  <span className="sr-only">Valor del soporte en COP</span>
                  <span className="flex w-full items-baseline justify-center gap-2 border-b-2 border-border pb-group transition-colors focus-within:border-primary">
                    <span className="type-display-sm text-text-muted md:type-display-md">
                      $
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="0"
                      value={formatThousands(total)}
                      onChange={(e) => setTotal(digits(e.target.value))}
                      size={Math.max(formatThousands(total).length, 1)}
                      className="min-w-0 max-w-full bg-transparent text-center text-text outline-none tabular-nums type-display-sm type-emphasis placeholder:text-text-muted md:type-display-md"
                    />
                  </span>
                  <Text
                    as="span"
                    variant="body-sm"
                    tone="muted"
                    className={cn("tabular-nums", overBudget && "text-danger!")}
                  >
                    {overBudget
                      ? "Supera el presupuesto del hito (" + cop(maxAmount) + ")"
                      : "Presupuesto del hito · " + cop(maxAmount)}
                  </Text>
                </label>

                <div className="grid gap-group">
                  <Input
                    aria-label="Concepto"
                    placeholder="Concepto de la compra o servicio"
                    value={concept}
                    onChange={setConcept}
                    maxLength={150}
                  />
                  <Input
                    aria-label="NIT del proveedor"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="NIT del proveedor (6 a 12 dígitos)"
                    value={nit}
                    onChange={(value) => setNit(nitDigits(value))}
                    autoFocus
                  />
                </div>
              </div>
            )}

            {shownKey === "evidence" && (
              <div className="flex flex-col gap-section">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  onChange={(e) => pickFile(e.target.files?.[0])}
                />

                {!photo && (
                  <div className="flex flex-col gap-1">
                    <textarea
                      id={noteId}
                      aria-label="Descripción de la evidencia (opcional)"
                      className="mott-field min-h-32 w-full resize-none type-body-lg placeholder:text-text-muted"
                      placeholder="Describe qué se entregó en este hito (opcional)…"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                    {hasPii && (
                      <Text variant="body-sm" className="text-danger">
                        Retira correos, enlaces o números largos (teléfonos/cédulas).
                      </Text>
                    )}
                    {trimmedText.length > 0 && trimmedText.length < 5 && (
                      <Text variant="body-sm" tone="muted">
                        Escribe al menos 5 caracteres o déjalo vacío.
                      </Text>
                    )}
                  </div>
                )}

                <div className="flex flex-col items-center gap-group">
                  {photo ? (
                    <div className="flex w-full flex-col items-center gap-group rounded-2xl bg-surface-low/80 p-card text-center">
                      <img
                        alt="Vista previa de la evidencia"
                        src={`data:${photo.mime_type};base64,${photo.data}`}
                        className="max-h-48 rounded-xl object-contain"
                      />
                      <div className="flex flex-wrap items-center justify-center gap-group">
                        <Button
                          quiet
                          shape="pill"
                          onClick={() => fileInputRef.current?.click()}
                        >
                          Cambiar foto
                        </Button>
                        <Button
                          variant="ghost"
                          shape="pill"
                          onClick={() => setPhoto(null)}
                        >
                          Quitar foto
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      quiet
                      shape="pill"
                      className="gap-2"
                      onClick={() => fileInputRef.current?.click()}
                      {...pressHandlers()}
                    >
                      <Icon name="add_photo_alternate" size="md" />
                      Subir foto (opcional)
                    </Button>
                  )}
                  <FormError>{fileError}</FormError>
                </div>

                {hasEvidencePayload && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      aria-pressed={privacy}
                      onClick={() => setPrivacy((v) => !v)}
                      className="mott-check-chip"
                      {...pressHandlers()}
                    >
                      <span data-check="" className="flex overflow-hidden">
                        <Icon name="check" size="md" />
                      </span>
                      Sin datos personales
                    </button>
                  </div>
                )}
              </div>
            )}

            {shownKey === "confirm" && (
              <div className="flex flex-col gap-block">
                {showXmlCode ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-group">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-3 py-1 type-label-md text-on-primary-soft">
                        <Icon name="check_circle" size="sm" />
                        XML generado y listo
                      </span>
                      <Button
                        variant="ghost"
                        shape="pill"
                        className="gap-2"
                        onClick={() => setShowXmlCode(false)}
                      >
                        <Icon name="code" size="sm" />
                        Ocultar XML
                      </Button>
                    </div>

                    <InvoiceView
                      xml={previewXml}
                      project={project}
                      milestone={milestone}
                    />

                    {includeEvidence && hasEvidencePayload && (
                      <div className="flex items-center gap-block rounded-2xl bg-surface-low/80 p-block">
                        {photo ? (
                          <>
                            <img
                              alt="Evidencia adjunta"
                              src={`data:${photo.mime_type};base64,${photo.data}`}
                              className="size-14 shrink-0 rounded-lg object-cover"
                            />
                            <div className="grid min-w-0 gap-tight">
                              <Text as="span" variant="label-md" tone="muted">
                                Evidencia adjunta
                              </Text>
                              <Text as="span" variant="body-md" className="truncate">
                                {photo.name}
                              </Text>
                            </div>
                          </>
                        ) : (
                          <div className="grid min-w-0 gap-tight">
                            <Text as="span" variant="label-md" tone="muted">
                              Evidencia adjunta
                            </Text>
                            <Text as="span" variant="body-md" className="line-clamp-2">
                              {trimmedText}
                            </Text>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex flex-col gap-block rounded-2xl bg-surface-low/80 p-block">
                    <div className="flex flex-wrap items-center justify-between gap-group">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-3 py-1 type-label-md text-on-primary-soft">
                        <Icon name="check_circle" size="sm" />
                        XML generado y listo
                      </span>
                      <Button
                        variant="ghost"
                        shape="pill"
                        className="gap-2"
                        onClick={() => setShowXmlCode(true)}
                      >
                        <Icon name="code" size="sm" />
                        Ver XML
                      </Button>
                    </div>

                    <div className="flex items-baseline justify-between gap-group">
                      <div className="grid gap-tight">
                        <Text as="span" variant="label-md" tone="muted">
                          {docType === "invoice" ? "Factura" : "Cotización"} · NIT {nit}
                        </Text>
                        <Text as="span" variant="title-lg" className="type-emphasis">
                          {concept.trim()}
                        </Text>
                      </div>
                      <Text
                        as="span"
                        variant="headline-sm"
                        className="shrink-0 type-emphasis tabular-nums"
                      >
                        {cop(totalValue)}
                      </Text>
                    </div>

                    {includeEvidence && hasEvidencePayload && (
                      <div className="flex items-center gap-block border-t border-border pt-block">
                        {photo ? (
                          <>
                            <img
                              alt="Evidencia adjunta"
                              src={`data:${photo.mime_type};base64,${photo.data}`}
                              className="size-14 shrink-0 rounded-lg object-cover"
                            />
                            <div className="grid min-w-0 gap-tight">
                              <Text as="span" variant="label-md" tone="muted">
                                Evidencia adjunta
                              </Text>
                              <Text as="span" variant="body-md" className="truncate">
                                {photo.name}
                              </Text>
                            </div>
                          </>
                        ) : (
                          <div className="grid min-w-0 gap-tight">
                            <Text as="span" variant="label-md" tone="muted">
                              Evidencia adjunta
                            </Text>
                            <Text as="span" variant="body-md" className="line-clamp-2">
                              {trimmedText}
                            </Text>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <FormError>{error}</FormError>
          </div>
        </div>
      </div>

      <div className="flex w-full shrink-0 items-center justify-center gap-block">
        {step > 0 && (
          <Button
            iconOnly
            shape="pill"
            onClick={back}
            disabled={loading}
            aria-label="Volver"
            className="size-(--control-size-md) shrink-0 p-0"
            {...pressHandlers()}
          >
            <Icon name="arrow_back" size="lg" />
          </Button>
        )}
        {isLast ? (
          <>
            <Button
              quiet
              shape="pill"
              onClick={onClose}
              disabled={loading}
              {...pressHandlers()}
            >
              Ahora no
            </Button>
            <Button
              variant="action"
              shape="pill"
              className="gap-2"
              onClick={advance}
              disabled={!canAdvance}
              {...pressHandlers()}
            >
              <Icon name="send" size="md" />
              {loading ? "Enviando…" : "Sí, enviar soporte"}
            </Button>
          </>
        ) : (
          <Button
            variant="action"
            iconOnly
            shape="pill"
            onClick={advance}
            disabled={!canAdvance}
            aria-label="Continuar"
            className="size-(--control-size-md) p-0"
            {...pressHandlers()}
          >
            <Icon name="arrow_forward" size="lg" />
          </Button>
        )}
      </div>
    </FullscreenModal>
  );
}

export function MilestoneSupport({
  path,
  amount,
  status,
  invoiceId,
  rawValidationStatus,
  validationStatus,
  project,
  milestone,
}) {
  const [wizardOpen, setWizardOpen] = useState(false);
  const [xmlOpen, setXmlOpen] = useState(false);
  const [xmlDoc, setXmlDoc] = useState(null);
  const wizardTrigger = useRef(null);
  const xmlTrigger = useRef(null);
  const { loading, error, run } = useAsyncAction();
  const router = useRouter();
  const toast = useToast();

  const canSubmitEvidence = ["Pending", "Rejected"].includes(status);
  const canUpdateXml =
    status === "Submitted" && rawValidationStatus !== "valid";
  const canOpenWizard = canSubmitEvidence || canUpdateXml;

  const submitSavedXml = () =>
    run(async () => {
      await settleSigned(path + "/evidence", { invoice_id: invoiceId });
      toast.success("Hito enviado a revisión.");
      router.refresh();
    });

  const consultXml = () =>
    run(async () => {
      const doc = await api(path + "/invoice-xml", "GET");
      setXmlDoc(doc);
      setXmlOpen(true);
    });

  if (!invoiceId && !canOpenWizard) return null;

  return (
    <div className="flex flex-wrap items-center gap-group">
      {invoiceId && (
        <Button
          ref={xmlTrigger}
          quiet
          shape="pill"
          className="gap-2"
          disabled={loading}
          onClick={consultXml}
        >
          <Icon name="receipt_long" size="md" />
          Ver XML · {validationStatus}
        </Button>
      )}
      {invoiceId && status === "Pending" && rawValidationStatus !== "rejected" && (
        <Button shape="pill" variant="action" disabled={loading} onClick={submitSavedXml}>
          Enviar XML guardado a revisión
        </Button>
      )}
      {canOpenWizard && (
        <Button
          ref={wizardTrigger}
          disabled={loading}
          shape="pill"
          variant="action"
          className="gap-2"
          onClick={() => setWizardOpen(true)}
        >
          <Icon name="upload_file" size="md" />
          {canSubmitEvidence ? "Enviar soporte" : "Actualizar XML"}
        </Button>
      )}
      <FormError>{error}</FormError>
      <MilestoneSupportWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        triggerRef={wizardTrigger}
        path={path}
        amount={amount}
        project={project}
        milestone={milestone}
        includeEvidence={canSubmitEvidence}
      />
      <InvoiceModal
        open={xmlOpen}
        triggerRef={xmlTrigger}
        onClose={() => setXmlOpen(false)}
        xml={xmlDoc?.xml}
        status={xmlDoc?.validation_status}
        project={project}
        milestone={milestone}
      />
    </div>
  );
}

export function DisputeAction({ path }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const { loading, error, run } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();

  const submit = () =>
    run(async () => {
      await settleSigned(path, {});
      setOpen(false);
      toast.success("Disputa enviada a la fundación.");
      router.refresh();
    });

  return (
    <>
      <Button
        ref={triggerRef}
        shape="pill"
        quiet
        variant="danger"
        onClick={() => setOpen(true)}
      >
        Escalar disputa
      </Button>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title="¿Escalar esta disputa?"
        body="La fundación revisará el rechazo. El material privado no se publica."
        confirmLabel="Escalar"
        pendingLabel="Enviando…"
        variant="danger"
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={submit}
      />
    </>
  );
}
