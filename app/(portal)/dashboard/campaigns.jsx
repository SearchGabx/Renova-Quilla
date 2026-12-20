"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@quilla-design/ui/Button";
import Input from "@quilla-design/ui/Input";
import Select from "@quilla-design/ui/Select";
import Text from "@quilla-design/ui/Text";
import FormError from "@quilla-design/ui/FormError";
import { useToast } from "@quilla-design/contexts/ToastContext";
import { useAsyncAction } from "@quilla-design/hooks/useAsyncAction";
import { cop } from "@/lib/navigation";
import {
  api,
  signTransactionWithVarial,
  submitSignedXdr,
} from "@/lib/varial";
import { ConfirmModal } from "./credentials";
import { InvoiceModal } from "../invoice";

const categories = [
  { value: "Cultura", label: "Cultura" },
  { value: "Ambiente", label: "Ambiente" },
  { value: "Educación", label: "Educación" },
  { value: "Salud", label: "Salud" },
  { value: "Otro", label: "Otro" },
];

const emptyMilestone = () => ({ title: "", amount: "" });

export async function settleSigned(path, body) {
  let current = await api(path, "POST", body);
  while (current.unsigned_xdr || current.next_phase) {
    if (!current.unsigned_xdr && current.next_phase) {
      current = await api(path, "POST", { phase: current.next_phase });
      continue;
    }
    try {
      const signed = await signTransactionWithVarial(
        current.unsigned_xdr,
        current.signer_address,
      );
      const txHash = await submitSignedXdr(signed);
      current = await api(path, "POST", {
        intent_id: current.intent_id,
        status: "confirmed",
        tx_hash: txHash,
      });
    } catch (error) {
      if (current.intent_id && error.rejected) {
        await api(path, "POST", {
          intent_id: current.intent_id,
          status: "cancelled",
          reason: "firma_cancelada_en_varial",
        }).catch(() => {});
        throw new Error(
          "Firma cancelada en Varial Wallet. La operación no cambió.",
        );
      }
      throw error;
    }
  }
  return current;
}

function fileToBase64(file, onProgress) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    reader.onload = () => {
      onProgress(1);
      const result = String(reader.result ?? "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
    reader.readAsDataURL(file);
  });
}

