export const panels = {
  org: { profile: "Mi perfil", academy: "Academia", projects: "Mis proyectos" },
  donor: { donations: "Mis aportes", impact: "Mi impacto" },
  admin: {
    organizations: "Organizaciones",
    milestones: "Hitos y soportes",
    treasury: "Tesorería",
    audit: "Auditoría",
  },
};

export function home(role) {
  return "/dashboard/" + role + "/" + Object.keys(panels[role])[0];
}

export function cop(value) {
  return new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value);
}
