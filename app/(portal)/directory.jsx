"use client";
import { useMemo, useState } from "react";
import ChipSelect from "@quilla-design/ui/ChipSelect";
import { ProjectList } from "./cards";

// Directorio de campañas con filtro por categoría. Sin categorías elegidas se muestran todas.
export default function ProjectDirectory({ items }) {
  const [selected, setSelected] = useState([]);
  const categories = useMemo(
    () =>
      [...new Set(items.map((item) => item.category))]
        .sort((a, b) => a.localeCompare(b, "es"))
        .map((category) => ({ value: category, label: category })),
    [items],
  );
  const visible = selected.length
    ? items.filter((item) => selected.includes(item.category))
    : items;

  return (
    <div className="stack">
      {categories.length > 1 && (
        <ChipSelect
          label="Filtrar por categoría"
          options={categories}
          value={selected}
          onChange={setSelected}
        />
      )}
      {/* <p> y no Text: Text no reenvía aria-live, y el lector debe anunciar el nuevo total al filtrar */}
      <p className="type-label-md text-text-muted" aria-live="polite">
        {visible.length === 1 ? "1 proyecto" : visible.length + " proyectos"}
        {selected.length ? " en " + selected.join(", ") : ""}
      </p>
      <ProjectList
        items={visible}
        empty={
          items.length
            ? "Ningún proyecto coincide con el filtro."
            : "Aún no hay proyectos publicados."
        }
      />
    </div>
  );
}
