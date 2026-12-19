import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

const base = new URL(process.env.RENOVA_SMOKE_URL ?? "http://127.0.0.1:3147");
assert.equal(
  base.hostname,
  "127.0.0.1",
  "Usa una instancia local con una base de prueba.",
);
assert.ok(
  process.env.JWT_SECRET?.length >= 32,
  "Usa el mismo JWT_SECRET que el servidor de prueba.",
);
assert.ok(
  process.env.DEMO_PASSWORD?.length >= 12,
  "Configura DEMO_PASSWORD en .env.local (mínimo 12 caracteres).",
);

const password = "Renova-modulo-" + randomUUID();
const suffix = randomUUID();

async function call(path, { method = "GET", body, cookie } = {}) {
  const headers = new Headers();
  if (cookie) headers.set("Cookie", cookie);
  const writing = method !== "GET";
  if (writing) {
    headers.set("Content-Type", "application/json");
    headers.set("Origin", base.origin);
  }
  const response = await fetch(new URL("/api/v1" + path, base), {
    method,
    headers,
    body: writing ? JSON.stringify(body ?? {}) : undefined,
  });
  const data = await response.json();
  return {
    response,
    data,
    cookie: response.headers.get("set-cookie")?.split(";")[0],
  };
}

async function request(path, { expected = 200, ...options } = {}) {
  const result = await call(path, options);
  assert.equal(
    result.response.status,
    expected,
    `${options.method ?? "GET"} ${path}: ${JSON.stringify(result.data)}`,
  );
  return result;
}

async function error(path, options, code) {
  const result = await request(path, options);
  assert.equal(result.data.code, code);
  assert.equal(typeof result.data.message, "string");
  assert.match(result.response.headers.get("Cache-Control"), /no-store/);
  return result;
}

function newAccount(role, id) {
  return {
    email: `${id}-${suffix}@renova.test`,
    password,
    role,
    ...(role === "org" && { name: "Organización " + id }),
  };
}

// El administrador se provisiona con db:seed (admin@renova.test) y DEMO_PASSWORD.
const admin = await request("/auth/login", {
  method: "POST",
  body: { email: "admin@renova.test", password: process.env.DEMO_PASSWORD },
});

