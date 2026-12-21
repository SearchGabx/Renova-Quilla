"use client";
import { createContext, useContext, useState } from "react";
import Icon from "@quilla-design/ui/Icon";
import Input from "@quilla-design/ui/Input";
import Text from "@quilla-design/ui/Text";

const Filters = createContext({
  needle: "",
  review: "all",
  credential: "all",
});

const fold = (value) =>
  value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

function FilterChips({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-group">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className="mott-check-chip"
        >
          <span data-check="" className="flex overflow-hidden">
            <Icon name="check" size="md" />
          </span>
          {option.label}
        </button>
      ))}
    </div>
  );
}

function matches(org, needle, review, credential) {
  if (needle && !fold(org.name).includes(needle)) return false;
  if (review === "pending" && !org.pending) return false;
  if (review === "rejected" && !org.rejected) return false;
  if (credential !== "all" && org.credential !== credential) return false;
  return true;
}

export function OrgDirectory({ orgs, pending, children }) {
  const [query, setQuery] = useState("");
  const [review, setReview] = useState(pending > 0 ? "pending" : "all");
  const [credential, setCredential] = useState("all");
  const needle = fold(query.trim());
  const visible = orgs.filter((org) => matches(org, needle, review, credential));
  const narrowed = Boolean(needle) || review !== "all" || credential !== "all";

  return (
    <Filters.Provider value={{ needle, review, credential }}>
      <div className="grid gap-card">
        <Input
          label="Buscar organización"
          value={query}
          onChange={setQuery}
          placeholder="Nombre de la organización"
        />
        <div className="flex flex-wrap items-center justify-between gap-block">
          <FilterChips
            label="Revisión de certificados"
            options={[
              { value: "pending", label: "Por revisar" },
              { value: "rejected", label: "Rechazadas" },
              { value: "all", label: "Todas" },
            ]}
            value={review}
            onChange={setReview}
          />
          <FilterChips
            label="Credencial"
            options={[
              { value: "all", label: "Toda credencial" },
              { value: "None", label: "Sin emitir" },
              { value: "Active", label: "Activa" },
              { value: "Revoked", label: "Revocada" },
            ]}
            value={credential}
            onChange={setCredential}
          />
        </div>
        <Text variant="body-md" tone="muted">
          {pending === 1
            ? "1 certificado por revisar"
            : pending + " certificados por revisar"}
          {narrowed ? " · " + visible.length + " de " + orgs.length : ""}
        </Text>
        {visible.length ? (
          <ul className="record-list" role="list">
            {children}
          </ul>
        ) : (
          <div className="panel">
            <Text variant="body-md" tone="muted">
              {needle && review === "all" && credential === "all"
                ? "No hay organizaciones con ese nombre."
                : "No hay organizaciones con esos filtros."}
            </Text>
          </div>
        )}
      </div>
    </Filters.Provider>
  );
}

export function OrgMatch({ name, pending, rejected, credential, children }) {
  const filters = useContext(Filters);
  if (!matches({ name, pending, rejected, credential }, filters.needle, filters.review, filters.credential)) {
    return null;
  }
  return children;
}

export function CertificateScope({ children }) {
  const { review } = useContext(Filters);
  return (
    <ul className="grid gap-group" role="list" data-certificate-filter={review}>
      {children}
    </ul>
  );
}
