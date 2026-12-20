"use client";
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

export function AcademyDelivery({ path }) {
  const [answer, setAnswer] = useState("");
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const { loading, error, run, setError } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();

  const ask = () => {
    if (answer.trim().length < 3) {
      setError("Escribe una entrega de al menos 3 caracteres.");
      return;
    }
    setError("");
    setOpen(true);
  };

  const submit = () =>
    run(async () => {
      await api(path, "POST", { mock_deliverable: answer.trim() });
      setOpen(false);
      setAnswer("");
      toast.success("Entrega enviada. Queda pendiente de aprobación.");
      router.refresh();
    });

  return (
    <div className="stack">
      <Input
        label="Tu respuesta"
        name="mock_deliverable"
        minLength={3}
        required
        value={answer}
        onChange={setAnswer}
      />
      <FormError>{error}</FormError>
      <Button
        ref={triggerRef}
        shape="pill"
        variant="action"
        disabled={loading}
        onClick={ask}
      >
        Enviar entrega
      </Button>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title="¿Enviar esta entrega?"
        body="La fundación la revisará. Entregado no significa aprobado."
        confirmLabel="Confirmar entrega"
        pendingLabel="Enviando…"
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={submit}
      />
    </div>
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
      toast.success(courseName + " quedó aprobado.");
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
        Aprobar entrega
      </Button>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title={"¿Aprobar " + courseName + "?"}
        body="La entrega pasará de entregado a aprobado. La credencial solo se emite con 3 de 3."
        confirmLabel="Aprobar"
        pendingLabel="Aprobando…"
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={submit}
      />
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
    return api(path, "POST", {
      intent_id: prepared.intent_id,
      status: "confirmed",
      tx_hash: txHash,
    });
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

  if (grantBlocked) {
    return (
      <Text variant="body-md" tone="muted">
        La emisión se habilita con 3 de 3 cursos aprobados. Ahora hay{" "}
        {approvedCount} de 3. Entregado no cuenta como aprobado.
      </Text>
    );
  }

  return (
    <div className="stack">
      {!demo && !adminWallet && (
        <Text variant="body-md" tone="muted">
          Vincula la wallet del administrador en Testnet antes de firmar la
          credencial.
        </Text>
      )}
      {!demo && !orgWallet && (
        <Text variant="body-md" tone="muted">
          La organización debe vincular su wallet antes de emitir o revocar en
          Testnet.
        </Text>
      )}
      {demo && (
        <Text variant="body-md" tone="muted">
          En la demo local la emisión y la revocación se simulan. Si cancelas
          una firma de Varial, la credencial no cambia.
        </Text>
      )}
      <Button
        ref={triggerRef}
        shape="pill"
        variant={active ? "danger" : "action"}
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
    </div>
  );
}

export function WalletPanel({ address, demo }) {
  const [open, setOpen] = useState(false);
  const [demoAddress, setDemoAddress] = useState("");
  const triggerRef = useRef(null);
  const { loading, error, run, setError } = useAsyncAction();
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

  const saveDemoAddress = () =>
    run(async () => {
      if (!demoAddress.trim()) {
        setError("Escribe una dirección pública de Stellar.");
        return;
      }
      await api("/me/wallet", "PATCH", {
        stellar_address: demoAddress.trim(),
      });
      toast.success("Dirección de prueba guardada.");
      setDemoAddress("");
      router.refresh();
    });

  return (
    <div className="stack">
      <Text variant="body-md">Wallet · {address ?? "Sin vincular"}</Text>
      <Button
        ref={triggerRef}
        shape="pill"
        variant="action"
        disabled={loading}
        onClick={() => setOpen(true)}
      >
        Conectar Varial Wallet
      </Button>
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
      {demo && (
        <div className="stack">
          <Text variant="body-sm" tone="muted">
            En la demo local también puedes guardar una dirección de prueba sin
            firmar.
          </Text>
          <Input
            label="Dirección pública de Stellar"
            name="stellar_address"
            value={demoAddress}
            onChange={setDemoAddress}
          />
          <Button
            shape="pill"
            quiet
            disabled={loading}
            onClick={saveDemoAddress}
          >
            Guardar dirección de prueba
          </Button>
        </div>
      )}
      {!open && <FormError>{error}</FormError>}
    </div>
  );
}
