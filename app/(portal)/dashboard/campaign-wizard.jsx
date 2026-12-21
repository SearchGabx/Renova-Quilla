"use client";
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@quilla-design/utils/cn";
import { pressHandlers } from "@quilla-design/animations/motion";
import { useContentSwap } from "@quilla-design/hooks/animations/useContentSwap";
import { useToast } from "@quilla-design/contexts/ToastContext";
import { useAsyncAction } from "@quilla-design/hooks/useAsyncAction";
import FullscreenModal from "@quilla-design/modals/FullscreenModal";
import Button from "@quilla-design/ui/Button";
import Icon from "@quilla-design/ui/Icon";
import Input from "@quilla-design/ui/Input";
import Text from "@quilla-design/ui/Text";
import FormError from "@quilla-design/ui/FormError";
import { cop } from "@/lib/navigation";
import { settleSigned } from "./campaigns";

const categories = [
  { value: "Cultura", icon: "theater_comedy" },
  { value: "Ambiente", icon: "eco" },
  { value: "Educación", icon: "school" },
  { value: "Salud", icon: "favorite" },
  { value: "Otro", icon: "category" },
];

const STEPS = [
  { key: "name", title: "¿Cómo se llama tu campaña?" },
  { key: "summary", title: "Cuéntanos de qué se trata" },
  { key: "goal", title: "¿Cuánto necesitas reunir?" },
  { key: "milestones", title: "Divide la meta en hitos" },
  { key: "review", title: "Revisa y publica" },
];

const emptyMilestone = () => ({ title: "", amount: "" });

// El estado guarda solo dígitos; el campo los muestra con separador de miles (1.500.000).
const digits = (value) => String(value).replace(/\D/g, "").replace(/^0+/, "").slice(0, 13);
const formatThousands = (value) => (value ? Number(value).toLocaleString("es-CO") : "");

