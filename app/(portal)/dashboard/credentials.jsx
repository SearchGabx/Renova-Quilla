"use client";
import { confirmSubmission } from "@/lib/confirm-submission";
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@quilla-design/ui/Button";
import Input from "@quilla-design/ui/Input";
import Text from "@quilla-design/ui/Text";
import FormError from "@quilla-design/ui/FormError";
import Modal from "@quilla-design/modals/Modal";
import { useToast } from "@quilla-design/contexts/ToastContext";
import { useAsyncAction } from "@quilla-design/hooks/useAsyncAction";
import {
  api,
  connectVarial,
  signMessageWithVarial,
  signTransactionWithVarial,
  submitSignedXdr,
} from "@/lib/varial";

export function ConfirmModal({
  open,
  triggerRef,
  title,
  body,
  confirmLabel,
  pendingLabel,
  variant = "action",
  loading,
  error,
  onClose,
  onConfirm,
  children,
}) {
  const titleId = useId();
  return (
    <Modal
      open={open}
      triggerRef={triggerRef}
      onClose={onClose}
      labelledBy={titleId}
      className="portal-form-dialog confirm-dialog"
    >
      <div className="portal grid gap-card">
        <div className="grid gap-group">
          <h2 id={titleId} className="form-dialog-title type-headline-md type-emphasis">
            {title}
          </h2>
          <Text variant="body-md" tone="muted">
            {body}
          </Text>
        </div>
        {children}
        <FormError>{error}</FormError>
        <div className="flex flex-wrap justify-end gap-group border-t border-border pt-block">
          <Button quiet onClick={onClose} disabled={loading}>
            Cancelar
          </Button>
          <Button
            variant={variant}
            shape="pill"
            disabled={loading}
            onClick={onConfirm}
          >
            {loading ? pendingLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function AcademyComplete({ path, courseName, rejected = false }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const { loading, error, run } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();

  const submit = () =>
    run(async () => {
      await api(path, "POST", {});
      setOpen(false);
      toast.success("Certificado generado. Queda pendiente de revisión.");
      router.refresh();
    });

  return (
    <>
      <Button
        ref={triggerRef}
        shape="pill"
        variant="action"
        disabled={loading}
        onClick={() => setOpen(true)}
      >
        {rejected ? "Volver a terminar el curso" : "Marcar curso como terminado"}
      </Button>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title={"¿Terminar " + courseName + "?"}
        body="Renova generará el certificado de este curso y lo enviará a revisión. Terminado no significa aceptado."
        confirmLabel="Generar certificado"
        pendingLabel="Generando…"
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={submit}
      />
    </>
  );
}

export function ModuleApprove({ path, courseName }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const { loading, error, run } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();

  const submit = () =>
    run(async () => {
      await api(path, "PATCH", {});
      setOpen(false);
      toast.success("Certificado de " + courseName + " aceptado.");
      router.refresh();
    });

  return (
    <>
      <Button
        ref={triggerRef}
        shape="pill"
        variant="action"
        onClick={() => setOpen(true)}
      >
        Aceptar
      </Button>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title={"¿Aceptar el certificado de " + courseName + "?"}
        body="El certificado quedará aceptado. La credencial solo se emite con 3 de 3."
        confirmLabel="Aceptar"
        pendingLabel="Aceptando…"
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={submit}
      />
    </>
  );
}

export function ModuleReject({ path, courseName }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const triggerRef = useRef(null);
  const { loading, error, run } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();

  const submit = () =>
    run(async () => {
      await api(path, "PATCH", { reason: reason.trim() || undefined });
      setOpen(false);
      setReason("");
      toast.success("Certificado de " + courseName + " rechazado.");
      router.refresh();
    });

  return (
    <>
      <Button
        ref={triggerRef}
        quiet
        shape="pill"
        variant="danger"
        onClick={() => setOpen(true)}
      >
        Rechazar
      </Button>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title={"¿Rechazar el certificado de " + courseName + "?"}
        body="La organización podrá marcar el curso como terminado otra vez y recibir un folio nuevo."
        confirmLabel="Rechazar"
        pendingLabel="Rechazando…"
        variant="danger"
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={submit}
      >
        <Input
          label="Motivo (opcional)"
          name="reason"
          maxLength={240}
          value={reason}
          onChange={setReason}
        />
      </ConfirmModal>
    </>
  );
}

async function settleCredential(path) {
  const prepared = await api(path, "POST", {});
  if (prepared.simulated || !prepared.unsigned_xdr) return prepared;

  try {
    const signed = await signTransactionWithVarial(
      prepared.unsigned_xdr,
      prepared.signer_address,
    );
    const txHash = await submitSignedXdr(signed);
    const submitted = await api(path, "POST", {
      intent_id: prepared.intent_id,
      status: "confirmed",
      tx_hash: txHash,
    });
    return await confirmSubmission(path, submitted, api);
  } catch (error) {
    if (prepared.intent_id && error.rejected) {
      await api(path, "POST", {
        intent_id: prepared.intent_id,
        status: "cancelled",
        reason: "admin_rejected_in_varial",
      }).catch(() => {});
      const cancelled = new Error(
        "Firma cancelada en Varial Wallet. La credencial no cambió.",
      );
      cancelled.rejected = true;
      throw cancelled;
    }
    throw error;
  }
}

export function CredentialAction({
  path,
  active,
  approvedCount,
  adminWallet,
  orgWallet,
  demo,
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const { loading, error, run } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();
  const ready = approvedCount === 3;
  const grantBlocked = !active && !ready;

  const submit = () =>
    run(async () => {
      const result = await settleCredential(path);
      setOpen(false);
      if (result.status === "cancelled") {
        toast.danger("Firma cancelada. La credencial no cambió.");
        return;
      }
      toast.success(
        active
          ? "Credencial revocada. El historial se conserva."
          : result.simulated
            ? "Credencial emitida en modo demo."
            : "Credencial emitida.",
      );
      router.refresh();
    });

  if (grantBlocked) return null;

  const missingWallet = !demo && (!adminWallet || !orgWallet);

  return (
    <>
      <Button
        ref={triggerRef}
        shape="pill"
        quiet={active}
        variant={active ? "danger" : "action"}
        disabled={missingWallet}
        title={
          !demo && !adminWallet
            ? "Vincula tu wallet de Testnet para firmar."
            : !demo && !orgWallet
              ? "La organización aún no vincula su wallet."
              : undefined
        }
        onClick={() => setOpen(true)}
      >
        {active ? "Revocar credencial" : "Emitir credencial"}
      </Button>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title={active ? "¿Revocar la credencial?" : "¿Emitir la credencial?"}
        body={
          active
            ? "La organización conservará el historial y no podrá abrir campañas nuevas."
            : "Solo se emite con tres cursos aprobados. Si cancelas la firma en Varial, la credencial no cambia."
        }
        confirmLabel={active ? "Revocar" : "Emitir"}
        pendingLabel={active ? "Revocando…" : "Emitiendo…"}
        variant={active ? "danger" : "action"}
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={submit}
      />
    </>
  );
}

// La organización solo ve si su wallet está vinculada; la llave pública no se muestra.
export function WalletPanel({ linked, address }) {
  const isLinked = linked ?? Boolean(address);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const { loading, error, run } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();

  const linkWithVarial = () =>
    run(async () => {
      const stellarAddress = await connectVarial();
      const challenge = await api("/me/wallet", "POST", {
        stellar_address: stellarAddress,
      });
      try {
        let payload;
        try {
          const signedXdr = await signTransactionWithVarial(
            challenge.challenge_xdr,
            stellarAddress,
          );
          payload = { signed_xdr: signedXdr };
        } catch (signError) {
          if (signError.rejected) throw signError;
          const signature = await signMessageWithVarial(
            challenge.challenge_message,
            stellarAddress,
          );
          payload = { signature };
        }
        await api("/me/wallet", "PATCH", {
          challenge_id: challenge.challenge_id,
          stellar_address: stellarAddress,
          network_passphrase: challenge.network_passphrase,
          ...payload,
        });
        setOpen(false);
        toast.success("Wallet vinculada con Varial.");
        router.refresh();
      } catch (signError) {
        if (challenge.challenge_id) {
          await api("/me/wallet", "PATCH", {
            challenge_id: challenge.challenge_id,
            status: "cancelled",
            reason: signError.rejected ? "user_rejected" : "firma_interrumpida",
          }).catch(() => {});
        }
        if (signError.rejected) {
          throw new Error(
            "Firma cancelada en Varial Wallet. La wallet no cambió.",
          );
        }
        throw signError;
      }
    });

  return (
    <div className="grid gap-group">
      <div className="record-head">
        <h4 className="type-title-md">Wallet Stellar</h4>
        <div className="flex flex-wrap items-center gap-group">
          <span
            className={
              "receipt-status" +
              (isLinked ? " bg-primary-soft! text-on-primary-soft!" : "")
            }
          >
            {isLinked ? "Vinculada" : "Sin vincular"}
          </span>
          <Button
            ref={triggerRef}
            shape="pill"
            variant={isLinked ? "default" : "action"}
            quiet={isLinked}
            disabled={loading}
            onClick={() => setOpen(true)}
          >
            {isLinked ? "Cambiar wallet" : "Conectar Varial"}
          </Button>
        </div>
      </div>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title="¿Vincular Varial Wallet?"
        body="Renova pedirá un reto de un solo uso. Si cancelas la firma, la wallet actual se conserva."
        confirmLabel="Conectar y firmar"
        pendingLabel="Esperando firma…"
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={linkWithVarial}
      />
      {!open && <FormError>{error}</FormError>}
    </div>
  );
}
