import { Suspense } from "react";
import AccessPage from "../access";

export default function Login({ searchParams }) {
  return (
    <Suspense fallback={<p role="status">Cargando…</p>}>
      <AccessPage searchParams={searchParams} />
    </Suspense>
  );
}
