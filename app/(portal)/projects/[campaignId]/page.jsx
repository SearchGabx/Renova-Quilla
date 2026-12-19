import { Suspense } from "react";
import Link from "next/link";
import { session } from "@/lib/server/session";
import { cop } from "@/lib/navigation";
import { project } from "@/lib/server/projects";
import { Balance, statusName, validId } from "../../shared";

async function Detail({ params }) {
  const campaignId = validId((await params).campaignId);
  const p = await project({ params: { campaignId } });
  const user = await session();
  return (
    <div className="stack max-w-reading mx-auto">
      <Link className="inline-link" href={"/organizations/" + p.org_id}>
        {p.organization}
      </Link>
      <h1>{p.title}</h1>
      <p>{p.public_summary}</p>
      <Balance item={p} />
      <p>
        {cop(p.locked)} protegidos · {cop(p.released)} liberados
      </p>
      {p.status === "Active" && (!user || user.role === "donor") && (
        <Link
          className="action"
          href={
            user ? "/dashboard/donor/donate/" + p.id : "/login?project=" + p.id
          }
        >
          Apoyar este proyecto
        </Link>
      )}
      <h2>Hitos</h2>
      {p.milestones.map((m) => (
        <div className="panel stack" key={m.id}>
          <div className="row">
            <strong>{m.title}</strong>
            {cop(m.amount_cop)} · {statusName(m.status)}
          </div>
          {m.evidence_hash && (
            <p className="type-body-sm">
              Hash de evidencia · {m.evidence_hash}
            </p>
          )}
          {m.release_tx_hash && (
            <a
              href={
                "https://stellar.expert/explorer/testnet/tx/" +
                m.release_tx_hash
              }
            >
              Ver liberación en Testnet
            </a>
          )}
        </div>
      ))}
    </div>
  );
}

export default function Page(props) {
  return (
    <Suspense fallback={<p role="status">Cargando…</p>}>
      <Detail {...props} />
    </Suspense>
  );
}
