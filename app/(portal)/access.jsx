import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { session } from "@/lib/server/session";
import { destination } from "@/lib/navigation";
import { Access } from "./forms";

export default async function AccessPage({ searchParams, register }) {
  const query = await searchParams;
  const projectId = z.uuid().safeParse(query.project).data;
  const receiptId = register ? undefined : z.uuid().safeParse(query.comprobante).data;
  // con la sesión abierta no tiene sentido volver a ingresar
  const user = await session();
  if (user) redirect(destination(user.role, { projectId, receiptId }));
  return (
    <div className="mx-auto w-full max-w-md panel stack">
      <h1>{register ? "Crear cuenta" : "Ingresar"}</h1>
      {receiptId ? (
        <p className="type-body-md text-text-muted">Ingresa para ver tu comprobante de aporte.</p>
      ) : projectId && (
        <p className="type-body-md text-text-muted">
          {register
            ? "Crea tu cuenta de donante y continúa con tu aporte al proyecto."
            : "Ingresa para continuar con tu aporte al proyecto."}
        </p>
      )}
      <Access register={register} projectId={projectId} receiptId={receiptId} />
      <div className="flex flex-wrap items-center gap-x-group type-body-md">
        {!register && <span className="text-text-muted">¿No tienes cuenta?</span>}
        <Link
          className="inline-link"
          href={
            (register ? "/login" : "/register") +
            (projectId ? "?project=" + projectId : "")
          }
        >
          {register ? "Ya tengo cuenta" : "Crea una cuenta"}
        </Link>
      </div>
    </div>
  );
}
