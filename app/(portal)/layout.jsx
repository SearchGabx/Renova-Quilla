import Link from "next/link";
import { Suspense } from "react";
import Icon from "@quilla-design/ui/Icon";
import { session } from "@/lib/server/session";
import { demo } from "@/lib/server/db";
import { home } from "@/lib/navigation";
import { Appearance } from "./forms";
import PortalChrome from "./chrome";
import { AuthButton } from "./auth";
import "./portal.css";

async function Account() {
  const user = await session();
  if (!user)
    return (
      <AuthButton className="action">
        Ingresar
        <Icon name="arrow_forward" />
      </AuthButton>
    );
  return (
    <Link className="action" href={home(user.role)}>
      Mi panel
      <Icon name="arrow_forward" />
    </Link>
  );
}

export default function Portal({ children }) {
  const header = (
    <header className="flex flex-wrap items-center gap-block py-card">
      <Link href="/" className="brand">
        <span>
          <Icon name="volunteer_activism" size="lg" />
        </span>
        Renova
      </Link>
      <nav className="links flex gap-card type-label-lg">
        <Link href="/projects">Proyectos</Link>
        <Link href="/organizations">Organizaciones</Link>
      </nav>
      <div className="ml-auto flex items-center gap-group">
        <Appearance />
        <Suspense fallback={null}>
          <Account />
        </Suspense>
      </div>
    </header>
  );

  const banner = demo ? (
    <p className="type-label-md text-text-muted mb-card px-gutter pt-block md:px-0 md:pt-0">
      Demo local · Aportes y credenciales simulados · Usa datos ficticios
    </p>
  ) : null;

  return (
    <Suspense fallback={<div className="portal min-h-dvh">{children}</div>}>
      <PortalChrome header={header} banner={banner}>
        {children}
      </PortalChrome>
    </Suspense>
  );
}
