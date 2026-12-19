import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import Icon from "@quilla-design/ui/Icon";
import Text from "@quilla-design/ui/Text";
import { organizations } from "@/lib/server/projects";
import { CredentialBadge, EmptyPanel, PageLoading } from "../cards";

async function Directory() {
  await connection();
  const items = await organizations();
  if (!items.length)
    return <EmptyPanel>Aún no hay organizaciones acreditadas.</EmptyPanel>;
  return (
    <div className="cards">
      {items.map((o) => (
        <Link className="panel stack" key={o.id} href={"/organizations/" + o.id}>
          <div className="row">
            <span className="symbol">
              <Icon name="groups" size="lg" />
            </span>
            <Icon name="arrow_outward" />
          </div>
          <h2 className="type-title-lg">{o.name}</h2>
          <CredentialBadge status={o.credential_status} />
          <Text variant="body-md" tone="muted">
            {o.project_count === 1
              ? "1 proyecto publicado"
              : o.project_count + " proyectos publicados"}
          </Text>
        </Link>
      ))}
    </div>
  );
}

export default function Page(props) {
  return (
    <div className="stack">
      <h1>Organizaciones</h1>
      <Text variant="body-lg" tone="muted" className="max-w-reading">
        Organizaciones comunitarias que completaron la academia RENOVA. La
        credencial se verifica en el contrato renova_badge de Stellar Testnet.
      </Text>
      <Suspense fallback={<PageLoading />}>
        <Directory {...props} />
      </Suspense>
    </div>
  );
}
