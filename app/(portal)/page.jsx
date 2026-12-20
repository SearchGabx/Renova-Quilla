import { Suspense } from "react";
import Link from "next/link";
import Icon from "@quilla-design/ui/Icon";
import { connection } from "next/server";
import { projects } from "@/lib/server/projects";
import { cop } from "@/lib/navigation";
import { ProjectList } from "./shared";
import RenovaMark from "./renova-mark";

async function Home() {
  await connection();
  const list = process.env.DATABASE_URL ? await projects() : [];
  const raised = list.reduce((sum, project) => sum + project.raised, 0);
  return (
    <div className="stack">
      <section className="hero">
        <div className="grid justify-items-start gap-card">
          <RenovaMark className="renova-mark renova-mark-hero" title="RenovaQuilla" />
          <h1>Apoya proyectos de tu barrio</h1>
          <Link href="/projects" className="action">
            Explorar proyectos <Icon name="arrow_forward" />
          </Link>
        </div>
        <div className="impact stack">
          <div>
            <strong>{cop(raised)}</strong>
            <span>Recaudados</span>
          </div>
          <a
            className="inline-link type-label-lg"
            href="/api/v1/public/reports/impact.pdf"
          >
            Ver informe de impacto
          </a>
        </div>
      </section>
      <h2 className="mt-card">Proyectos comunitarios</h2>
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
