"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@quilla-design/ui/Button";
import Input from "@quilla-design/ui/Input";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import FormError from "@quilla-design/ui/FormError";
import { useToast } from "@quilla-design/contexts/ToastContext";
import { useAsyncAction } from "@quilla-design/hooks/useAsyncAction";
import { cop } from "@/lib/navigation";
import { api } from "@/lib/varial";
import { ConfirmModal } from "./credentials";
import { InvoiceModal } from "../invoice";
import { settleSigned } from "./campaigns";
import { CopyHash } from "../receipt-tools";
import { TxQrButton } from "../tx-qr";

export function EvidenceViewer({ url, mimeType, hash }) {
  const [payload, setPayload] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch(url)
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data.message ?? "El enlace de evidencia caducó.");
        }
        if (active) setPayload(data);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [url]);

  return (
    <div className="grid gap-group">
      <Text variant="label-md" tone="muted" className="inline-flex items-center gap-1.5">
        <Icon name="lock" size="sm" />
        Evidencia privada
      </Text>
      <FormError>{error}</FormError>
      {payload?.text && <Text variant="body-md">{payload.text}</Text>}
      {payload?.data && (
        <img
          alt="Evidencia privada del hito"
          src={"data:" + (payload.mime_type ?? mimeType) + ";base64," + payload.data}
          className="max-h-96 max-w-full self-start rounded-xl object-contain"
        />
      )}
      <code className="truncate type-body-sm text-text-muted" title={hash}>
        {hash}
      </code>
    </div>
  );
}

const xmlStatus = {
  pending: "pendiente",
  valid: "validado",
  rejected: "rechazado",
};

export function XmlReview({ path, doc, project, milestone }) {
  const [decision, setDecision] = useState("valid");
  const [open, setOpen] = useState(false);
  const [xmlOpen, setXmlOpen] = useState(false);
  const triggerRef = useRef(null);
  const xmlRef = useRef(null);
  const { loading, error, run } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();

  const submit = () =>
    run(async () => {
      await api(path, "PATCH", {
        validation_status: decision,
        id: doc.id,
      });
      setOpen(false);
      toast.success(
        decision === "valid" ? "XML validado." : "XML rechazado.",
      );
      router.refresh();
    });

  const decide = (value) => {
    setDecision(value);
    setOpen(true);
  };

  return (
    <div className="flex flex-wrap items-center gap-group" ref={triggerRef}>
      <Button ref={xmlRef} quiet shape="pill" className="gap-2" onClick={() => setXmlOpen(true)}>
        <Icon name="receipt_long" size="md" />
        Ver XML · {xmlStatus[doc.validation_status] ?? doc.validation_status}
      </Button>
      {doc.validation_status === "pending" && (
        <>
          <Button quiet shape="pill" variant="danger" onClick={() => decide("rejected")}>
            Rechazar XML
          </Button>
          <Button shape="pill" variant="action" onClick={() => decide("valid")}>
            Validar XML
          </Button>
        </>
      )}
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title={decision === "valid" ? "¿Validar este XML?" : "¿Rechazar este XML?"}
        body="La decisión queda en auditoría. El XML no se publica."
        confirmLabel={decision === "valid" ? "Validar" : "Rechazar"}
        pendingLabel="Guardando…"
        variant={decision === "rejected" ? "danger" : "action"}
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={submit}
      />
      <InvoiceModal
        open={xmlOpen}
        triggerRef={xmlRef}
        onClose={() => setXmlOpen(false)}
        xml={doc.xml}
        status={doc.validation_status}
        project={project}
        milestone={milestone}
      />
    </div>
  );
}

