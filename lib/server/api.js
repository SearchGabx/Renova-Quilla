import { ZodError, z } from "zod";
import { connection } from "next/server";
import { session } from "./session";
import { ApiError, check, demo } from "./db";

const errorCodes = {
  400: "INVALID_INPUT",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  503: "UNAVAILABLE",
};

function errorResponse(status, message, { code, headers } = {}) {
  return Response.json(
    { message, code: code ?? errorCodes[status] },
    { status, headers: { ...headers, "Cache-Control": "private, no-store" } },
  );
}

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
        headers: request.headers,
        query: new URL(request.url).searchParams,
      });
      if (result instanceof Response) return result;
      return Response.json(result, {
        headers: { "Cache-Control": "private, no-store" },
      });
    } catch (error) {
      if (error instanceof ApiError)
        return errorResponse(error.status, error.message, error);
      if (error instanceof ZodError || error instanceof SyntaxError)
        return errorResponse(400, "Verifica los datos del formulario.");
      if (error.code === "23505")
        return errorResponse(409, "El registro ya existe.");
      console.error("Fallo de API", error.code ?? error.name);
      return errorResponse(503, "Servicio temporalmente no disponible.");
    }
  };
}
