import { Suspense } from "react";
import { connection } from "next/server";
import Text from "@quilla-design/ui/Text";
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
      <h1>Proyectos</h1>
      <Text variant="body-lg" tone="muted" className="max-w-reading">
        Campañas comunitarias con escrow por hitos. Cada aporte queda protegido
        hasta que Reciclando Sonrisas revisa la entrega y libera el hito.
      </Text>
      <a
        className="inline-link self-start"
        href="/api/v1/public/reports/impact.pdf"
      >
        Ver informe de impacto imprimible
      </a>
      <Suspense fallback={<PageLoading />}>
        <Directory {...props} />
      </Suspense>
    </div>
  );
}
