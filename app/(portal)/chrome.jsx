"use client";
import { usePathname } from "next/navigation";

export default function PortalChrome({ header, banner, children }) {
  const pathname = usePathname() ?? "";
  const dashboard = pathname.startsWith("/dashboard");

  if (dashboard) {
    return (
      <div className="portal min-h-dvh">
        {banner}
        {children}
      </div>
    );
  }

  return (
    <div className="portal mx-auto w-full max-w-content px-gutter pb-layout">
      {header}
      {banner}
      <main>{children}</main>
    </div>
  );
}
