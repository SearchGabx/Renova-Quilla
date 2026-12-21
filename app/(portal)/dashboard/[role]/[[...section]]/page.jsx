import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { session } from "@/lib/server/session";
import { destination, home, panels } from "@/lib/navigation";
import { validId } from "../../../shared";
import Organization from "../../organization";
import Admin from "../../admin";
import Donor from "../../donor";
import AccessDenied from "../../denied";
import Text from "@quilla-design/ui/Text";
import DashboardLoading from "../../loading";

const views = { org: Organization, admin: Admin, donor: Donor };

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
  if (user.role !== role) return <AccessDenied href={home(user.role)} />;
  if (!section.length) redirect(home(user.role));
  const [page, id] = section;
  // La academia ahora vive dentro de "Mi perfil".
  if (role === "org" && page === "academy") redirect("/dashboard/org/profile");
  const detail = role === "donor" && page === "donate";
  if (!Object.hasOwn(panels[role], page) && !detail) notFound();
  const allowedWithId =
    ["projects", "donations", "donate"].includes(page) ||
    (role === "admin" && page === "organizations");
  if (section.length > 2 || (detail && !id) || (id && !allowedWithId))
    notFound();
  if (id) validId(id);
  if (detail) redirect(destination(role, { projectId: id }));
  const View = views[role];
  const hideSectionTitle =
    Boolean(id) && ["projects", "organizations"].includes(page);
  return (
    <div className="stack">
      {!hideSectionTitle && (
        <Text as="h2" variant="headline-sm">
          {panels[role][page]}
        </Text>
      )}
      <View user={user} page={page} id={id} />
    </div>
  );
}

export default function Page(props) {
  return (
    <Suspense fallback={<DashboardLoading />}>
      <Dashboard {...props} />
    </Suspense>
  );
}
