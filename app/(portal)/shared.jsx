import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import Icon from "@quilla-design/ui/Icon";
import { cop } from "@/lib/navigation";

export function validId(id) {
  if (!z.uuid().safeParse(id).success) notFound();
  return id;
}

export function Balance({ item }) {
  return (
    <div className="stack">
      <progress
        max={item.goal_cop}
        value={item.raised}
        aria-label="Avance de la campaña"
      />
      <div className="row type-body-md">
        <strong>{cop(item.raised)} recaudados</strong>
        <span>Meta {cop(item.goal_cop)}</span>
      </div>
    </div>
  );
}

export function ProjectList({ items, base = "/projects/" }) {
  if (!items.length)
    return (
      <div className="panel">
        <p className="type-body-md text-text-muted">No hay proyectos disponibles.</p>
      </div>
    );
  const symbols = {
    Cultura: "music_note",
    Ambiente: "eco",
    Educación: "auto_stories",
  };
  return (
    <div className="cards">
      {items.map((item) => (
        <Link key={item.id} className="panel stack" href={base + item.id}>
          <div className="row">
            <span className="symbol">
              <Icon
                name={symbols[item.category] ?? "volunteer_activism"}
                size="lg"
              />
            </span>
            <span className="type-label-lg">{item.category}</span>
          </div>
          <h3>{item.title}</h3>
          <p className="type-body-md text-text-muted flex-1">
            {item.public_summary}
          </p>
          <Balance item={item} />
          <div className="row type-label-lg">
            {item.organization}
            <Icon name="arrow_outward" />
          </div>
        </Link>
      ))}
    </div>
  );
}

const statuses = {
  Active: "Activa",
  None: "Sin emitir",
  Revoked: "Revocada",
  pending: "Pendiente",
  completed: "Entregado",
  approved: "Aprobado",
  Submitted: "En revisión",
  Pending: "Pendiente",
  Released: "Liberado",
  Approved: "Aprobado",
  Rejected: "Rechazado",
  Disputed: "En disputa",
  valid: "Válido",
  rejected: "Rechazado",
  EscrowFunded: "Protegido en escrow",
  ReceivedByFoundation: "Recibido en Fundación",
  Cancelled: "Cancelada",
};
export const statusName = (value) => statuses[value] ?? value;
