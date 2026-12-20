"use client";
import { useRef, useState } from "react";
import Button from "@quilla-design/ui/Button";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import Modal from "@quilla-design/modals/Modal";
import { Access } from "./forms";

const copy = {
  login: {
    icon: "waving_hand",
    title: "Hola de nuevo",
    lead: "Ingresa para seguir tus aportes o gestionar tu organización.",
    project: "Ingresa para continuar con tu aporte al proyecto.",
    switchText: "¿Aún no tienes cuenta?",
    switchLabel: "Crear una cuenta",
  },
  register: {
    icon: "volunteer_activism",
    title: "Únete a Renova",
    lead: "Apoya proyectos de tu barrio o publica los de tu organización.",
    project: "Crea tu cuenta de donante y continúa con tu aporte al proyecto.",
    switchText: "¿Ya tienes cuenta?",
    switchLabel: "Ingresar",
  },
};

// Ingreso y registro en una modal. Las páginas /login y /register siguen existiendo para las redirecciones.
export function AuthModal({ open, onClose, triggerRef, initialMode = "login", projectId }) {
  const [mode, setMode] = useState(initialMode);
  const text = copy[mode];
  const titleId = "auth-title";

  return (
    <Modal
      open={open}
      onClose={onClose}
      triggerRef={triggerRef}
      onCloseComplete={() => setMode(initialMode)}
      className="w-[min(28rem,92vw)] max-h-[92dvh] overflow-y-auto rounded-[32px]"
    >
      {/* la modal se monta fuera de .portal: se envuelve para conservar los estilos del formulario */}
      <div className="portal flex flex-col gap-page" role="group" aria-labelledby={titleId}>
        <div className="flex items-start gap-group">
          <span
            className="inline-flex size-12 shrink-0 items-center justify-center rounded-full"
            style={{
              background: "var(--color-secondary-soft)",
              color: "var(--color-on-secondary-soft)",
            }}
          >
            <Icon name={text.icon} size="lg" />
          </span>
          <div className="flex flex-1 flex-col gap-1">
            <h2 id={titleId} className="type-headline-sm type-emphasis text-text">
              {text.title}
            </h2>
            <Text variant="body-md" tone="muted">
              {projectId ? text.project : text.lead}
            </Text>
          </div>
          <Button
            variant="ghost"
            iconOnly
            shape="pill"
            aria-label="Cerrar"
            onClick={onClose}
          >
            <Icon name="close" />
          </Button>
        </div>

        {/* key: al cambiar de modo el formulario empieza limpio */}
        <Access key={mode} register={mode === "register"} projectId={projectId} />

        <div className="flex flex-wrap items-center justify-center gap-1 border-t border-border pt-section">
          <Text as="span" variant="body-md" tone="muted">
            {text.switchText}
          </Text>
          <Button
            quiet
            shape="pill"
            onClick={() => setMode(mode === "login" ? "register" : "login")}
          >
            {text.switchLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// Botón que abre la modal de acceso. `className` permite reutilizar los estilos del portal (p. ej. "action").
export function AuthButton({ mode = "login", projectId, className, children }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={className}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {children}
      </button>
      <AuthModal
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={ref}
        initialMode={mode}
        projectId={projectId}
      />
    </>
  );
}
