"use client";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@quilla-design/ui/Button";
import Input from "@quilla-design/ui/Input";
import Icon from "@quilla-design/ui/Icon";
import FormError from "@quilla-design/ui/FormError";
import Modal from "@quilla-design/modals/Modal";
import { formatCopEdit, parseCopInput } from "@/lib/cop-input";
import { cop } from "@/lib/navigation";
import { WalletError, signWithVarial, submitToTestnet } from "./wallet";

const channels = [
  { value: "DirectToOrg", label: "Directo al proyecto", icon: "volunteer_activism" },
  { value: "ViaFoundation", label: "A través de Reciclando Sonrisas", icon: "groups" },
];

// COP → token de prueba con la misma aritmética del backend: BigInt en stroops, redondeo HALF_UP.
function tokenAmount(amountCop, copPerToken) {
  if (!Number.isSafeInteger(amountCop) || amountCop <= 0) return null;
  const numerator = BigInt(amountCop) * 10_000_000n;
  const rate = BigInt(copPerToken);
  let stroops = numerator / rate;
  if ((numerator % rate) * 2n >= rate) stroops += 1n;
  const whole = stroops / 10_000_000n;
  const fraction = (stroops % 10_000_000n).toString().padStart(7, "0");
  return whole.toString() + "." + fraction;
}

// Pasos que bloquean el formulario: mientras dura uno no se puede volver a enviar ni cerrar la ventana.
const BUSY = new Set(["preparing", "signing", "submitting", "confirming"]);

const stepText = {
  preparing: "Preparando la transacción con Renova…",
  signing: "Abre Varial Wallet y aprueba la firma. Esperando tu confirmación…",
  submitting: "Enviando la transacción firmada a Stellar Testnet…",
  confirming: "Confirmando el aporte con Renova…",
  done: "Aporte registrado. Abriendo tu comprobante…",
};

