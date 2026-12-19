"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@quilla-design/ui/Button";
import Input from "@quilla-design/ui/Input";
import Select from "@quilla-design/ui/Select";
import Icon from "@quilla-design/ui/Icon";
import FormError from "@quilla-design/ui/FormError";
import Modal from "@quilla-design/modals/Modal";
import { cop } from "@/lib/navigation";
import { WalletError, signWithVarial, submitToTestnet } from "./wallet";

const channels = [
  { value: "DirectToOrg", label: "Directo al proyecto" },
  { value: "ViaFoundation", label: "A través de Reciclando Sonrisas" },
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

export default function DonateForm({ campaign, asset, horizonUrl, simulated }) {
  const [amount, setAmount] = useState("");
  const [channel, setChannel] = useState("DirectToOrg");
  const [legalName, setLegalName] = useState("");
  const [idDoc, setIdDoc] = useState("");
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState("review");
  const [message, setMessage] = useState("");
  // hash ya enviado a Testnet cuya conciliación falló: se reintenta sin volver a firmar
  const [pending, setPending] = useState(null);
  const router = useRouter();
  const busy = useRef(false);
  const reviewRef = useRef(null);
  // una clave por revisión: si el mismo aporte se prepara dos veces, el backend devuelve la misma intención
  const idempotencyKey = useRef(null);

  const via = channel === "ViaFoundation";
  const amountCop = Number(amount);
  const token = tokenAmount(amountCop, asset.copPerToken);
  const path = "/api/v1/projects/" + campaign.id + "/donations";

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
    if (busy.current) return; // bloquea el doble envío aunque lleguen dos clics seguidos
    busy.current = true;
    setMessage("");
    try {
      setStep("preparing");
      const data = await post({
        donation_channel: channel,
        amount_cop: amountCop,
        ...(via ? { donor_legal_name: legalName, donor_id_doc: idDoc } : {}),
        ...(simulated ? {} : { idempotency_key: idempotencyKey.current }),
      });
      if (!data.unsigned_xdr || !data.intent_id) return finish(data); // demo: aporte simulado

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

  const review = (event) => {
    event.preventDefault();
    setStep("review");
    setMessage("");
    setPending(null);
    idempotencyKey.current = crypto.randomUUID();
    setOpen(true);
  };

  const close = () => {
    if (!BUSY.has(step) && step !== "done") setOpen(false);
  };

  const remaining = Math.max(campaign.goal_cop - campaign.raised, 0);

  return (
    <>
      <form className="stack" onSubmit={review}>
        <Input
          name="amount_cop"
          label="Aporte en COP"
          type="number"
          inputMode="numeric"
          min={1}
          max={remaining || undefined}
          step={1}
          required
          value={amount}
          onChange={setAmount}
        />
        <p className="type-body-sm text-text-muted" aria-live="polite">
          {token
            ? `Equivale a ${token} ${asset.code} de prueba (1 ${asset.code} = ${cop(asset.copPerToken)}).`
            : `Falta por recaudar ${cop(remaining)}.`}
        </p>
        <Select
          label="Canal de aporte"
          options={channels}
          value={channel}
          onChange={setChannel}
        />
        {via ? (
          <div className="stack">
            <p className="type-body-md">
              Reciclando Sonrisas recibe el aporte en su cuenta puente y lo
              traslada al escrow del proyecto. Podrás pedir certificado fiscal
              después de su revisión manual.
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
        <Button ref={reviewRef} type="submit" shape="pill" variant="action">
          Revisar aporte
        </Button>
      </form>

      <Modal open={open} onClose={close} triggerRef={reviewRef}>
        <div className="stack w-[min(28rem,86vw)]">
          <h2 id="donate-title" className="type-title-lg">
            Confirma tu aporte
          </h2>
          <dl className="figures">
            <div>
              <dt className="type-label-md text-text-muted">Proyecto</dt>
              <dd className="type-title-md">{campaign.title}</dd>
            </div>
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
                {channels.find((c) => c.value === channel).label}
              </dd>
            </div>
          </dl>
          <p className="type-body-sm text-text-muted">
            {simulated
              ? "Demo local: no se abre Varial y el aporte queda simulado, sin fondos reales."
              : "Firmarás en Varial Wallet sobre Stellar Testnet. Renova nunca ve tu clave."}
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
            <Button
              shape="pill"
              disabled={BUSY.has(step) || step === "done"}
              onClick={close}
            >
              {step === "cancelled" || step === "error" ? "Editar aporte" : "Volver"}
            </Button>
            {step === "unconfirmed" ? (
              <Button shape="pill" variant="action" onClick={retryConfirm}>
                Reintentar confirmación
              </Button>
            ) : (
              <Button
                shape="pill"
                variant="action"
                disabled={BUSY.has(step) || step === "done" || !token}
                onClick={run}
              >
                {BUSY.has(step)
                  ? "Procesando…"
                  : step === "cancelled" || step === "error"
                    ? "Intentar de nuevo"
                    : simulated
                      ? "Confirmar aporte simulado"
                      : "Firmar en Varial"}
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
