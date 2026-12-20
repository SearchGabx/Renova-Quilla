"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@quilla-design/ui/Button";
import Input from "@quilla-design/ui/Input";
import Select from "@quilla-design/ui/Select";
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
    <div className="stack">
      <Text variant="body-md" tone="muted">
        Evidencia privada · enlace temporal
      </Text>
      <code>{hash}</code>
      <FormError>{error}</FormError>
      {payload?.text && <Text variant="body-md">{payload.text}</Text>}
      {payload?.data && (
        <img
          alt="Evidencia privada del hito"
          src={"data:" + (payload.mime_type ?? mimeType) + ";base64," + payload.data}
          className="max-w-full rounded-lg"
        />
      )}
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

  return (
    <div className="stack">
      <Button ref={xmlRef} quiet onClick={() => setXmlOpen(true)}>
        <Icon name="receipt_long" />
        Ver soporte · {xmlStatus[doc.validation_status] ?? doc.validation_status}
      </Button>
      {doc.validation_status === "pending" && (
        <>
          <Select
            label="Decisión del XML"
            options={[
              { value: "valid", label: "Validar XML" },
              { value: "rejected", label: "Rechazar XML" },
            ]}
            value={decision}
            onChange={setDecision}
          />
          <Button
            ref={triggerRef}
            shape="pill"
            variant={decision === "rejected" ? "danger" : "action"}
            onClick={() => setOpen(true)}
          >
            Confirmar revisión del XML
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
      await settleSigned(approvePath, {});
      setApproveOpen(false);
      toast.success("Hito aprobado y liberado.");
      router.refresh();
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

  return (
    <div className="stack">
      {!canApprove && (
        <Text variant="body-md" tone="muted">
          {approveHint}
        </Text>
      )}
      <Button
        ref={approveRef}
        shape="pill"
        variant="action"
        disabled={!canApprove || loading}
        onClick={() => setApproveOpen(true)}
      >
        Aprobar y liberar
      </Button>
      <Input
        label="Código del motivo, p. ej. FALTA_SOPORTE"
        value={reason}
        onChange={setReason}
      />
      <Button
        ref={rejectRef}
        shape="pill"
        variant="danger"
        disabled={loading}
        onClick={() => setRejectOpen(true)}
      >
        Rechazar entrega
      </Button>
      <FormError>{error}</FormError>
      <ConfirmModal
        open={approveOpen}
        triggerRef={approveRef}
        title="¿Aprobar y liberar este hito?"
        body="La aprobación y la liberación quedan registradas. En Testnet cada firma es independiente."
        confirmLabel="Aprobar y liberar"
        pendingLabel="Liberando…"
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
      />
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
    <div className="stack">
      {disabled && hint && (
        <Text variant="body-md" tone="muted">
          {hint}
        </Text>
      )}
      <Button
        ref={triggerRef}
        shape="pill"
        variant="action"
        disabled={disabled || loading}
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
    </div>
  );
}

export function CancelCampaign({ path, disabled, hint, demo }) {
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
    <div className="stack">
      {disabled && hint && (
        <Text variant="body-md" tone="muted">
          {hint}
        </Text>
      )}
      {demo && !disabled && (
        <Text variant="body-md" tone="muted">
          En la demo local solo se cancelan campañas sin aportes.
        </Text>
      )}
      <Button
        ref={triggerRef}
        shape="pill"
        variant="danger"
        disabled={disabled || loading}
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
    </div>
  );
}

export function TreasuryFilters({ payments, campaigns }) {
  const [status, setStatus] = useState("all");
  const [channel, setChannel] = useState("all");
  const visible = payments.filter((item) => {
    if (status !== "all" && item.receipt_status !== status) return false;
    if (channel !== "all" && item.donation_channel !== channel) return false;
    return true;
  });

  return (
    <div className="grid gap-card">
      <div className="grid gap-block sm:grid-cols-2">
      <Select
        label="Estado del aporte"
        options={[
          { value: "all", label: "Todos" },
          { value: "ReceivedByFoundation", label: "Recibido en Fundación" },
          { value: "EscrowFunded", label: "Protegido en escrow" },
        ]}
        value={status}
        onChange={setStatus}
      />
      <Select
        label="Canal"
        options={[
          { value: "all", label: "Todos" },
          { value: "DirectToOrg", label: "Directo al proyecto" },
          { value: "ViaFoundation", label: "A través de Reciclando Sonrisas" },
        ]}
        value={channel}
        onChange={setChannel}
      />
      </div>
      {!visible.length && (
        <Text variant="body-md" tone="muted">
          No hay aportes con esos filtros.
        </Text>
      )}
      {visible.length > 0 && (
      <ul className="record-list" role="list" aria-label="Aportes">
      {visible.map((item) => {
        const campaign = campaigns.find((entry) => entry.id === item.campaign_id);
        const canForward =
          item.receipt_status === "ReceivedByFoundation" &&
          campaign?.status === "Active";
        return (
          <li key={item.id} className="record">
            <div className="record-head">
              <div className="record-title">
                <h3 className="type-title-md">{item.title}</h3>
                <Text variant="body-sm" tone="muted">
                  {item.donation_channel === "ViaFoundation"
                    ? "A través de Reciclando Sonrisas"
                    : "Directo al proyecto"}
                </Text>
              </div>
              <div className="flex flex-wrap items-center gap-group">
                <span className="type-title-md tabular-nums">
                  {cop(item.amount_cop)}
                </span>
                <span className="receipt-status">
                  {item.receipt_status === "ReceivedByFoundation"
                    ? "Recibido en Fundación"
                    : "Protegido en escrow"}
                </span>
              </div>
            </div>
            {item.identity && (
              <Text variant="body-md">
                KYC manual · {item.identity.name} · {item.identity.document}
              </Text>
            )}
            {item.donation_channel === "ViaFoundation" && !item.identity && (
              <Text variant="body-md" tone="muted">
                KYC pendiente de revisión manual.
              </Text>
            )}
            {item.simulated ? (
              <Text variant="body-md" tone="muted">
                Aporte simulado. Las firmas de fondeo y traslado no están en
                Testnet.
              </Text>
            ) : (
              <div className="grid gap-group">
                <div className="record-tx">
                  <Text as="span" variant="body-sm" tone="muted">
                    Fondeo
                  </Text>
                  {item.stellar_tx_hash ? (
                    <span className="inline-flex flex-wrap items-center gap-group">
                      <CopyHash
                        hash={item.stellar_tx_hash}
                        label="Hash de fondeo"
                      />
                      <TxQrButton
                        hash={item.stellar_tx_hash}
                        label={"Fondeo · " + item.title}
                      />
                    </span>
                  ) : (
                    <Text as="span" variant="body-sm" tone="muted">
                      Pendiente
                    </Text>
                  )}
                </div>
                {(item.donation_channel === "ViaFoundation" ||
                  item.funding_tx_hash) && (
                  <div className="record-tx">
                    <Text as="span" variant="body-sm" tone="muted">
                      Traslado
                    </Text>
                    {item.funding_tx_hash ? (
                      <span className="inline-flex flex-wrap items-center gap-group">
                        <CopyHash
                          hash={item.funding_tx_hash}
                          label="Hash de traslado"
                        />
                        <TxQrButton
                          hash={item.funding_tx_hash}
                          label={"Traslado · " + item.title}
                        />
                      </span>
                    ) : (
                      <Text as="span" variant="body-sm" tone="muted">
                        Pendiente
                      </Text>
                    )}
                  </div>
                )}
              </div>
            )}
            {item.receipt_status === "ReceivedByFoundation" && (
              <ForwardAction
                path={"/admin/donations/" + item.id + "/forward"}
                disabled={!canForward}
                hint={
                  canForward
                    ? ""
                    : "Solo se traslada un aporte recibido mientras la campaña sigue activa."
                }
              />
            )}
          </li>
        );
      })}
      </ul>
      )}
    </div>
  );
}
