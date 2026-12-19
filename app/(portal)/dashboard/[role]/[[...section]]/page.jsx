import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { z } from "zod";
import { session } from "@/lib/server/session";
import { home, panels } from "@/lib/navigation";
import { Action } from "../../../forms";
import { validId } from "../../../shared";
import Organization from "../../organization";
import Admin from "../../admin";
import Donor from "../../donor";

const views = { org: Organization, admin: Admin, donor: Donor };
const labels = {
  org: "Organización",
  admin: "Reciclando Sonrisas",
  donor: "Donante",
};
async function Dashboard({ params }) {
  const { role, section = [] } = await params;
  const user = await session();
  if (!user) {
    // conserva el proyecto elegido para volver a él después de ingresar
    const [page, id] = section;
    const project =
      role === "donor" && page === "donate" && z.uuid().safeParse(id).success;
    redirect(project ? "/login?project=" + id : "/login");
  }
  if (user.role !== role || !section.length) redirect(home(user.role));
  const [page, id] = section;
  const detail = role === "donor" && page === "donate";
  if (!Object.hasOwn(panels[role], page) && !detail) notFound();
  if (
    section.length > 2 ||
    (detail && !id) ||
    (id && !["projects", "donations", "donate"].includes(page))
  )
    notFound();
  if (id) validId(id);
  const View = views[role];
  return (
    <div className="stack">
      <div className="row">
        <strong>{user.name ?? labels[role]}</strong>
        <Action
          path="/auth/logout"
          label="Cerrar sesión"
          pending="Cerrando sesión…"
          variant="ghost"
        />
      </div>
      <nav className="tabs type-label-lg">
        {Object.entries(panels[role]).map(([url, label]) => (
          <Link
            key={url}
            href={"/dashboard/" + role + "/" + url}
            aria-current={page === url ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      <h1>{detail ? "Apoyar un proyecto" : panels[role][page]}</h1>
      <View user={user} page={page} id={id} />
    </div>
  );
}

export default function Page(props) {
  return (
    <Suspense fallback={<p role="status">Cargando…</p>}>
      <Dashboard {...props} />
    </Suspense>
  );
}
