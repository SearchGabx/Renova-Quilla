"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import Icon from "@quilla-design/ui/Icon";

export default function PortalChrome({ account, children }) {
  const pathname = usePathname() ?? "";
  if (pathname.startsWith("/dashboard")) {
    return <div className="portal min-h-dvh">{children}</div>;
  }

  return (
    <div
      className="portal mx-auto w-full max-w-content px-gutter pb-layout"
      data-public-portal=""
    >
      <header className="flex flex-wrap items-center gap-block py-card">
        <Link href="/" className="brand">
          <span>
            <Icon name="volunteer_activism" size="lg" />
          </span>
          Renova
        </Link>
        <nav className="links flex gap-card type-label-lg">
          <Link href="/projects">Proyectos</Link>
          <Link href="/organizations">Organizaciones</Link>
        </nav>
        <div className="ml-auto">{account}</div>
      </header>
      <main>{children}</main>
    </div>
  );
}
