import { Suspense } from "react";
import { redirect } from "next/navigation";
import { session } from "@/lib/server/session";
import DashboardShell from "./shell";
import DashboardLoading from "./loading";

async function DashboardFrame({ children }) {
  const user = await session();
  if (!user) redirect("/login");
  return <DashboardShell user={user}>{children}</DashboardShell>;
}

export default function DashboardLayout({ children }) {
  return (
    <Suspense fallback={<DashboardLoading />}>
      <DashboardFrame>{children}</DashboardFrame>
    </Suspense>
  );
}
