"use client";
import { useId, useRef, useState } from "react";
import Button from "@quilla-design/ui/Button";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import Modal from "@quilla-design/modals/Modal";
import { Access } from "./forms";

const copy = {
  login: {
    title: "Ingresar",
    project: "Ingresa para continuar con tu aporte.",
    switchLabel: "Crea una cuenta",
  },
  register: {
    title: "Crear cuenta",
    project: "Crea tu cuenta para continuar con el aporte.",
    switchLabel: "Ya tengo cuenta",
  },
};

// Ingreso y registro en una modal. Las páginas /login y /register siguen existiendo para las redirecciones.
function AuthModal({ open, onClose, triggerRef, projectId }) {
  const [mode, setMode] = useState("login");
  const text = copy[mode];
  const titleId = useId();

  return (
    <Modal
      open={open}
      onClose={onClose}
      triggerRef={triggerRef}
      onCloseComplete={() => setMode("login")}
      labelledBy={titleId}
      className="portal-form-dialog"
    >
      {/* la modal se monta fuera de .portal: se envuelve para conservar los estilos del formulario */}
      <div className="portal grid gap-page">
        <header className="flex items-start justify-between gap-block">
          <div className="grid gap-group">
            <h2 id={titleId} className="form-dialog-title type-headline-md type-emphasis">
              {text.title}
            </h2>
            {projectId && <Text variant="body-md" tone="muted">{text.project}</Text>}
          </div>
          <Button
            variant="ghost"
            shape="pill"
            iconOnly
            className="shrink-0"
            aria-label="Cerrar"
            onClick={onClose}
          >
            <Icon name="close" filled={false} />
          </Button>
        </header>

        {/* key: al cambiar de modo el formulario empieza limpio */}
        <Access key={mode} register={mode === "register"} projectId={projectId} />

        <footer className="flex flex-wrap items-center justify-center gap-x-group border-t border-border pt-group">
          {mode === "login" && (
            <Text as="span" variant="body-md" tone="muted">¿No tienes cuenta?</Text>
          )}
          <button
            type="button"
            className="mott-text-link min-h-11 type-label-lg underline"
            onClick={() => setMode(mode === "login" ? "register" : "login")}
          >
            {text.switchLabel}
          </button>
        </footer>
      </div>
    </Modal>
  );
}

// Botón que abre la modal de acceso. `className` permite reutilizar los estilos del portal (p. ej. "action").
export function AuthButton({ projectId, className, children }) {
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
        projectId={projectId}
      />
    </>
  );
}
