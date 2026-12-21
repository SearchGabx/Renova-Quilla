import { notFound } from "next/navigation";
import { z } from "zod";

// Las tarjetas viven en cards.jsx (sin dependencias de servidor); se reexportan para los imports existentes.
export {
  Balance,
  CredentialBadge,
  EmptyPanel,
  Figures,
  ProjectCard,
  ProjectList,
  TxLink,
} from "./cards";

export function validId(id) {
  if (!z.uuid().safeParse(id).success) notFound();
  return id;
}

const statuses = {
  Active: "Activa",
  None: "Sin emitir",
  Revoked: "Revocada",
  pending: "Pendiente",
  completed: "En revisión",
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
