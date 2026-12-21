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
const folioPattern = /^RNV-(MKT|PRY|CON)-\d{4}-\d{4}$/;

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

test("un curso un certificado, revisión y transiciones", async () => {
  const org = await request("/auth/register", {
    method: "POST",
    body: newAccount("org", "cursos"),
  });
  const { data: profile } = await request("/me", { cookie: org.cookie });
  const modules = "/orgs/" + profile.org_id + "/modules";
  const approve = (key) =>
    "/admin/orgs/" + profile.org_id + "/modules/" + key + "/approve";
  const reject = (key) =>
    "/admin/orgs/" + profile.org_id + "/modules/" + key + "/reject";

  const { data: list } = await request(modules, { cookie: org.cookie });
  assert.deepEqual(
    list.map((item) => item.module_key).sort(),
    ["contabilidad", "marketing", "proyectos"],
  );
  assert.ok(list.every((item) => item.status === "pending"));
  assert.ok(list.every((item) => item.certificate_folio == null));

  // Clave fuera del catálogo de tres cursos.
  await error(
    modules + "/inventado/complete",
    {
      method: "POST",
      cookie: org.cookie,
      expected: 400,
    },
    "INVALID_INPUT",
  );

  // La organización no revisa: las rutas de revisión son de administración.
  await error(
    approve("marketing"),
    { method: "PATCH", cookie: org.cookie, expected: 403 },
    "FORBIDDEN",
  );
  await error(
    reject("marketing"),
    { method: "PATCH", cookie: org.cookie, expected: 403 },
    "FORBIDDEN",
  );

  const done = await request(modules + "/marketing/complete", {
    method: "POST",
    cookie: org.cookie,
  });
  assert.equal(done.data.status, "completed");
  assert.match(done.data.certificate_folio, folioPattern);
  assert.ok(done.data.certificate_issued_at);
  await error(
    modules + "/marketing/complete",
    {
      method: "POST",
      cookie: org.cookie,
      expected: 409,
    },
    "CONFLICT",
  );

  // No se puede revisar un curso pendiente.
  await error(
    approve("proyectos"),
    { method: "PATCH", cookie: admin.cookie, expected: 409 },
    "CONFLICT",
  );
  await error(
    reject("proyectos"),
    { method: "PATCH", cookie: admin.cookie, expected: 409 },
    "CONFLICT",
  );

  const rejected = await request(reject("marketing"), {
    method: "PATCH",
    cookie: admin.cookie,
    body: { reason: "Falta confirmar el cierre del curso." },
  });
  assert.equal(rejected.data.status, "rejected");
  assert.equal(
    rejected.data.rejection_reason,
    "Falta confirmar el cierre del curso.",
  );
  assert.equal(rejected.data.certificate_folio, done.data.certificate_folio);

  const resubmitted = await request(modules + "/marketing/complete", {
    method: "POST",
    cookie: org.cookie,
  });
  assert.equal(resubmitted.data.status, "completed");
  assert.match(resubmitted.data.certificate_folio, folioPattern);
  assert.notEqual(
    resubmitted.data.certificate_folio,
    done.data.certificate_folio,
  );
  assert.equal(resubmitted.data.rejection_reason, null);

  const approved = await request(approve("marketing"), {
    method: "PATCH",
    cookie: admin.cookie,
  });
  assert.equal(approved.data.status, "approved");
  assert.equal(approved.data.certificate_folio, resubmitted.data.certificate_folio);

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
  assert.equal(completed.length, 2);
  const [entry] = completed.filter(
    (item) => item.metadata_json.certificate_folio === done.data.certificate_folio,
  );
  assert.equal(entry.actor_role, "org");
  assert.equal(entry.metadata_json.module, "marketing");
  assert.equal(entry.metadata_json.note, "Curso terminado y certificado generado");
  assert.ok(entry.actor_id && entry.created_at);
  assert.ok(!JSON.stringify(entry).includes(profile.email));

  // Aprobación concurrente: una sola progresa y deja una sola traza.
  const cont = await request(modules + "/contabilidad/complete", {
    method: "POST",
    cookie: org.cookie,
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

test("otra organización no lee certificados y la emisión se bloquea con 2 de 3", async () => {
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

  // La organización intrusa no lee los certificados de la titular.
  await error(modules, { cookie: orgB.cookie, expected: 404 }, "NOT_FOUND");

  for (const key of ["marketing", "proyectos"]) {
    await request(modules + "/" + key + "/complete", {
      method: "POST",
      cookie: orgA.cookie,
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
  });
  await request(approve("contabilidad"), {
    method: "PATCH",
    cookie: admin.cookie,
  });

  const granted = await request(grant, { method: "POST", cookie: admin.cookie });
  assert.equal(granted.data.credential_status, "Active");
});
