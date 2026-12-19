import { Suspense } from "react";
import { organization, projects } from "@/lib/server/projects";
import { ProjectList, statusName, validId } from "../../shared";

async function Organization({ params }) {
  const orgId = validId((await params).orgId);
  const org = await organization({ params: { orgId } });
  const items = (await projects()).filter((p) => p.org_id === org.id);
  return (
    <div className="stack">
      <h1>{org.name}</h1>
      <p>Credencial RENOVA · {statusName(org.credential_status)}</p>
      <ProjectList items={items} />
    </div>
  );
}

export default function Page(props) {
  return (
    <Suspense fallback={<p role="status">Cargando…</p>}>
      <Organization {...props} />
    </Suspense>
  );
}
