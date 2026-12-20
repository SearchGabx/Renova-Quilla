"use client";
import Navbar from "@quilla-design/layout/Navbar";
import Text from "@quilla-design/ui/Text";
import { panelItems, roleLabels } from "@/lib/navigation";
import RenovaMark from "../renova-mark";

export default function DashboardShell({ user, children }) {
  const items = panelItems(user.role);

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
        <header className="mb-block">
          <Text as="h1" variant="headline-md" className="type-emphasis">
            {user.name ?? roleLabels[user.role]}
          </Text>
        </header>
        <main id="contenido-panel" className="flex min-w-0 flex-1 flex-col">
          {children}
        </main>
      </div>
    </div>
  );
}
