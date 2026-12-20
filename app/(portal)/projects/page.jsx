import { Suspense } from "react";
import { connection } from "next/server";
import { projects } from "@/lib/server/projects";
import { PageLoading } from "../cards";
import ProjectDirectory from "../directory";
import ImpactReport from "../reports/impact-report";

async function Directory() {
  await connection();
  return <ProjectDirectory items={await projects()} />;
}

export default function Page(props) {
  return (
    <div className="stack">
      <div className="row">
        <h1>Proyectos</h1>
        <Suspense fallback={null}>
          <ImpactReport />
        </Suspense>
      </div>
      <Suspense fallback={<PageLoading />}>
        <Directory {...props} />
      </Suspense>
    </div>
  );
}
