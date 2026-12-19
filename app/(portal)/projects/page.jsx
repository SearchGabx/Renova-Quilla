import { Suspense } from "react";
import { connection } from "next/server";
import { projects } from "@/lib/server/projects";
import { ProjectList } from "../shared";

async function Directory() {
  await connection();
  return (
    <div className="stack">
      <h1>Proyectos</h1>
      <ProjectList items={await projects()} />
    </div>
  );
}

export default function Page(props) {
  return (
    <Suspense fallback={<p role="status">Cargando…</p>}>
      <Directory {...props} />
    </Suspense>
  );
}
