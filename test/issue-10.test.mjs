import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { before, test } from "node:test";
import pg from "pg";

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
assert.match(
  process.env.PRIVATE_DATA_KEY ?? "",
  /^[a-f0-9]{64}$/i,
  "Configura PRIVATE_DATA_KEY en .env.local.",
);

const password = "Renova-soporte-" + randomUUID();
const suffix = randomUUID();
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

const ctx = {};

async function call(path, { method = "GET", body, cookie } = {}) {
  const headers = new Headers();
  if (cookie) headers.set("Cookie", cookie);
  const writing = method !== "GET";
  if (writing) {
    headers.set("Content-Type", "application/json");
    headers.set("Origin", base.origin);
  }
  const url = path.startsWith("/api/v1") ? path : "/api/v1" + path;
  const response = await fetch(new URL(url, base), {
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

async function query(sql, params = []) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows;
  } finally {
    await client.end();
  }
}

function signToken(id, exp) {
  const payload = `${id}.${exp}`;
  const sig = createHmac("sha256", Buffer.from(process.env.PRIVATE_DATA_KEY, "hex"))
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

function supportXml(campaignId, milestoneId, { subtotal = 700, total = 700 } = {}) {
  return (
    `<support><doc_type>quote</doc_type><supplier_nit>900123456</supplier_nit>` +
    `<campaign_id>${campaignId}</campaign_id><milestone_id>${milestoneId}</milestone_id>` +
    `<items><description>Tambores</description><amount_cop>300</amount_cop></items>` +
    `<items><description>Sonido</description><amount_cop>400</amount_cop></items>` +
    `<subtotal>${subtotal}</subtotal><total>${total}</total></support>`
  );
}

before(async () => {
  ctx.admin = await request("/auth/login", {
    method: "POST",
    body: { email: "admin@renova.test", password: process.env.DEMO_PASSWORD },
  });
  const [orgA, orgB] = await Promise.all([
    request("/auth/register", {
      method: "POST",
      body: newAccount("org", "soportes"),
    }),
    request("/auth/register", {
      method: "POST",
      body: newAccount("org", "intrusa"),
    }),
  ]);
  const profile = await request("/me", { cookie: orgA.cookie });
  ctx.orgId = profile.data.org_id;
  ctx.org = orgA.cookie;
  ctx.other = orgB.cookie;

  for (const key of ["marketing", "proyectos", "contabilidad"]) {
    await request(`/orgs/${ctx.orgId}/modules/${key}/complete`, {
      method: "POST",
      cookie: ctx.org,
      body: {},
    });
    await request(`/admin/orgs/${ctx.orgId}/modules/${key}/approve`, {
      method: "PATCH",
      cookie: ctx.admin.cookie,
    });
  }
  await request(`/admin/orgs/${ctx.orgId}/credential/grant`, {
    method: "POST",
    cookie: ctx.admin.cookie,
  });

  const project = await request("/projects", {
    method: "POST",
    cookie: ctx.org,
    body: {
      title: "Soporte " + suffix.slice(0, 8),
      category: "Prueba",
      public_summary: "Proyecto de prueba para soportes privados y XML.",
      goal_cop: 2000,
      milestones: [
        { title: "Hito evidencia", amount_cop: 1000 },
        { title: "Hito factura", amount_cop: 1000 },
      ],
    },
  });
  ctx.campaign = project.data.id;
  const detail = await request(`/public/projects/${ctx.campaign}`);
  ctx.milestone = detail.data.milestones[0].id;
  ctx.invoiceMilestone = detail.data.milestones[1].id;
});

test("soportes privados: filtro PII, cifrado, acceso temporal y versionado", async () => {
  const path = `/projects/${ctx.campaign}/milestones/${ctx.milestone}/evidence`;
  const adminPath = `/admin/projects/${ctx.campaign}/milestones/${ctx.milestone}/evidence`;

  // Datos personales y enlaces rechazados antes de calcular el hash.
  await error(
    path,
    {
      method: "POST",
      cookie: ctx.org,
      body: { privacy_checked: true, text: "Contacto maria@correo.com" },
      expected: 400,
    },
    "INVALID_INPUT",
  );
  await error(
    path,
    {
      method: "POST",
      cookie: ctx.org,
      body: { privacy_checked: true, text: "Documento 123456789" },
      expected: 400,
    },
    "INVALID_INPUT",
  );

  // El check de privacidad es obligatorio (cero rostros de menores / PII).
  await error(
    path,
    {
      method: "POST",
      cookie: ctx.org,
      body: { text: "Entrega sin confirmación" },
      expected: 400,
    },
    "INVALID_INPUT",
  );

  // Un archivo cuyo tipo declarado no coincide se rechaza.
  await error(
    path,
    {
      method: "POST",
      cookie: ctx.org,
      body: {
        privacy_checked: true,
        file: { mime_type: "image/jpeg", data: png },
      },
      expected: 400,
    },
    "INVALID_INPUT",
  );

  // Imagen válida: se cifra y se sirve con URL firmada temporal.
  const image = await request(path, {
    method: "POST",
    cookie: ctx.org,
    body: { privacy_checked: true, file: { mime_type: "image/png", data: png } },
  });
  assert.equal(image.data.status, "Submitted");
  const [stored] = await query(
    "SELECT encrypted_file,private_nonce FROM evidence_files WHERE id=$1",
    [image.data.id],
  );
  assert.ok(!stored.encrypted_file.includes(Buffer.from(png)));
  assert.equal(stored.private_nonce.length, 32);

  const meta = await request(adminPath, { cookie: ctx.admin.cookie });
  assert.equal(meta.data.sha256_hash, image.data.sha256_hash);
  assert.ok(meta.data.url.startsWith("/api/v1/admin/evidence/"));
  const downloaded = await request(meta.data.url);
  assert.equal(downloaded.data.mime_type, "image/png");
  assert.equal(downloaded.data.data, png);

  // Un token manipulado o caducado no descarga el soporte.
  await error(
    meta.data.url.replace(/[^/]+$/, "manipulado"),
    { expected: 403 },
    "FORBIDDEN",
  );
  await error(
    "/admin/evidence/" +
      signToken(image.data.id, Math.floor(Date.now() / 1000) - 60),
    { expected: 403 },
    "FORBIDDEN",
  );

  // Corrección tras rechazo: nueva versión sin alterar el hash previo.
  await request(
    `/admin/projects/${ctx.campaign}/milestones/${ctx.milestone}/reject`,
    { method: "POST", cookie: ctx.admin.cookie, body: { reason_code: "review" } },
  );
  const resent = await request(path, {
    method: "POST",
    cookie: ctx.org,
    body: { privacy_checked: true, text: "Corrección de la entrega comunitaria" },
  });
  assert.notEqual(resent.data.sha256_hash, image.data.sha256_hash);
  const versions = await query(
    "SELECT sha256_hash FROM evidence_files WHERE milestone_id=$1 ORDER BY uploaded_at",
    [ctx.milestone],
  );
  assert.equal(versions.length, 2);
  assert.ok(versions.some((row) => row.sha256_hash === image.data.sha256_hash));
});

test("cotizaciones y facturas XML: validación, revisión y versionado", async () => {
  const path = `/projects/${ctx.campaign}/milestones/${ctx.invoiceMilestone}/invoice-xml`;
  const adminPath = `/admin/projects/${ctx.campaign}/milestones/${ctx.invoiceMilestone}/invoice-xml`;

  // NIT inválido.
  await error(
    path,
    {
      method: "POST",
      cookie: ctx.org,
      body: {
        mode: "generate",
        doc_type: "quote",
        supplier_nit: "12ab",
        items: [{ description: "Materiales", amount_cop: 100 }],
      },
      expected: 400,
    },
    "INVALID_INPUT",
  );

  // Total que supera el presupuesto del hito.
  await error(
    path,
    {
      method: "POST",
      cookie: ctx.org,
      body: {
        mode: "generate",
        doc_type: "quote",
        supplier_nit: "900123456",
        items: [{ description: "Materiales", amount_cop: 1500 }],
      },
      expected: 409,
    },
    "CONFLICT",
  );

  const v1 = await request(path, {
    method: "POST",
    cookie: ctx.org,
    body: {
      mode: "generate",
      doc_type: "quote",
      supplier_nit: "900123456",
      items: [
        { description: "Tambores", amount_cop: 300 },
        { description: "Sonido", amount_cop: 400 },
      ],
    },
  });
  assert.equal(v1.data.validation_status, "pending");

  // Rechaza DOCTYPE y entidades externas.
  await error(
    path,
    {
      method: "POST",
      cookie: ctx.org,
      body: {
        mode: "upload",
        xml:
          `<!DOCTYPE support [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>` +
          supportXml(ctx.campaign, ctx.invoiceMilestone),
      },
      expected: 400,
    },
    "INVALID_INPUT",
  );

  // Subtotal inconsistente con los ítems.
  await error(
    path,
    {
      method: "POST",
      cookie: ctx.org,
      body: {
        mode: "upload",
        xml: supportXml(ctx.campaign, ctx.invoiceMilestone, { subtotal: 50 }),
      },
      expected: 400,
    },
    "INVALID_INPUT",
  );

  // Campaña e hito que no coinciden.
  await error(
    path,
    {
      method: "POST",
      cookie: ctx.org,
      body: {
        mode: "upload",
        xml: supportXml(randomUUID(), ctx.invoiceMilestone),
      },
      expected: 400,
    },
    "INVALID_INPUT",
  );

  // Tamaño indebido.
  await error(
    path,
    {
      method: "POST",
      cookie: ctx.org,
      body: { mode: "upload", xml: "x".repeat(100_001) },
      expected: 400,
    },
    "INVALID_INPUT",
  );

  // Revisar (rechazar) la primera versión y subir la corrección.
  await request(adminPath, {
    method: "PATCH",
    cookie: ctx.admin.cookie,
    body: { validation_status: "rejected", id: v1.data.id },
  });
  const v2 = await request(path, {
    method: "POST",
    cookie: ctx.org,
    body: {
      mode: "upload",
      xml: supportXml(ctx.campaign, ctx.invoiceMilestone),
    },
  });
  assert.notEqual(v2.data.id, v1.data.id);

  // Acceso cruzado: otra organización no lee el XML.
  await error(path, { cookie: ctx.other, expected: 404 }, "NOT_FOUND");

  const versions = await query(
    "SELECT id,sha256_hash FROM invoice_xml WHERE milestone_id=$1 ORDER BY uploaded_at",
    [ctx.invoiceMilestone],
  );
  assert.equal(versions.length, 2);
  assert.ok(versions.every((row) => typeof row.sha256_hash === "string"));

  await request(adminPath, {
    method: "PATCH",
    cookie: ctx.admin.cookie,
    body: { validation_status: "valid", id: v2.data.id },
  });

  const evidencePath = `/projects/${ctx.campaign}/milestones/${ctx.invoiceMilestone}/evidence`;
  await request(evidencePath, {
    method: "POST",
    cookie: ctx.org,
    body: { invoice_id: v1.data.id },
    expected: 409,
  });
  const submission = await request(evidencePath, {
    method: "POST",
    cookie: ctx.org,
    body: { invoice_id: v2.data.id },
  });
  assert.equal(submission.data.status, "Submitted");
  const approvalPath = `/admin/projects/${ctx.campaign}/milestones/${ctx.invoiceMilestone}/approve`;
  await request(approvalPath, { method: "POST", cookie: ctx.admin.cookie, expected: 409 });
  await query(
    `INSERT INTO donation_receipts(campaign_id, donor_user_id, donation_channel, receipt_status, amount_cop, simulated)
     SELECT $1,id,'DirectToOrg','EscrowFunded',1000,true FROM users WHERE email='donor@renova.test'`,
    [ctx.campaign],
  );
  const release = await request(approvalPath, { method: "POST", cookie: ctx.admin.cookie });
  assert.equal(release.data.status, "Released");
  await request(approvalPath, { method: "POST", cookie: ctx.admin.cookie, expected: 409 });

  const logs = await request("/admin/audit-logs", { cookie: ctx.admin.cookie });
  const reviews = logs.data.filter(
    (entry) =>
      entry.entity_type === "invoice_xml" &&
      ["rejected", "valid"].includes(entry.action) &&
      [v1.data.id, v2.data.id].includes(entry.entity_id),
  );
  assert.deepEqual(
    reviews.map((entry) => entry.action).sort(),
    ["rejected", "valid"],
  );
});
