import { Suspense } from "react";
import { connection } from "next/server";
import { projects } from "@/lib/server/projects";
import { PageLoading } from "../cards";
import ProjectDirectory from "../directory";

async function Directory() {
  await connection();
  return <ProjectDirectory items={await projects()} />;
}

export default function Page(props) {
  return (
    <div className="stack">
      <div className="row">
        <h1>Proyectos</h1>
        <a className="inline-link type-label-lg" href="/api/v1/public/reports/impact.pdf">
          Ver informe de impacto
        </a>
      </div>
      <Suspense fallback={<PageLoading />}>
        <Directory {...props} />
      </Suspense>
    </div>
  );
}
