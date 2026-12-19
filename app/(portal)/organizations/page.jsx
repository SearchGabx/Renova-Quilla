import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { organizations } from "@/lib/server/projects";
import { statusName } from "../shared";

async function Directory() {
  await connection();
  const items = await organizations();
  return (
    <div className="stack">
      <h1>Organizaciones</h1>
      {!items.length && <p>Aún no hay organizaciones acreditadas.</p>}
      {items.map((o) => (
        <Link className="panel row" key={o.id} href={"/organizations/" + o.id}>
          <h2>{o.name}</h2>Credencial RENOVA · {statusName(o.credential_status)}
        </Link>
      ))}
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
