"use client";
import Navbar from "@quilla-design/layout/Navbar";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import { panelItems, roleLabels, allowedActions } from "@/lib/navigation";
import { statusName } from "../shared";
import RenovaMark from "../renova-mark";

export default function DashboardShell({ user, children }) {
  const items = panelItems(user.role);
  const showRoleDetails = user.role !== "donor";

  return (
    <div className="flex min-h-dvh">
      <a className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50" href="#contenido-panel">
        Saltar al contenido
      </a>
      <Navbar
        items={items}
        logo={{
          icon: (
            <span className="renova-mark-rail">
              <RenovaMark className="renova-mark" />
            </span>
          ),
          href: "/",
        }}
        account
      />
      <div className="flex min-w-0 flex-1 flex-col px-gutter pb-28 pt-block md:pb-page">
        <header className="mb-block flex flex-col gap-section">
          <div className="stack min-w-0">
            {showRoleDetails && (
              <Text as="p" variant="label-lg" tone="muted">{roleLabels[user.role]}</Text>
            )}
            <Text as="h1" variant="headline-md" className="type-emphasis">
              {user.name ?? roleLabels[user.role]}
            </Text>
          </div>
          {showRoleDetails && (
            <>
              <div className="flex flex-wrap gap-group">
                <span className="inline-flex items-center gap-1 rounded-full bg-surface-mid px-3 py-1">
                  <Icon name="badge" size="sm" />
                  <Text as="span" variant="label-md">Rol · {roleLabels[user.role]}</Text>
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
              <Text variant="body-md" tone="muted">{allowedActions(user)}</Text>
            </>
          )}
        </header>
        <main id="contenido-panel" className="min-w-0 flex-1">
          {children}
        </main>
      </div>
    </div>
  );
}