export function CampaignForm() {
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Cultura");
  const [summary, setSummary] = useState("");
  const [goal, setGoal] = useState("");
  const [milestones, setMilestones] = useState([
    emptyMilestone(),
    emptyMilestone(),
  ]);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const { loading, error, run, setError } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();
  const sum = milestones.reduce(
    (total, item) => total + (Number(item.amount) || 0),
    0,
  );
  const goalValue = Number(goal) || 0;
  const balanced = goalValue > 0 && sum === goalValue;

  const updateMilestone = (index, patch) =>
    setMilestones((list) =>
      list.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );

  const ask = () => {
    if (title.trim().length < 3) {
      setError("El título público necesita al menos 3 caracteres.");
      return;
    }
    if (summary.trim().length < 10) {
      setError("El resumen público necesita al menos 10 caracteres.");
      return;
    }
    if (!balanced) {
      setError("Los hitos deben sumar exactamente la meta.");
      return;
    }
    if (milestones.some((item) => item.title.trim().length < 3)) {
      setError("Cada hito necesita un título de al menos 3 caracteres.");
      return;
    }
    setError("");
    setOpen(true);
  };

  const submit = () =>
    run(async () => {
      const created = await settleSigned("/projects", {
        title: title.trim(),
        category,
        public_summary: summary.trim(),
        goal_cop: goalValue,
        milestones: milestones.map((item) => ({
          title: item.title.trim(),
          amount_cop: Number(item.amount),
        })),
      });
      setOpen(false);
      toast.success(
        created.simulated
          ? "Campaña creada en modo demo."
          : "Campaña creada.",
      );
      router.push("/dashboard/org/projects/" + created.id);
      router.refresh();
    });

  return (
    <div className="stack">
      <Input
        label="Título público"
        value={title}
        onChange={setTitle}
        minLength={3}
        required
      />
      <Select
        label="Categoría"
        options={categories}
        value={category}
        onChange={setCategory}
      />
      <Input
        label="Resumen público sin datos personales"
        value={summary}
        onChange={setSummary}
        minLength={10}
        required
      />
      <Input
        label="Meta en COP"
        type="number"
        min={1}
        value={goal}
        onChange={setGoal}
        required
      />
      {milestones.map((item, index) => (
        <div key={index} className="panel stack">
          <Input
            label={"Hito " + (index + 1)}
            value={item.title}
            onChange={(value) => updateMilestone(index, { title: value })}
            minLength={3}
            required
          />
          <Input
            label="Presupuesto en COP"
            type="number"
            min={1}
            value={item.amount}
            onChange={(value) => updateMilestone(index, { amount: value })}
            required
          />
          <Button
            quiet
            disabled={milestones.length <= 1 || loading}
            onClick={() =>
              setMilestones((list) => list.filter((_, i) => i !== index))
            }
          >
            Quitar hito
          </Button>
        </div>
      ))}
      <Text variant="body-md">
        Suma de hitos · {cop(sum)} · Meta · {cop(goalValue)}
      </Text>
      {!balanced && (
        <Text variant="body-md" tone="muted">
          La suma de los hitos debe coincidir con la meta antes de crear la
          campaña.
        </Text>
      )}
      <div className="row">
        <Button
          quiet
          disabled={milestones.length >= 20 || loading}
          onClick={() => setMilestones((list) => [...list, emptyMilestone()])}
        >
          Agregar hito
        </Button>
        <Button
          ref={triggerRef}
          shape="pill"
          variant="action"
          disabled={loading || !balanced}
          onClick={ask}
        >
          Crear proyecto
        </Button>
      </div>
      <FormError>{error}</FormError>
      <ConfirmModal
        open={open}
        triggerRef={triggerRef}
        title="¿Crear esta campaña?"
        body="Se publicará con los hitos indicados. Si cancelas la firma en Varial, la campaña no se despliega."
        confirmLabel="Crear campaña"
        pendingLabel="Creando…"
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
        onConfirm={submit}
      />
    </div>
  );
}

