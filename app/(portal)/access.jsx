import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { session } from "@/lib/server/session";
import { destination } from "@/lib/navigation";
import { Access } from "./forms";

export default async function AccessPage({ searchParams, register }) {
  const projectId = z.uuid().safeParse((await searchParams).project).data;
  // con la sesión abierta no tiene sentido volver a ingresar
  const user = await session();
  if (user) redirect(destination(user.role, projectId));
  return (
    <div className="mx-auto w-full max-w-md panel stack">
      <h1>{register ? "Crear cuenta" : "Ingresar"}</h1>
      {projectId && (
        <p className="type-body-md text-text-muted">
          {register
            ? "Crea tu cuenta de donante y continúa con tu aporte al proyecto."
            : "Ingresa para continuar con tu aporte al proyecto."}
        </p>
      )}
      <Access register={register} projectId={projectId} />
      <Link
        className="inline-link"
        href={
          (register ? "/login" : "/register") +
          (projectId ? "?project=" + projectId : "")
        }
      >
        {register ? "Ya tengo cuenta" : "Crear una cuenta"}
      </Link>
    </div>
  );
}
