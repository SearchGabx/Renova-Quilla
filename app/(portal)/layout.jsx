import Link from "next/link";
import { Suspense } from "react";
import Icon from "@quilla-design/ui/Icon";
import { session } from "@/lib/server/session";
import { home } from "@/lib/navigation";
import PortalChrome from "./chrome";
import { AuthButton } from "./auth";
import "./portal.css";

async function Account() {
  const user = await session();
  if (!user)
    return (
      <AuthButton className="action">
        Ingresar
        <Icon name="arrow_forward" />
      </AuthButton>
    );
  return (
    <Link className="action" href={home(user.role)}>
      Mi panel
      <Icon name="arrow_forward" />
    </Link>
  );
}

export default function Portal({ children }) {
  const account = (
    <Suspense fallback={null}>
      <Account />
    </Suspense>
  );

  return (
    <Suspense fallback={<div className="portal min-h-dvh">{children}</div>}>
      <PortalChrome account={account}>
        {children}
      </PortalChrome>
    </Suspense>
  );
}