// La conciliación puede responder "submitted" mientras Testnet incluye la transacción: se consulta de nuevo.
const CONFIRM_TRIES = 6;
const CONFIRM_WAIT_MS = 2500;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export default function DonateForm({
  campaign, asset, horizonUrl, directEnabled, foundationEnabled, walletLinked, initiallyOpen, wallet,
}) {
  const [amount, setAmount] = useState("");
  const [channel, setChannel] = useState(directEnabled ? "DirectToOrg" : "ViaFoundation");
  const [legalName, setLegalName] = useState("");
  const [idDoc, setIdDoc] = useState("");
  const [open, setOpen] = useState(initiallyOpen);
  const [step, setStep] = useState("form");
  const [message, setMessage] = useState("");
  // hash ya enviado a Testnet cuya conciliación falló: se reintenta sin volver a firmar
  const [pending, setPending] = useState(null);
  const router = useRouter();
  const busy = useRef(false);
  const triggerRef = useRef(null);
  const titleRef = useRef(null);
  const titleId = useId();
  const amountId = useId();
  // una clave por revisión: si el mismo aporte se prepara dos veces, el backend devuelve la misma intención
  const idempotencyKey = useRef(null);

  const availableChannels = channels.filter(({ value }) =>
    value === "DirectToOrg" ? directEnabled : foundationEnabled,
  );
  const selectedChannel = availableChannels.find(({ value }) => value === channel);
  const via = channel === "ViaFoundation";
  const amountCop = parseCopInput(amount);
  const remaining = Math.max(campaign.goal_cop - campaign.raised, 0);
  const amountError = remaining === 0
    ? "El proyecto ya alcanzó su meta."
    : amount && !amountCop
      ? "Escribe un monto mayor a cero en pesos enteros."
      : amountCop > remaining
        ? `El aporte máximo es ${cop(remaining)}.`
        : "";
  const token = tokenAmount(amountCop, asset.copPerToken);
  const path = "/api/v1/projects/" + campaign.id + "/donations";
  const editing = step === "form";
  const locked = BUSY.has(step) || step === "done";

  useEffect(() => {
    titleRef.current?.focus();
  }, [editing]);

  const post = async (body) => {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      // la sesión caducó: se vuelve al mismo proyecto después de ingresar
      router.push("/login?project=" + campaign.id);
      throw new Error("Tu sesión terminó. Ingresa de nuevo para continuar.");
    }
    if (!response.ok) {
      const error = new Error(
        data.message ?? "Servicio temporalmente no disponible.",
      );
      error.status = response.status;
      throw error;
    }
    return data;
  };

  const finish = (data) => {
    setStep("done");
    router.push("/dashboard/donor/donations/" + data.id);
  };

  const confirm = async (intentId, txHash) => {
    setStep("confirming");
    setPending(null);
    try {
      for (let attempt = 1; attempt <= CONFIRM_TRIES; attempt += 1) {
        const data = await post({
          intent_id: intentId,
          status: "confirmed",
          tx_hash: txHash,
        });
        if (data.status === "confirmed" && data.id) return finish(data);
        if (attempt < CONFIRM_TRIES) await wait(CONFIRM_WAIT_MS);
      }
      // sigue "submitted": Testnet aún no incluye la transacción
      setPending({ intentId, txHash });
      setMessage("");
      setStep("unconfirmed");
    } catch (error) {
      if (error.status >= 400 && error.status < 500 && error.status !== 429) {
        // respuesta definitiva del backend (transacción fallida, intención caducada…): reintentar no cambia nada
        setMessage(error.message);
        setStep("error");
        return;
      }
      // red o servicio caído: la transacción puede estar en Testnet, se conserva el hash para reintentar
      setPending({ intentId, txHash });
      setMessage(error.message);
      setStep("unconfirmed");
    }
  };

  const run = async () => {
    if (busy.current || !walletLinked || !selectedChannel) return;
    busy.current = true;
    setMessage("");
    try {
      setStep("preparing");
      const data = await post({
        action: "prepare",
        donation_channel: channel,
        amount_cop: amountCop,
        ...(via ? { donor_legal_name: legalName, donor_id_doc: idDoc } : {}),
        idempotency_key: idempotencyKey.current,
      });
      if (data.network !== "TESTNET" || !data.unsigned_xdr || !data.intent_id) {
        throw new Error("Renova no pudo preparar la firma del aporte en Stellar Testnet.");
      }

      setStep("signing");
      let signed;
      try {
        signed = await signWithVarial({
          xdr: data.unsigned_xdr,
          networkPassphrase: data.network_passphrase,
          address: data.signer_address,
        });
      } catch (error) {
        await post({
          intent_id: data.intent_id,
          status: "cancelled",
          reason: error.kind === "cancelled" ? "user_rejected" : error.kind,
        }).catch(() => {});
        throw error;
      }

      setStep("submitting");
      let txHash;
      try {
        txHash = await submitToTestnet(
          horizonUrl,
          signed,
          data.network_passphrase,
        );
      } catch (error) {
        // resultado en duda: no se cancela, se concilia con el hash calculado
        if (error.kind === "pending") txHash = error.hash;
        else {
          await post({
            intent_id: data.intent_id,
            status: "cancelled",
            reason: "submit_failed",
          }).catch(() => {});
          throw error;
        }
      }
      await confirm(data.intent_id, txHash);
    } catch (error) {
      setMessage(error.message);
      // "cancelled" solo cuando la persona rechazó en Varial; extensión ausente, red o cuenta equivocada son errores
      setStep(
        error instanceof WalletError && error.kind === "cancelled"
          ? "cancelled"
          : "error",
      );
    } finally {
      busy.current = false;
    }
  };

  const retryConfirm = async () => {
    if (busy.current || !pending) return;
    busy.current = true;
    try {
      await confirm(pending.intentId, pending.txHash);
    } finally {
      busy.current = false;
    }
  };

  const changeAmount = (event) => {
    const input = event.currentTarget;
    const { inputType, data } = event.nativeEvent;
    const next = formatCopEdit({
      value: input.value,
      previous: amount,
      inputType,
      data,
      caret: input.selectionStart ?? input.value.length,
    });
    if (next.value !== input.value) {
      requestAnimationFrame(() => {
        if (document.activeElement === input && input.value === next.value) {
          input.setSelectionRange(next.caret, next.caret);
        }
      });
    }
    setAmount(next.value);
  };

  const review = (event) => {
    event.preventDefault();
    if (!walletLinked || !selectedChannel || !amountCop || amountError) return;
    setStep("review");
    setMessage("");
    idempotencyKey.current = crypto.randomUUID();
  };

  const close = () => {
    if (busy.current || locked) return;
    setOpen(false);
    const url = new URL(window.location.href);
    if (url.searchParams.has("aportar")) {
      url.searchParams.delete("aportar");
      window.history.replaceState(null, "", url);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="action self-start"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Apoyar este proyecto
      </button>
      <Modal
        open={open}
        onClose={close}
        triggerRef={triggerRef}
        labelledBy={titleId}
        className="portal-form-dialog"
      >
        <div className="portal grid gap-page">
          <header className="flex items-start justify-between gap-block">
            <div className="grid gap-group">
              <h2
                ref={titleRef}
                id={titleId}
                tabIndex={-1}
                className="form-dialog-title type-headline-md type-emphasis"
              >
                {editing ? "Apoyar este proyecto" : "Confirma tu aporte"}
              </h2>
              <p className="type-body-md text-text-muted">{campaign.title}</p>
            </div>
            <Button
              variant="ghost"
              shape="pill"
              iconOnly
              className="shrink-0"
              aria-label="Cerrar"
              disabled={locked}
              onClick={close}
            >
              <Icon name="close" filled={false} />
            </Button>
          </header>

          {availableChannels.length === 0 ? (
            <p className="type-body-md">Este proyecto aún no tiene un canal habilitado en Testnet.</p>
          ) : !walletLinked ? (
            <div className="stack">
              <p className="type-body-md">Vincula tu Varial Wallet para aportar en Stellar Testnet.</p>
              {wallet}
            </div>
          ) : editing ? (
            <>
              {wallet}
              <form className="stack" onSubmit={review}>
                <div className="grid gap-group">
                  <label htmlFor={amountId} className="type-body-sm text-text-muted">
                    Monto del aporte
                  </label>
                  <div className="relative">
                    <span aria-hidden="true" className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 type-title-md text-primary">$</span>
                    <input
                      id={amountId}
                      name="amount_cop"
                      className="donation-field donation-amount mott-field w-full type-title-lg tabular-nums"
                      type="text"
                      inputMode="numeric"
                      placeholder="0"
                      required
                      aria-invalid={Boolean(amountError)}
                      aria-describedby={`${amountId}-hint`}
                      value={amount}
                      onChange={changeAmount}
                    />
                    <span className="pointer-events-none absolute end-4 top-1/2 -translate-y-1/2 type-label-md text-text-muted">COP</span>
                  </div>
                  <p
                    id={`${amountId}-hint`}
                    className={amountError ? "type-body-sm text-danger" : "type-body-sm text-text-muted"}
                    aria-live="polite"
                  >
                    {amountError || (token
                      ? `Equivale a ${token} ${asset.code} de prueba (1 ${asset.code} = ${cop(asset.copPerToken)}).`
                      : `Falta por recaudar ${cop(remaining)}.`)}
                  </p>
                </div>
                <label className="grid gap-1">
                  <span className="type-body-sm text-text-muted">Canal de aporte</span>
                  <span className="relative">
                    <span className="pointer-events-none absolute start-3 top-1/2 inline-flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-secondary-soft text-on-secondary-soft">
                      <Icon name={selectedChannel?.icon} size="sm" />
                    </span>
                    <select
                      className="donation-field donation-channel mott-field w-full appearance-none truncate type-body-md"
                      value={channel}
                      onChange={(event) => setChannel(event.target.value)}
                    >
                      {availableChannels.map(({ value, label }) => (
                        <option key={value} value={value}>{label}</option>
                      ))}
                    </select>
                    <Icon
                      name="expand_more"
                      size="sm"
                      className="donation-chevron pointer-events-none absolute end-4 top-1/2 -translate-y-1/2 text-primary"
                    />
                  </span>
                </label>
                {via ? (
                  <div className="stack">
                    <p className="type-body-md">
                      Reciclando Sonrisas recibe el aporte en Testnet. El monto se suma
                      al proyecto cuando se confirma el traslado a su contrato.
                    </p>
                    <Input
                      name="donor_legal_name"
                      label="Nombre o razón social"
                      autoComplete="name"
                      required
                      minLength={2}
                      maxLength={120}
                      value={legalName}
                      onChange={setLegalName}
                    />
                    <Input
                      name="donor_id_doc"
                      label="Documento de identidad o NIT"
                      required
                      minLength={4}
                      maxLength={30}
                      value={idDoc}
                      onChange={setIdDoc}
                    />
                  </div>
                ) : (
                  <p className="type-body-md">
                    El aporte va directo al escrow del proyecto. Recibirás un
                    comprobante sin beneficio fiscal y no pedimos tus datos.
                  </p>
                )}
                <Button type="submit" shape="pill" variant="action" disabled={Boolean(amountError) || !selectedChannel}>
                  Revisar aporte
                </Button>
              </form>
            </>
          ) : (
            <div className="stack">
              <dl className="figures">
                <div>
                  <dt className="type-label-md text-text-muted">Monto</dt>
                  <dd className="type-title-md">{cop(amountCop || 0)}</dd>
                </div>
                <div>
                  <dt className="type-label-md text-text-muted">Token de prueba</dt>
                  <dd className="type-title-md">
                    {token ?? "—"} {asset.code}
                  </dd>
                </div>
                <div>
                  <dt className="type-label-md text-text-muted">Canal</dt>
                  <dd className="type-title-md">
                    {selectedChannel?.label}
                  </dd>
                </div>
              </dl>
              <p className="type-body-sm text-text-muted">
                Firmarás en Varial Wallet sobre Stellar Testnet.
              </p>

              <div role="status" aria-live="polite" className="stack">
                {stepText[step] && (
                  <p className="type-body-md inline-flex items-center gap-group">
                    <Icon name={step === "done" ? "check_circle" : "hourglass_top"} />
                    {stepText[step]}
                  </p>
                )}
                {step === "cancelled" && (
                  <p className="type-body-md">
                    Firma cancelada. Puedes revisar los datos o intentarlo de nuevo.
                  </p>
                )}
                {step === "unconfirmed" && pending && (
                  <p className="type-body-md break-all">
                    Enviaste la transacción {pending.txHash} a Stellar Testnet, pero
                    todavía no podemos confirmarla. Espera unos segundos y reintenta:
                    no se cobrará dos veces.
                  </p>
                )}
              </div>
              <FormError>{message}</FormError>

              <div className="row">
                {step !== "unconfirmed" && (
                  <Button shape="pill" disabled={locked} onClick={() => setStep("form")}>
                    Editar aporte
                  </Button>
                )}
                {step === "unconfirmed" ? (
                  <Button shape="pill" variant="action" onClick={retryConfirm}>
                    Reintentar confirmación
                  </Button>
                ) : (
                  <Button
                    shape="pill"
                    variant="action"
                    disabled={locked || !token || !selectedChannel}
                    onClick={run}
                  >
                    {BUSY.has(step)
                      ? "Procesando…"
                      : step === "cancelled" || step === "error"
                        ? "Intentar de nuevo"
                        : "Firmar en Varial"}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
