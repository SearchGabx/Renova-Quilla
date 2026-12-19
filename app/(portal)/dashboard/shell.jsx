"use client";
import { useRef, useState } from "react";
import Navbar from "@quilla-design/layout/Navbar";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import Button from "@quilla-design/ui/Button";
import ThemeModal from "@quilla-design/modals/ThemeModal";
import LogoutModal from "@quilla-design/modals/LogoutModal";
import { panelItems, roleLabels, allowedActions } from "@/lib/navigation";
import { statusName } from "../shared";

export default function DashboardShell({ user, children }) {
  const [themeOpen, setThemeOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const themeRef = useRef(null);
  const logoutRef = useRef(null);
  const items = panelItems(user.role);

  return (
    <div className="flex min-h-dvh">
      <a className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50" href="#contenido-panel">
        Saltar al contenido
      </a>
      <Navbar
        items={items}
        logo={{ icon: "volunteer_activism", href: "/" }}
        account
      />
      <div className="flex min-w-0 flex-1 flex-col px-gutter pb-28 pt-block md:pb-page">
        <header className="mb-block flex flex-col gap-section">
          <div className="row">
            <div className="stack min-w-0">
              <Text as="p" variant="label-lg" tone="muted">
                {roleLabels[user.role]}
              </Text>
              <Text as="h1" variant="headline-md" className="type-emphasis">
                {user.name ?? roleLabels[user.role]}
              </Text>
            </div>
            <div className="flex items-center gap-group">
              <Button
                ref={themeRef}
                aria-label="Apariencia"
                variant="ghost"
                iconOnly
                shape="pill"
                onClick={() => setThemeOpen(true)}
              >
                <Icon name="contrast" size="lg" />
              </Button>
              <Button
                ref={logoutRef}
                variant="ghost"
                onClick={() => setLogoutOpen(true)}
              >
                Cerrar sesión
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-group">
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-mid px-3 py-1">
              <Icon name="badge" size="sm" />
              <Text as="span" variant="label-md">
                Rol · {roleLabels[user.role]}
              </Text>
            </span>
            {user.role === "org" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-surface-mid px-3 py-1">
                <Icon name="verified" size="sm" />
                <Text as="span" variant="label-md">
                  Credencial RENOVA · {statusName(user.credential_status)}
                </Text>
              </span>
            )}
          </div>
          <Text variant="body-md" tone="muted">
            {allowedActions(user)}
          </Text>
        </header>
        <main id="contenido-panel" className="min-w-0 flex-1">
          {children}
        </main>
      </div>
      <ThemeModal
        open={themeOpen}
        triggerRef={themeRef}
        onClose={() => setThemeOpen(false)}
      />
      <LogoutModal
        open={logoutOpen}
        triggerRef={logoutRef}
        onClose={() => setLogoutOpen(false)}
      />
    </div>
  );
}