export function MilestoneDecision({
  approvePath,
  rejectPath,
  canApprove,
  approveHint,
  releaseOnly = false,
  approveOnly = false,
}) {
  const [reason, setReason] = useState("");
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const approveRef = useRef(null);
  const rejectRef = useRef(null);
  const { loading, error, run, setError } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();

  const approve = () =>
    run(async () => {
      try {
        const result = await settleSigned(approvePath, {}, { stopBeforeRelease: approveOnly });
        if (result.status === "Released") {
          toast.success("Fondos del hito liberados.");
        } else if (result.status === "Approved") {
          toast.success("Hito aprobado. Falta la firma de liberación.");
        } else {
          throw new Error("El hito sigue pendiente de confirmación.");
        }
        setApproveOpen(false);
      } finally {
        // La aprobación puede haberse confirmado aunque se cancele la segunda firma.
        router.refresh();
      }
    });

  const reject = () =>
    run(async () => {
      if (!/^[A-Za-z_]{3,40}$/.test(reason.trim())) {
        setError("Usa un código de 3 a 40 letras o guion bajo.");
        return;
      }
      await api(rejectPath, "POST", { reason_code: reason.trim() });
      setRejectOpen(false);
      toast.success("Entrega rechazada.");
      router.refresh();
    });

  const actionLabel = releaseOnly ? "Liberar fondos" : approveOnly ? "Aprobar hito" : "Aprobar y liberar";

  return (
    <div className="flex flex-wrap items-center justify-end gap-group border-t border-border pt-block">
      {!canApprove && approveHint && (
        <Text variant="body-md" tone="muted" className="mr-auto inline-flex items-center gap-1.5">
          <Icon name="info" size="sm" />
          {approveHint}
        </Text>
      )}
      {!releaseOnly && (
        <Button
          ref={rejectRef}
          shape="pill"
          quiet
          variant="danger"
          disabled={loading}
          onClick={() => {
            setError("");
            setRejectOpen(true);
          }}
        >
          Rechazar
        </Button>
      )}
      <Button
        ref={approveRef}
        shape="pill"
        variant="action"
        disabled={!canApprove || loading}
        onClick={() => setApproveOpen(true)}
      >
        {actionLabel}
      </Button>
      <ConfirmModal
        open={approveOpen}
        triggerRef={approveRef}
        title={releaseOnly ? "¿Liberar fondos de este hito?" : approveOnly ? "¿Aprobar este hito?" : "¿Aprobar y liberar este hito?"}
        body={
          releaseOnly
            ? "Se enviará el pago de este hito desde el escrow hacia la organización."
            : approveOnly
              ? "Se aprobará la entrega. La liberación se confirma en un paso independiente."
              : "Se aprobará la entrega y se liberará el monto del hito desde el escrow hacia la organización."
        }
        confirmLabel={actionLabel}
        pendingLabel={approveOnly ? "Aprobando…" : "Liberando…"}
        loading={loading}
        error={error}
        onClose={() => setApproveOpen(false)}
        onConfirm={approve}
      />
      <ConfirmModal
        open={rejectOpen}
        triggerRef={rejectRef}
        title="¿Rechazar esta entrega?"
        body="La organización verá el código del motivo y podrá corregir o disputar."
        confirmLabel="Rechazar"
        pendingLabel="Rechazando…"
        variant="danger"
        loading={loading}
        error={error}
        onClose={() => setRejectOpen(false)}
        onConfirm={reject}
      >
        <Input
          label="Código del motivo"
          placeholder="FALTA_SOPORTE"
          value={reason}
          onChange={setReason}
        />
      </ConfirmModal>
    </div>
  );
}

export function ForwardAction({ path, disabled, hint }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const { loading, error, run } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();

  const submit = () =>
    run(async () => {
      await settleSigned(path, {});
      setOpen(false);
      toast.success("Aporte trasladado al proyecto.");
      router.refresh();
    });

  return (
    <>
      <Button
        ref={triggerRef}
        shape="pill"
        variant="action"
        disabled={disabled || loading}
        title={disabled ? hint : undefined}
        onClick={() => setOpen(true)}
      >
        Trasladar al proyecto
      </Button>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title="¿Trasladar este aporte?"
        body="El canal puente pasa de recibido en fundación a protegido en escrow."
        confirmLabel="Trasladar"
        pendingLabel="Trasladando…"
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={submit}
      />
    </>
  );
}

export function CancelCampaign({ path, disabled, hint }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const { loading, error, run } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();

  const submit = () =>
    run(async () => {
      const current = await settleSigned(path, {});
      setOpen(false);
      toast.success(
        current.refund_policy && current.refund_policy !== "no_funds"
          ? "Campaña cancelada. Revisa la política de reembolso."
          : "Campaña cancelada.",
      );
      router.refresh();
    });

  return (
    <>
      <Button
        ref={triggerRef}
        shape="pill"
        quiet
        variant="danger"
        disabled={disabled || loading}
        title={disabled ? hint : undefined}
        onClick={() => setOpen(true)}
      >
        Cancelar campaña
      </Button>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title="¿Cancelar y reembolsar esta campaña?"
        body="La cancelación cierra el escrow. Si hay saldo bloqueado, el reembolso sigue el plan de la campaña."
        confirmLabel="Cancelar campaña"
        pendingLabel="Cancelando…"
        variant="danger"
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={submit}
      />
    </>
  );
}

