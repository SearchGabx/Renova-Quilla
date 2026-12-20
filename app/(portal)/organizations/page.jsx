import { Suspense } from "react";
import { connection } from "next/server";
import { organizations } from "@/lib/server/projects";
import { EmptyPanel, OrganizationCard, PageLoading } from "../cards";

async function Directory() {
  await connection();
  const items = await organizations();
  if (!items.length)
    return <EmptyPanel>Aún no hay organizaciones acreditadas.</EmptyPanel>;
  return (
    <div className="cards">
      {items.map((item) => (
        <OrganizationCard key={item.id} item={item} />
      ))}
    </div>
  );
}

export default function Page(props) {
  return (
    <div className="stack">
      <h1>Organizaciones</h1>
      <Suspense fallback={<PageLoading />}>
        <Directory {...props} />
      </Suspense>
    </div>
  );
}