test("tres claves únicas, entregable obligatorio y transiciones", async () => {
  const org = await request("/auth/register", {
    method: "POST",
    body: newAccount("org", "cursos"),
  });
  const { data: profile } = await request("/me", { cookie: org.cookie });
  const modules = "/orgs/" + profile.org_id + "/modules";
  const approve = (key) =>
    "/admin/orgs/" + profile.org_id + "/modules/" + key + "/approve";

  const { data: list } = await request(modules, { cookie: org.cookie });
  assert.deepEqual(
    list.map((item) => item.module_key).sort(),
    ["contabilidad", "marketing", "proyectos"],
  );
  assert.ok(list.every((item) => item.status === "pending"));

  // Clave fuera del catálogo de tres cursos.
  await error(
    modules + "/inventado/complete",
    {
      method: "POST",
      cookie: org.cookie,
      body: { mock_deliverable: "Contenido de prueba" },
      expected: 400,
    },
    "INVALID_INPUT",
  );

  // Entregable obligatorio: ausente y demasiado corto.
  await error(
    modules + "/marketing/complete",
    { method: "POST", cookie: org.cookie, body: {}, expected: 400 },
    "INVALID_INPUT",
  );
  await error(
    modules + "/marketing/complete",
    {
      method: "POST",
      cookie: org.cookie,
      body: { mock_deliverable: "ab" },
      expected: 400,
    },
    "INVALID_INPUT",
  );

  // La organización no aprueba: la ruta de revisión es de administración.
  await error(
    approve("marketing"),
    { method: "PATCH", cookie: org.cookie, expected: 403 },
    "FORBIDDEN",
  );

  // Completar una entrega y verificar el reenvío.
  const pii = "Contacto: María Pérez 3001234567";
  const done = await request(modules + "/marketing/complete", {
    method: "POST",
    cookie: org.cookie,
    body: { mock_deliverable: "Plan de marketing. " + pii },
  });
  assert.equal(done.data.status, "completed");
  await error(
    modules + "/marketing/complete",
    {
      method: "POST",
      cookie: org.cookie,
      body: { mock_deliverable: "Segunda entrega" },
      expected: 409,
    },
    "CONFLICT",
  );

  // No se puede aprobar un curso pendiente.
  await error(
    approve("proyectos"),
    { method: "PATCH", cookie: admin.cookie, expected: 409 },
    "CONFLICT",
  );

  const approved = await request(approve("marketing"), {
    method: "PATCH",
    cookie: admin.cookie,
  });
  assert.equal(approved.data.status, "approved");

  // El reenvío de la aprobación falla.
  await error(
    approve("marketing"),
    { method: "PATCH", cookie: admin.cookie, expected: 409 },
    "CONFLICT",
  );

  // Una sola entrada AuditLog por transición, sin datos personales en la nota.
  const { data: logs } = await request("/admin/audit-logs", {
    cookie: admin.cookie,
  });
  const completed = logs.filter(
    (entry) =>
      entry.entity_type === "module" &&
      entry.entity_id === done.data.id &&
      entry.action === "completed",
  );
  assert.equal(completed.length, 1);
  const [entry] = completed;
  assert.equal(entry.actor_role, "org");
  assert.equal(entry.metadata_json.module, "marketing");
  assert.equal(entry.metadata_json.note, "Entrega completada");
  assert.ok(entry.actor_id && entry.created_at);
  assert.ok(!JSON.stringify(entry).includes("María Pérez"));
  assert.ok(!JSON.stringify(entry).includes("3001234567"));

  // Aprobación concurrente: una sola progresa y deja una sola traza.
  const cont = await request(modules + "/contabilidad/complete", {
    method: "POST",
    cookie: org.cookie,
    body: { mock_deliverable: "Estado de resultados simulado" },
  });
  assert.equal(cont.data.status, "completed");
  const [a, b] = await Promise.all([
    call(approve("contabilidad"), { method: "PATCH", cookie: admin.cookie }),
    call(approve("contabilidad"), { method: "PATCH", cookie: admin.cookie }),
  ]);
  assert.deepEqual(
    [a.response.status, b.response.status].sort(),
    [200, 409],
  );
  const { data: after } = await request("/admin/audit-logs", {
    cookie: admin.cookie,
  });
  assert.equal(
    after.filter(
      (entry) =>
        entry.entity_type === "module" &&
        entry.entity_id === cont.data.id &&
        entry.action === "approved",
    ).length,
    1,
  );
});

test("otra organización no lee entregas y la emisión se bloquea con 2 de 3", async () => {
  const [orgA, orgB] = await Promise.all([
    request("/auth/register", {
      method: "POST",
      body: newAccount("org", "titular"),
    }),
    request("/auth/register", {
      method: "POST",
      body: newAccount("org", "intrusa"),
    }),
  ]);
  const [profileA] = await Promise.all(
    [orgA, orgB].map(({ cookie }) => request("/me", { cookie })),
  );
  const modules = "/orgs/" + profileA.data.org_id + "/modules";
  const approve = (key) =>
    "/admin/orgs/" + profileA.data.org_id + "/modules/" + key + "/approve";
  const grant = "/admin/orgs/" + profileA.data.org_id + "/credential/grant";

  // La organización intrusa no lee las entregas de la titular.
  await error(modules, { cookie: orgB.cookie, expected: 404 }, "NOT_FOUND");

  for (const key of ["marketing", "proyectos"]) {
    await request(modules + "/" + key + "/complete", {
      method: "POST",
      cookie: orgA.cookie,
      body: { mock_deliverable: "Entrega de " + key },
    });
    await request(approve(key), { method: "PATCH", cookie: admin.cookie });
  }

  // La emisión se bloquea con solo 2 de 3 cursos aprobados.
  await error(
    grant,
    { method: "POST", cookie: admin.cookie, expected: 409 },
    "CONFLICT",
  );

  await request(modules + "/contabilidad/complete", {
    method: "POST",
    cookie: orgA.cookie,
    body: { mock_deliverable: "Entrega de contabilidad" },
  });
  await request(approve("contabilidad"), {
    method: "PATCH",
    cookie: admin.cookie,
  });

  const granted = await request(grant, { method: "POST", cookie: admin.cookie });
  assert.equal(granted.data.credential_status, "Active");
});
