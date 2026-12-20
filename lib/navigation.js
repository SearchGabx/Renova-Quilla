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

export const panelIcons = {
  org: { profile: "person", academy: "school", projects: "folder_open" },
  donor: { donations: "volunteer_activism", impact: "monitoring" },
  admin: {
    organizations: "groups",
    milestones: "fact_check",
    treasury: "account_balance",
    audit: "history",
  },
};

export const roleLabels = {
  org: "Organización",
  admin: "Reciclando Sonrisas",
  donor: "Donante",
};

export function home(role) {
  return "/dashboard/" + role + "/" + Object.keys(panels[role])[0];
}

export function destination(role, { projectId, receiptId } = {}) {
  if (role === "donor" && receiptId) return "/dashboard/donor/donations/" + receiptId;
  if (role === "donor" && projectId) return "/projects/" + projectId + "?aportar=1";
  return home(role);
}

export function panelItems(role) {
  return Object.entries(panels[role] ?? {}).map(([section, label]) => ({
    icon: panelIcons[role][section],
    ariaLabel: label,
    href: "/dashboard/" + role + "/" + section,
  }));
}

export function allowedActions(user) {
  if (user.role === "admin") {
    return "Puedes revisar organizaciones, hitos, tesorería y auditoría.";
  }
  if (user.role === "donor") {
    return "Puedes consultar tus aportes y el impacto de los proyectos.";
  }
  if (user.credential_status === "Active") {
    return "Puedes crear campañas y enviar soportes de tus hitos.";
  }
  if (user.credential_status === "Revoked") {
    return "La credencial está revocada. Conservas el historial y no puedes abrir campañas nuevas.";
  }
  return "Completa la academia y espera la revisión para crear campañas.";
}

export function cop(value) {
  return new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value);
}
