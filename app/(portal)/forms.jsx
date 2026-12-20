"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@quilla-design/ui/Button";
import Icon from "@quilla-design/ui/Icon";
import Input from "@quilla-design/ui/Input";
import PasswordField from "@quilla-design/ui/PasswordField";
import FormError from "@quilla-design/ui/FormError";
import { useToast } from "@quilla-design/contexts/ToastContext";
import { useAsyncAction } from "@quilla-design/hooks/useAsyncAction";
import { destination } from "@/lib/navigation";

export function Action({
  path,
  method = "POST",
  label,
  children,
  values,
  transform,
  redirectTo,
  variant = "action",
  pending = "Guardando…",
}) {
  const { loading, error, run } = useAsyncAction();
  const router = useRouter();
  const toast = useToast();
  const submit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    run(async () => {
      const fields = Object.fromEntries(new FormData(form));
      const body = transform ? transform(fields) : { ...fields, ...values };
      const response = await fetch("/api/v1" + path, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      // una respuesta sin JSON (proxy, caída del servidor) no debe mostrar un error del navegador
      const data = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(
          data.message ?? "Servicio temporalmente no disponible.",
        );
      if (redirectTo) {
        window.location.assign(redirectTo(data));
        return;
      }
      if (path === "/auth/logout") {
        window.location.replace("/");
        return;
      }
      form.reset();
      toast.success("Cambios guardados");
      router.refresh();
    });
  };
  return (
    <form className="stack" onSubmit={submit} aria-busy={loading}>
      {children}
      <FormError>{error}</FormError>
      <Button type="submit" shape="pill" variant={variant} disabled={loading}>
        {loading ? pending : label}
      </Button>
    </form>
  );
}

const accountTypes = [
  ["donor", "Donante", "favorite"],
  ["org", "Organización", "groups"],
];

export function Access({ register = false, projectId, receiptId }) {
  const [role, setRole] = useState("donor");
  return (
    <Action
      path={register ? "/auth/register" : "/auth/login"}
      label={register ? "Crear cuenta" : "Ingresar"}
      pending={register ? "Creando cuenta…" : "Ingresando…"}
      redirectTo={(user) => destination(user.role, { projectId, receiptId })}
    >
      {register && (
        <>
          {/* El administrador se crea fuera del registro: solo donante u organización */}
          <input type="hidden" name="role" value={role} />
          <fieldset className="min-w-0">
            <legend className="mb-group type-body-sm text-text-muted">
              Tipo de cuenta
            </legend>
            <div className="flex flex-wrap gap-group">
              {accountTypes.map(([value, text, icon]) => (
                <Button
                  key={value}
                  shape="pill"
                  variant={role === value ? "action" : "default"}
                  quiet={role !== value}
                  aria-pressed={role === value}
                  onClick={() => setRole(value)}
                >
                  <Icon name={icon} filled={false} />
                  {text}
                </Button>
              ))}
            </div>
          </fieldset>
          {role === "org" && (
            <Input
              label="Nombre público de la organización"
              name="name"
              minLength={2}
              maxLength={90}
              required
            />
          )}
        </>
      )}
      <Input
        label="Correo electrónico"
        name="email"
        type="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        required
      />
      <PasswordField
        label={register ? "Contraseña (mínimo 8 caracteres)" : "Contraseña"}
        minLength={8}
        maxLength={72}
        name="password"
        autoComplete={register ? "new-password" : "current-password"}
        required
      />
    </Action>
  );
}