export function MilestoneSupport({
  path,
  amount,
  status,
  invoiceId,
  validationStatus,
  project,
  milestone,
}) {
  const [docType, setDocType] = useState("quote");
  const [nit, setNit] = useState("");
  const [item, setItem] = useState("");
  const [total, setTotal] = useState(String(amount ?? ""));
  const [xml, setXml] = useState("");
  const [text, setText] = useState("");
  const [privacy, setPrivacy] = useState(false);
  const [fileError, setFileError] = useState("");
  const [progress, setProgress] = useState(0);
  const [xmlOpen, setXmlOpen] = useState(false);
  const [xmlDoc, setXmlDoc] = useState(null);
  const xmlTrigger = useRef(null);
  const { loading, error, run, setError } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();
  const closed = !["Pending", "Rejected", "Submitted"].includes(status);
  const canSubmitEvidence = ["Pending", "Rejected"].includes(status);

  const generateXml = () =>
    run(async () => {
      await api(path + "/invoice-xml", "POST", {
        mode: "generate",
        doc_type: docType,
        supplier_nit: nit.trim(),
        items: [
          {
            description: item.trim(),
            amount_cop: Number(total),
          },
        ],
      });
      toast.success("XML privado guardado. Queda pendiente de validación.");
      router.refresh();
    });

  const uploadXml = () =>
    run(async () => {
      if (!xml.trim()) {
        setError("Pega o carga el XML de soporte.");
        return;
      }
      await api(path + "/invoice-xml", "POST", {
        mode: "upload",
        xml: xml.trim(),
      });
      toast.success("XML cargado. Queda pendiente de validación.");
      setXml("");
      router.refresh();
    });

  const consultXml = () =>
    run(async () => {
      const doc = await api(path + "/invoice-xml", "GET");
      setXmlDoc(doc);
      setXmlOpen(true);
    });

  const sendText = () =>
    run(async () => {
      if (!privacy) {
        setError("Confirma que el soporte no incluye datos personales.");
        return;
      }
      await settleSigned(path + "/evidence", {
        privacy_checked: true,
        text: text.trim(),
      });
      toast.success("Evidencia enviada a revisión.");
      setText("");
      router.refresh();
    });

  const sendFile = (file) =>
    run(async () => {
      setFileError("");
      setProgress(0);
      if (!file) return;
      if (!privacy) {
        setFileError("Confirma que el archivo no incluye datos personales.");
        return;
      }
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        setFileError("Usa una imagen JPEG, PNG o WebP.");
        return;
      }
      if (file.size > 2_000_000) {
        setFileError("El archivo supera el tamaño permitido de 2 MB.");
        return;
      }
      const data = await fileToBase64(file, setProgress);
      await settleSigned(path + "/evidence", {
        privacy_checked: true,
        file: { mime_type: file.type, data },
      });
      toast.success("Evidencia enviada a revisión.");
      router.refresh();
    });

  if (closed) {
    // hito cerrado: solo se consulta el soporte, pero el modal también debe montarse aquí
    return invoiceId ? (
      <>
        <Button ref={xmlTrigger} quiet onClick={consultXml} disabled={loading}>
          Ver soporte · {validationStatus}
        </Button>
        <FormError>{error}</FormError>
      <InvoiceModal
        open={xmlOpen}
        triggerRef={xmlTrigger}
        onClose={() => setXmlOpen(false)}
        xml={xmlDoc?.xml}
        status={xmlDoc?.validation_status}
        project={project}
        milestone={milestone}
      />
      </>
    ) : null;
  }

  return (
    <div className="stack">
      <Text variant="title-sm">XML privado</Text>
      <Select
        label="Tipo de documento"
        options={[
          { value: "quote", label: "Cotización" },
          { value: "invoice", label: "Factura" },
        ]}
        value={docType}
        onChange={setDocType}
      />
      <Input
        label="NIT ficticio del proveedor"
        value={nit}
        onChange={setNit}
        pattern="[0-9]{6,12}"
      />
      <Input label="Concepto" value={item} onChange={setItem} />
      <Input
        label="Total en COP"
        type="number"
        min={1}
        value={total}
        onChange={setTotal}
      />
      <Button
        shape="pill"
        variant="action"
        disabled={loading}
        onClick={generateXml}
      >
        Generar XML
      </Button>
      <label className="flex w-full flex-col gap-1">
        <span className="type-body-sm text-text-muted">Cargar XML</span>
        <textarea
          className="mott-field w-full type-body-lg"
          rows={4}
          value={xml}
          onChange={(event) => setXml(event.target.value)}
        />
      </label>
      <Button quiet disabled={loading} onClick={uploadXml}>
        Subir XML
      </Button>
      {invoiceId && (
        <Button ref={xmlTrigger} quiet disabled={loading} onClick={consultXml}>
          Ver soporte · {validationStatus}
        </Button>
      )}
      {canSubmitEvidence && (
        <>
          <Text variant="title-sm">Evidencia privada</Text>
          <Input
            label="Descripción de prueba sin datos personales"
            value={text}
            onChange={setText}
            minLength={5}
          />
          <label className="flex items-center gap-group">
            <input
              type="checkbox"
              checked={privacy}
              onChange={(event) => setPrivacy(event.target.checked)}
            />
            Revisé que el contenido esté libre de datos personales.
          </label>
          <Button
            shape="pill"
            variant="action"
            disabled={loading}
            onClick={sendText}
          >
            Enviar texto a revisión
          </Button>
          <label className="flex w-full flex-col gap-1">
            <span className="type-body-sm text-text-muted">
              Imagen JPEG, PNG o WebP · máximo 2 MB
            </span>
            <input
              className="mott-field w-full"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={loading}
              onChange={(event) => sendFile(event.target.files?.[0])}
            />
          </label>
          {progress > 0 && progress < 1 && (
            <progress max={1} value={progress} aria-label="Progreso de carga" />
          )}
          <FormError>{fileError}</FormError>
        </>
      )}
      <FormError>{error}</FormError>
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
