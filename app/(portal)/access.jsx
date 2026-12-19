import Link from "next/link";
import { z } from "zod";
import { Access } from "./forms";

export default async function AccessPage({ searchParams, register }) {
  const projectId = z.uuid().safeParse((await searchParams).project).data;
  return (
    <div className="mx-auto max-w-md panel stack">
      <h1>{register ? "Crear cuenta" : "Ingresar"}</h1>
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