function FilterChips({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-group">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className="mott-check-chip"
        >
          <span data-check="" className="flex overflow-hidden">
            <Icon name="check" size="md" />
          </span>
          {option.label}
        </button>
      ))}
    </div>
  );
}

function TxRow({ label, hash, title }) {
  return (
    <div className="record-tx">
      <Text as="span" variant="body-sm" tone="muted">
        {label}
      </Text>
      {hash ? (
        <span className="inline-flex flex-wrap items-center gap-group">
          <CopyHash hash={hash} label={"Hash de " + label.toLowerCase()} />
          <TxQrButton hash={hash} label={label + " · " + title} />
        </span>
      ) : (
        <Text as="span" variant="body-sm" tone="muted">
          Pendiente
        </Text>
      )}
    </div>
  );
}

export function TreasuryFilters({ payments, campaigns, demo }) {
  const [status, setStatus] = useState("all");
  const [channel, setChannel] = useState("all");
  const visible = payments.filter((item) => {
    if (status !== "all" && item.receipt_status !== status) return false;
    if (channel !== "all" && item.donation_channel !== channel) return false;
    return true;
  });

  return (
    <div className="grid gap-card">
      <div className="flex flex-wrap items-center justify-between gap-block">
        <FilterChips
          label="Estado del aporte"
          options={[
            { value: "all", label: "Todos" },
            { value: "ReceivedByFoundation", label: "En fundación" },
            { value: "EscrowFunded", label: "En escrow" },
          ]}
          value={status}
          onChange={setStatus}
        />
        <FilterChips
          label="Canal"
          options={[
            { value: "all", label: "Todo canal" },
            { value: "DirectToOrg", label: "Directo" },
            { value: "ViaFoundation", label: "Vía fundación" },
          ]}
          value={channel}
          onChange={setChannel}
        />
      </div>
      {!visible.length ? (
        <div className="panel">
          <Text variant="body-md" tone="muted">
            No hay aportes con esos filtros.
          </Text>
        </div>
      ) : (
        <ul className="record-list" role="list" aria-label="Aportes">
          {visible.map((item) => {
            const campaign = campaigns.find((entry) => entry.id === item.campaign_id);
            const hasEscrow = campaign?.escrow_status === "deployed" &&
              Boolean(campaign.trustless_contract_id);
            const acceptsForward = hasEscrow || (demo && item.simulated);
            const forwardHint = campaign?.status !== "Active"
              ? "El traslado requiere una campaña activa."
              : acceptsForward
                ? ""
                : "La organización debe activar el escrow para habilitar el traslado.";
            const inEscrow = item.receipt_status !== "ReceivedByFoundation";
            return (
              <li key={item.id} className="record">
                <div className="record-head">
                  <div className="record-title">
                    <h3 className="type-title-md">{item.title}</h3>
                    <Text variant="body-sm" tone="muted">
                      {item.donation_channel === "ViaFoundation"
                        ? "Vía Reciclando Sonrisas"
                        : "Directo al proyecto"}
                      {item.identity
                        ? " · " + item.identity.name + " (" + item.identity.document + ")"
                        : item.donation_channel === "ViaFoundation"
                          ? " · KYC pendiente"
                          : ""}
                    </Text>
                  </div>
                  <div className="flex flex-wrap items-center gap-block">
                    <span className="type-title-lg tabular-nums">
                      {cop(item.amount_cop)}
                    </span>
                    <span
                      className={
                        "receipt-status" +
                        (inEscrow ? " bg-primary-soft! text-on-primary-soft!" : "")
                      }
                    >
                      {inEscrow ? "En escrow" : "En fundación"}
                      {item.simulated && " · Simulado"}
                    </span>
                  </div>
                </div>
                {!item.simulated && (
                  <div className="grid gap-group">
                    <TxRow label="Fondeo" hash={item.stellar_tx_hash} title={item.title} />
                    {(item.donation_channel === "ViaFoundation" || item.funding_tx_hash) && (
                      <TxRow label="Traslado" hash={item.funding_tx_hash} title={item.title} />
                    )}
                  </div>
                )}
                {item.receipt_status === "ReceivedByFoundation" && (
                  <div className="flex flex-wrap items-center justify-end gap-group">
                    {forwardHint && (
                      <Text variant="body-sm" tone="muted">{forwardHint}</Text>
                    )}
                    <ForwardAction
                      path={"/admin/donations/" + item.id + "/forward"}
                      disabled={Boolean(forwardHint)}
                      hint={forwardHint}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