function CampaignWizardModal({ open, onClose, triggerRef }) {
  const [step, setStep] = useState(0);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Cultura");
  const [summary, setSummary] = useState("");
  const [proposal, setProposal] = useState({ problem: "", profile: "", count: "", location: "" });
  const [goal, setGoal] = useState("");
  const [milestones, setMilestones] = useState([emptyMilestone(), emptyMilestone()]);
  const { loading, error, run, setError } = useAsyncAction();
  const toast = useToast();
  const router = useRouter();
  const summaryId = useId();
  const stepNodes = useRef({});
  const publicationKey = useRef(null);

  const { ref: viewportRef, shownKey: shown } = useContentSwap(step, {
    animate: open,
    onSwapped: (s) => stepNodes.current[s]?.focus(),
  });

  const goalValue = Number(goal) || 0;
  const sum = milestones.reduce((total, m) => total + (Number(m.amount) || 0), 0);
  const balanced = goalValue > 0 && sum === goalValue;
  const remaining = goalValue - sum;

  const valid = {
    name: title.trim().length >= 3,
    summary: summary.trim().length >= 10,
    goal: goalValue > 0,
    milestones:
      balanced &&
      milestones.every((m) => m.title.trim().length >= 3 && Number(m.amount) > 0),
    review: true,
  };
  const current = STEPS[step];
  const shownStep = STEPS[shown];
  const isLast = step === STEPS.length - 1;
  const canAdvance = valid[current.key] && !loading;

  const reset = () => {
    publicationKey.current = null;
    setStep(0);
    setTitle("");
    setCategory("Cultura");
    setSummary("");
    setProposal({ problem: "", profile: "", count: "", location: "" });
    setGoal("");
    setMilestones([emptyMilestone(), emptyMilestone()]);
    setError("");
  };

  const updateMilestone = (index, patch) =>
    setMilestones((list) => list.map((m, i) => (i === index ? { ...m, ...patch } : m)));

  const submit = () =>
    run(async () => {
      publicationKey.current ??= crypto.randomUUID();
      const created = await settleSigned("/projects", {
        action: "prepare",
        idempotency_key: publicationKey.current,
        title: title.trim(),
        category,
        public_summary: summary.trim(),
        problem_summary: proposal.problem.trim() || undefined,
        beneficiary_profile: proposal.profile.trim() || undefined,
        beneficiary_count: proposal.count ? Number(proposal.count) : undefined,
        location_label: proposal.location.trim() || undefined,
        goal_cop: goalValue,
        milestones: milestones.map((m) => ({
          title: m.title.trim(),
          amount_cop: Number(m.amount),
        })),
      });
      if (!created.trustless_contract_id) {
        throw new Error("Confirma el escrow en Stellar Testnet para publicar la campaña.");
      }
      toast.success("Campaña publicada con escrow activo.");
      onClose();
      router.push("/dashboard/org/projects/" + created.id);
      router.refresh();
    });

  const advance = () => {
    if (!canAdvance) return;
    setError("");
    if (isLast) submit();
    else setStep(step + 1);
  };

  const back = () => {
    if (step > 0 && !loading) {
      setError("");
      setStep(step - 1);
    }
  };

  // Enter avanza en los pasos de un solo campo
  const onKeyDown = (event) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.target.tagName === "TEXTAREA" || event.target.tagName === "BUTTON") return;
    if (shownStep.key === "milestones") return;
    event.preventDefault();
    advance();
  };

  return (
    <FullscreenModal
      open={open}
      onClose={loading ? undefined : onClose}
      onCloseComplete={reset}
      triggerRef={triggerRef}
      contentClassName="portal max-w-[560px]"
    >
      <div className="flex shrink-0 items-center justify-between gap-block">
        <div
          className="flex flex-1 gap-1"
          role="progressbar"
          aria-label="Progreso"
          aria-valuemin={1}
          aria-valuemax={STEPS.length}
          aria-valuenow={step + 1}
        >
          {STEPS.map((s, i) => (
            <span
              key={s.key}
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
            aria-label={shownStep.title}
            className="flex w-full flex-col gap-page outline-none"
          >
            <div className="flex flex-col items-center gap-group text-center">
              <h2 className="m-0 text-text type-display-sm md:type-display-md type-emphasis">
                {shownStep.title}
              </h2>
            </div>

            {shownStep.key === "name" && (
              <div className="flex flex-col gap-section">
                <Input
                  aria-label="Título público"
                  placeholder="Ej. Biblioteca comunitaria Río Abajo"
                  value={title}
                  onChange={setTitle}
                  maxLength={120}
                  autoFocus
                />
                <div role="group" aria-label="Categoría" className="flex flex-col gap-1">
                  <div className="flex flex-wrap justify-center gap-group">
                    {categories.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        aria-pressed={category === c.value}
                        onClick={() => setCategory(c.value)}
                        className="mott-check-chip gap-2 pl-3"
                        {...pressHandlers()}
                      >
                        <Icon name={c.icon} size="md" />
                        {c.value}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {shownStep.key === "summary" && (
              <div className="flex flex-col gap-1">
                <textarea
                  id={summaryId}
                  aria-label="Resumen público"
                  className="mott-field min-h-40 w-full resize-none type-body-lg placeholder:text-text-muted"
                  placeholder="¿Qué harás con los fondos y a quién beneficia?"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  maxLength={500}
                  autoFocus
                />
                <div className="grid gap-group pt-group">
                  <Text variant="label-lg">Ficha pública opcional</Text>
                  <Text variant="body-sm" tone="muted">Describe el proyecto sin incluir nombres ni datos personales.</Text>
                  {[
                    ["problem", "Problema que aborda", 300],
                    ["profile", "Perfil beneficiario", 200],
                    ["location", "Barrio o municipio", 120],
                  ].map(([key, label, limit]) => (
                    <label key={key} className="grid gap-1">
                      <span className="type-label-md">{label}</span>
                      <Input value={proposal[key]} maxLength={limit} onChange={(value) => setProposal((p) => ({ ...p, [key]: value }))} />
                    </label>
                  ))}
                  <label className="grid gap-1">
                    <span className="type-label-md">Cantidad estimada de beneficiarios</span>
                    <Input value={proposal.count} inputMode="numeric" maxLength={9} onChange={(value) => setProposal((p) => ({ ...p, count: digits(value).slice(0, 9) }))} />
                  </label>
                </div>
              </div>
            )}

            {shownStep.key === "goal" && (
              <label className="flex flex-col items-center gap-group">
                <span className="sr-only">Meta en pesos colombianos</span>
                <span className="flex w-full items-baseline justify-center gap-2 border-b-2 border-border pb-group transition-colors focus-within:border-primary">
                  <span className="type-display-md text-text-muted md:type-display-lg">$</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="0"
                    value={formatThousands(goal)}
                    onChange={(e) => setGoal(digits(e.target.value))}
                    autoFocus
                    size={Math.max(formatThousands(goal).length, 1)}
                    className="min-w-0 max-w-full bg-transparent text-center text-text outline-none tabular-nums type-display-md type-emphasis placeholder:text-text-muted md:type-display-lg"
                  />
                </span>
                <Text as="span" variant="title-md" tone="muted">
                  COP
                </Text>
              </label>
            )}

            {shownStep.key === "milestones" && (
              <div className="flex flex-col gap-page">
                <div className="flex flex-col items-center gap-group" aria-live="polite">
                  <Text
                    as="p"
                    variant="headline-md"
                    className={cn("type-emphasis tabular-nums", balanced && "text-primary")}
                  >
                    {balanced
                      ? "¡Cuadra con la meta!"
                      : remaining > 0
                        ? "Faltan " + cop(remaining)
                        : "Sobran " + cop(-remaining)}
                  </Text>
                  <span className="h-1.5 w-full max-w-60 overflow-hidden rounded-full bg-surface-high">
                    <span
                      className={cn(
                        "block h-full rounded-full transition-[width] duration-500",
                        remaining < 0 ? "bg-danger" : "bg-primary",
                      )}
                      style={{ width: Math.min(goalValue ? (sum / goalValue) * 100 : 0, 100) + "%" }}
                    />
                  </span>
                  <Text as="p" variant="body-md" tone="muted" className="tabular-nums">
                    {cop(sum)} de {cop(goalValue)}
                  </Text>
                </div>

                <ol className="flex flex-col gap-block" role="list">
                  {milestones.map((m, index) => (
                    <li key={index} className="flex items-center gap-block">
                      <Text as="span" variant="title-lg" tone="muted" className="w-5 shrink-0 text-center tabular-nums">
                        {index + 1}
                      </Text>
                      <div className="flex min-w-0 flex-1 flex-col gap-group sm:flex-row">
                        <div className="min-w-0 flex-1">
                          <Input
                            aria-label={"Hito " + (index + 1)}
                            placeholder="Qué se logra"
                            value={m.title}
                            onChange={(value) => updateMilestone(index, { title: value })}
                          />
                        </div>
                        <div className="sm:w-44">
                          <Input
                            aria-label={"Presupuesto del hito " + (index + 1)}
                            inputMode="numeric"
                            autoComplete="off"
                            placeholder="$ 0"
                            value={m.amount ? "$ " + formatThousands(m.amount) : ""}
                            onChange={(value) => updateMilestone(index, { amount: digits(value) })}
                          />
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        iconOnly
                        shape="pill"
                        disabled={milestones.length <= 1}
                        onClick={() =>
                          setMilestones((list) => list.filter((_, i) => i !== index))
                        }
                        aria-label={"Quitar hito " + (index + 1)}
                        className="size-(--control-size-md) shrink-0 p-0 text-text-muted"
                      >
                        <Icon name="close" size="md" />
                      </Button>
                    </li>
                  ))}
                </ol>

                <Button
                  variant="ghost"
                  shape="pill"
                  className="gap-2 self-center"
                  disabled={milestones.length >= 20}
                  onClick={() => setMilestones((list) => [...list, emptyMilestone()])}
                >
                  <Icon name="add" size="md" />
                  Agregar hito
                </Button>
              </div>
            )}

            {shownStep.key === "review" && (
              <div className="flex flex-col gap-block rounded-2xl bg-surface-low/70 p-block">
                <div className="flex flex-col gap-1">
                  <Text as="span" variant="label-md" tone="muted">
                    {category}
                  </Text>
                  <Text as="h3" variant="headline-md" className="type-emphasis">
                    {title.trim()}
                  </Text>
                  <Text variant="body-md" tone="muted">
                    {summary.trim()}
                  </Text>
                  {proposal.problem && <Text variant="body-md">Problema · {proposal.problem.trim()}</Text>}
                  {proposal.profile && <Text variant="body-md">Beneficiarios · {proposal.profile.trim()}</Text>}
                  {proposal.count && <Text variant="body-md">Cantidad estimada · {proposal.count}</Text>}
                  {proposal.location && <Text variant="body-md">Ubicación · {proposal.location.trim()}</Text>}
                </div>
                <ol className="flex flex-col border-t border-border pt-group" role="list">
                  {milestones.map((m, i) => (
                    <li key={i} className="flex justify-between gap-group py-1">
                      <Text as="span" variant="body-md">
                        {i + 1}. {m.title.trim()}
                      </Text>
                      <Text as="span" variant="body-md" className="tabular-nums">
                        {cop(Number(m.amount))}
                      </Text>
                    </li>
                  ))}
                </ol>
                <div className="flex justify-between gap-group border-t border-border pt-group">
                  <Text as="span" variant="title-md">
                    Meta
                  </Text>
                  <Text as="span" variant="title-md" className="tabular-nums">
                    {cop(goalValue)}
                  </Text>
                </div>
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
          <Button
            variant="action"
            shape="pill"
            className="gap-2"
            onClick={advance}
            disabled={!canAdvance}
            {...pressHandlers()}
          >
            <Icon name="rocket_launch" size="md" />
            {loading ? "Publicando…" : "Publicar campaña"}
          </Button>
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

export function CampaignForm() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  return (
    <>
      <Button
        ref={triggerRef}
        variant="action"
        shape="pill"
        className="gap-2 self-start"
        onClick={() => setOpen(true)}
        {...pressHandlers()}
      >
        <Icon name="add" size="md" />
        Crear campaña
      </Button>
      <CampaignWizardModal
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={triggerRef}
      />
    </>
  );
}
