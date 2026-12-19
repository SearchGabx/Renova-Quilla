"use client";
import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import Button from "@quilla-design/ui/Button";
import Input from "@quilla-design/ui/Input";
import Icon from "@quilla-design/ui/Icon";
import PasswordField from "@quilla-design/ui/PasswordField";
import FormError from "@quilla-design/ui/FormError";
import ThemeModal from "@quilla-design/modals/ThemeModal";
import { useToast } from "@quilla-design/contexts/ToastContext";
import { useAsyncAction } from "@quilla-design/hooks/useAsyncAction";
import { destination } from "@/lib/navigation";

export function Appearance() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  return (
    <>
      <Button
        ref={ref}
        aria-label="Apariencia"
        variant="ghost"
        iconOnly
        shape="pill"
        onClick={() => setOpen(true)}
      >
        <Icon name="contrast" size="lg" />
      </Button>
      <ThemeModal open={open} triggerRef={ref} onClose={() => setOpen(false)} />
    </>
  );
}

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
  ["org", "Organización comunitaria", "groups"],
];

export function Access({ register = false, projectId }) {
  const [role, setRole] = useState("donor");
  return (
    <Action
      path={register ? "/auth/register" : "/auth/login"}
      label={register ? "Crear cuenta" : "Ingresar"}
      pending={register ? "Creando cuenta…" : "Ingresando…"}
      redirectTo={(user) => destination(user.role, projectId)}
    >
      {register && (
        <>
          {/* El administrador se crea fuera del registro: solo donante u organización */}
          <input type="hidden" name="role" value={role} />
          <div
            role="group"
            aria-labelledby="account-type"
            className="flex w-full flex-col gap-1"
          >
            <span id="account-type" className="type-body-sm text-text-muted">
              Tipo de cuenta
            </span>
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
                  <Icon name={icon} />
                  {text}
                </Button>
              ))}
            </div>
          </div>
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
        required
      />
      <PasswordField
        label="Contraseña · mínimo 8 caracteres"
        minLength={8}
        maxLength={72}
        name="password"
        autoComplete={register ? "new-password" : "current-password"}
        required
      />
    </Action>
  );
}

export function Donate({ id }) {
  const [via, setVia] = useState(false);
  return (
    <Action
      path={"/projects/" + id + "/donations"}
      label="Simular aporte"
      transform={(fields) => ({
        ...fields,
        amount_cop: Number(fields.amount_cop),
      })}
      redirectTo={(data) => "/dashboard/donor/donations/" + data.id}
    >
      <Input
        name="amount_cop"
        label="Aporte en COP"
        type="number"
        min={1}
        required
      />
      <label>
        Canal de aporte
        <select
          className="mott-field w-full"
          name="donation_channel"
          onChange={(e) => setVia(e.target.value === "ViaFoundation")}
        >
          <option value="DirectToOrg">Directo al proyecto</option>
          <option value="ViaFoundation">A través de Reciclando Sonrisas</option>
        </select>
      </label>
      {via ? (
        <>
          <p>
            La fundación trasladará el aporte al proyecto. Usa datos ficticios
            para ensayar el trámite fiscal.
          </p>
          <Input
            name="donor_legal_name"
            label="Nombre o razón social"
            required
            minLength={2}
          />
          <Input name="donor_id_doc" label="Documento" required minLength={4} />
        </>
      ) : (
        <p>El aporte directo genera un comprobante sin beneficio fiscal.</p>
      )}
    </Action>
  );
}
