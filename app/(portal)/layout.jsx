import Link from "next/link";
import { Suspense } from "react";
import Icon from "@quilla-design/ui/Icon";
import { session } from "@/lib/server/session";
import { demo } from "@/lib/server/db";
import { home } from "@/lib/navigation";
import { Appearance } from "./forms";
import "./portal.css";

async function Account() {
  const user = await session();
  return (
    <Link className="action" href={user ? home(user.role) : "/login"}>
      {user ? "Mi panel" : "Ingresar"}
      <Icon name="arrow_forward" />
    </Link>
  );
}

export default function Portal({ children }) {
  return (
    <div className="portal mx-auto w-full max-w-content px-gutter pb-layout">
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
          {process.env.NODE_ENV === "development" && (
            <Link href="/docs">Quilla Design</Link>
          )}
        </nav>
        <div className="ml-auto flex items-center gap-group">
          <Appearance />
          <Suspense fallback={null}>
            <Account />
          </Suspense>
        </div>
      </header>
      {demo && (
        <p className="type-label-md text-text-muted mb-card">
          Demo local · Aportes y credenciales simulados · Usa datos ficticios
        </p>
      )}
      <main>{children}</main>
    </div>
  );
}
