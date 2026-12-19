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
import { home } from "@/lib/navigation";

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
      const data = await response.json();
      if (!response.ok) throw new Error(data.message);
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
    <form className="stack" onSubmit={submit}>
      {children}
      <FormError>{error}</FormError>
      <Button type="submit" shape="pill" variant={variant} disabled={loading}>
        {loading ? "Guardando…" : label}
      </Button>
    </form>
  );
}

export function Access({ register = false, projectId }) {
  const [role, setRole] = useState("donor");
  return (
    <Action
      path={register ? "/auth/register" : "/auth/login"}
      label={register ? "Crear cuenta" : "Ingresar"}
      redirectTo={(user) =>
        user.role === "donor" && projectId
          ? "/dashboard/donor/donate/" + projectId
          : home(user.role)
      }
    >
      {register && (
        <>
          <label>
            Tipo de cuenta
            <select
              name="role"
              className="mott-field w-full"
              value={role}
              onChange={(event) => setRole(event.target.value)}
            >
              <option value="donor">Donante</option>
              <option value="org">Organización comunitaria</option>
            </select>
          </label>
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

export function CampaignForm() {
  const [count, setCount] = useState(2);
  return (
    <Action
      path="/projects"
      label="Crear proyecto"
      transform={(fields) => ({
        title: fields.title,
        category: fields.category,
        public_summary: fields.public_summary,
        goal_cop: Number(fields.goal_cop),
        milestones: Array.from({ length: count }, (_, i) => ({
          title: fields["title" + i],
          amount_cop: Number(fields["amount" + i]),
        })),
      })}
    >
      <Input name="title" label="Título público" minLength={3} required />
      <Input name="category" label="Categoría" minLength={3} required />
      <Input
        name="public_summary"
        label="Resumen público sin datos personales"
        minLength={10}
        required
      />
      <Input
        name="goal_cop"
        type="number"
        min={1}
        label="Meta en COP"
        required
      />
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="cards">
          <Input
            name={"title" + i}
            label={"Hito " + (i + 1)}
            minLength={3}
            required
          />
          <Input
            name={"amount" + i}
            label="Presupuesto en COP"
            type="number"
            min={1}
            required
          />
        </div>
      ))}
      <div className="row">
        <Button
          quiet
          disabled={count >= 20}
          onClick={() => setCount(count + 1)}
        >
          Agregar hito
        </Button>
        <Button quiet disabled={count <= 1} onClick={() => setCount(count - 1)}>
          Quitar último
        </Button>
      </div>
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

export function Support({ path, submitted }) {
  return (
    <div className="stack">
      <details>
        <summary>Generar XML privado</summary>
        <Action
          path={path + "/invoice-xml"}
          label="Guardar soporte"
          transform={(fields) => ({
            ...fields,
            total_cop: Number(fields.total_cop),
          })}
        >
          <select
            className="mott-field"
            aria-label="Tipo de documento"
            name="doc_type"
          >
            <option value="quote">Cotización</option>
            <option value="invoice">Factura</option>
          </select>
          <Input
            name="supplier_nit"
            label="NIT ficticio del proveedor"
            pattern="[0-9]{6,12}"
            required
          />
          <Input name="item" label="Concepto" required />
          <Input
            name="total_cop"
            label="Total en COP"
            type="number"
            min={1}
            required
          />
        </Action>
      </details>
      {!submitted && (
        <details>
          <summary>Enviar evidencia</summary>
          <Action
            path={path + "/evidence"}
            label="Enviar a revisión"
            values={{ privacy_checked: true }}
          >
            <Input
              name="text"
              label="Descripción de prueba sin datos personales"
              minLength={5}
              required
            />
            <label>
              <input type="checkbox" required /> Revisé que el contenido esté
              libre de datos personales.
            </label>
          </Action>
        </details>
      )}
    </div>
  );
}
