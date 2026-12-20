import { Suspense } from "react";
import Link from "next/link";
import Icon from "@quilla-design/ui/Icon";
import { connection } from "next/server";
import { projects } from "@/lib/server/projects";
import { cop } from "@/lib/navigation";
import { session } from "@/lib/server/session";
import { ProjectList } from "./shared";
import { AuthButton } from "./auth";

async function Home() {
  await connection();
  const list = process.env.DATABASE_URL ? await projects() : [];
  const user = process.env.DATABASE_URL ? await session() : null;
  const total = (key) => list.reduce((sum, p) => sum + p[key], 0);
  return (
    <div className="stack">
      <section className="hero">
        <div>
          <h1>Apoya proyectos de tu barrio</h1>
          <p>
            En Barranquilla, Reciclando Sonrisas prepara a las organizaciones y
            revisa cada entrega antes de liberar los aportes del proyecto.
          </p>
          <Link href="/projects" className="action">
            Explorar proyectos <Icon name="arrow_forward" />
          </Link>
        </div>
        <div className="impact stack">
          <div>
            <strong>{cop(total("raised"))}</strong>Recaudados en {list.length}{" "}
            proyectos
          </div>
          <div>
            <strong>{cop(total("released"))}</strong>Liberados por hitos
          </div>
          <a
            className="inline-link type-label-lg"
            href="/api/v1/public/reports/impact.pdf"
          >
            Ver informe de impacto
          </a>
        </div>
      </section>
      <div className="row mt-card">
        <h2>Proyectos comunitarios</h2>
        {!user && (
          <AuthButton mode="register" className="inline-link">
            Crear cuenta
          </AuthButton>
        )}
      </div>
      <ProjectList items={list.slice(0, 3)} />
    </div>
  );
}

export default function Page(props) {
  return (
    <Suspense fallback={<p role="status">Cargando…</p>}>
      <Home {...props} />
    </Suspense>
  );
}
