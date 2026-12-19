import { ZodError, z } from "zod";
import { connection } from "next/server";
import { session } from "./session";
import { ApiError, check, demo } from "./db";

export function endpoint(roles, handler, simulated = false) {
  return async (request, context) => {
    await connection();
    try {
      const writing = request.method !== "GET";
      if (writing) {
        const origin = request.headers.get("origin");
        const host = request.headers.get("host");
        const protocol = new URL(request.url).protocol;
        check(
          !origin || origin === `${protocol}//${host}`,
          "Origen inválido.",
          403,
        );
      }
      const user = roles.length ? await session() : null;
      if (roles.length) {
        check(user, "Inicia sesión.", 401);
        check(roles.includes(user.role), "Acceso denegado.", 403);
      }
      if (simulated) check(demo, "Integración de Testnet pendiente.", 503);
      const params = (await context.params) ?? {};
      for (const [name, value] of Object.entries(params)) {
        if (name.endsWith("Id")) z.uuid().parse(value);
      }
      const body = writing && request.body ? await request.json() : {};
      const result = await handler({
        user,
        params,
        body,
        query: new URL(request.url).searchParams,
      });
      if (result instanceof Response) return result;
      return Response.json(result, {
        headers: { "Cache-Control": "private, no-store" },
      });
    } catch (error) {
      if (error instanceof ApiError)
        return Response.json(
          { message: error.message },
          { status: error.status },
        );
      if (error instanceof ZodError || error instanceof SyntaxError)
        return Response.json(
          { message: "Verifica los datos del formulario." },
          { status: 400 },
        );
      if (error.code === "23505")
        return Response.json(
          { message: "El registro ya existe." },
          { status: 409 },
        );
      console.error("Fallo de API", error.code ?? error.name);
      return Response.json(
        { message: "Servicio temporalmente no disponible." },
        { status: 503 },
      );
    }
  };
}
