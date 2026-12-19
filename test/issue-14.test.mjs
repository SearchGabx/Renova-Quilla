import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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

const password = "Renova-tesoreria-" + randomUUID();
const suffix = randomUUID();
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
  const contentType = response.headers.get("content-type") ?? "";
  const data = contentType.includes("json")
    ? await response.json()
    : await response.text();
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
    `${options.method ?? "GET"} ${path}: ${String(result.data).slice(0, 200)}`,
  );
  return result;
}

async function error(path, options, code) {
  const result = await request(path, options);
  assert.equal(result.data.code, code);
  assert.equal(typeof result.data.message, "string");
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

before(async () => {
  ctx.admin = await request("/auth/login", {
    method: "POST",
    body: { email: "admin@renova.test", password: process.env.DEMO_PASSWORD },
  });
  const [donorA, donorB] = await Promise.all([
    request("/auth/register", {
      method: "POST",
      body: newAccount("donor", "titular"),
    }),
    request("/auth/register", {
      method: "POST",
      body: newAccount("donor", "intruso"),
    }),
  ]);
  ctx.donor = donorA.cookie;
  ctx.other = donorB.cookie;

  const { data: projects } = await request("/public/projects");
  const campaign = projects.find(
    (p) => p.status === "Active" && p.goal_cop - p.raised >= 350 && p.balance >= 250_000,
  );
  assert.ok(campaign, "Ejecuta db:seed con RENOVA_DEMO=true en una base de prueba.");
  ctx.campaign = campaign.id;
  ctx.campaignTitle = campaign.title;
  ctx.campaignRaised = campaign.raised;
  ctx.campaignReleased = campaign.released;
  const [balances] = await query(
    "SELECT COALESCE(sum(amount_cop), 0) AS pending FROM donation_receipts WHERE receipt_status='ReceivedByFoundation'",
  );
  ctx.previousPending = Number(balances.pending);
});

test("titularidad, KYC/AML manual y certificado fiscal", async () => {
  const direct = await request(`/projects/${ctx.campaign}/donations`, {
    method: "POST",
    cookie: ctx.donor,
    body: { donation_channel: "DirectToOrg", amount_cop: 100 },
  });
  const via = await request(`/projects/${ctx.campaign}/donations`, {
    method: "POST",
    cookie: ctx.donor,
    body: {
      donation_channel: "ViaFoundation",
      amount_cop: 200,
      donor_legal_name: "Donante Prueba SA",
      donor_id_doc: "900123456",
    },
  });
  const pendingVia = await request(`/projects/${ctx.campaign}/donations`, {
    method: "POST",
    cookie: ctx.other,
    body: {
      donation_channel: "ViaFoundation",
      amount_cop: 50,
      donor_legal_name: "Donante Pendiente SA",
      donor_id_doc: "900123457",
    },
  });

  // Titularidad: el otro donante no lee el comprobante.
  await error(
    "/donations/" + via.data.id,
    { cookie: ctx.other, expected: 404 },
    "NOT_FOUND",
  );
  await error(
    "/donations/" + via.data.id + "/certificate",
    { cookie: ctx.other, expected: 404 },
    "NOT_FOUND",
  );

  // El titular sí lee su comprobante, con identidad descifrada para ViaFoundation.
  const own = await request("/donations/" + via.data.id, { cookie: ctx.donor });
  assert.equal(own.data.tax_eligible, true);
  assert.equal(own.data.tax_validated, false);
  assert.deepEqual(own.data.identity, {
    name: "Donante Prueba SA",
    document: "900123456",
  });
  const directReceipt = await request("/donations/" + direct.data.id, {
    cookie: ctx.donor,
  });
  assert.equal(directReceipt.data.tax_eligible, false);
  assert.equal(directReceipt.data.identity, null);

  const pendingCertificate = await request("/donations/" + via.data.id + "/certificate", {
    cookie: ctx.donor,
  });
  assert.match(pendingCertificate.data, /Comprobante de aporte/);
  assert.doesNotMatch(pendingCertificate.data, /Certificado de donación/);

  const owned = await request("/donations?donation_channel=ViaFoundation", {
    cookie: ctx.donor,
  });
  assert.deepEqual(owned.data.map((item) => item.id), [via.data.id]);
  assert.doesNotMatch(JSON.stringify(owned.data), /900123456|encrypted_identity/);

  // Solo ViaFoundation admite la validación fiscal manual (KYC/AML).
  await error(
    "/admin/donations/" + direct.data.id + "/tax",
    { method: "PATCH", cookie: ctx.admin.cookie, expected: 409 },
    "CONFLICT",
  );

  const taxPath = "/admin/donations/" + via.data.id + "/tax";
  await error(
    taxPath,
    { method: "PATCH", cookie: ctx.donor, expected: 403 },
    "FORBIDDEN",
  );
  // Dos solicitudes simultáneas producen una sola validación y un solo evento.
  const decisions = await Promise.all(
    [1, 2].map(() => call(taxPath, { method: "PATCH", cookie: ctx.admin.cookie })),
  );
  assert.deepEqual(decisions.map(({ response }) => response.status).sort(), [200, 409]);
  const validated = decisions.find(({ response }) => response.ok);
  assert.equal(validated.data.tax_validated, true);
  assert.ok(Date.parse(validated.data.tax_validated_at));

  // El certificado fiscal solo aparece para ViaFoundation validado.
  const fiscal = await request("/donations/" + via.data.id + "/certificate", {
    cookie: ctx.donor,
  });
  assert.match(fiscal.data, /Certificado de donación/);
  assert.match(fiscal.data, /Simulación/);
  assert.match(fiscal.data, /Sin validez fiscal/);
  assert.match(fiscal.response.headers.get("Cache-Control"), /no-store/);
  const plain = await request("/donations/" + direct.data.id + "/certificate", {
    cookie: ctx.donor,
  });
  assert.match(plain.data, /Comprobante de aporte/);
  assert.match(plain.data, /Sin validez fiscal/);

  // El filtro de tesorería devuelve solo los validados cuando se pide.
  const pending = await request(
    "/donations?tax_validated=false&donation_channel=ViaFoundation&receipt_status=ReceivedByFoundation",
    { cookie: ctx.admin.cookie },
  );
  assert.ok(pending.data.every((d) => d.tax_validated === false));
  assert.ok(pending.data.some((d) => d.id === pendingVia.data.id));
  const done = await request(
    "/donations?tax_validated=true&donation_channel=ViaFoundation",
    { cookie: ctx.admin.cookie },
  );
  assert.ok(done.data.some((d) => d.id === via.data.id));
  await error(
    "/donations?tax_validated=pendiente",
    { cookie: ctx.admin.cookie, expected: 400 },
    "INVALID_INPUT",
  );

  ctx.direct = direct.data.id;
  ctx.via = via.data.id;
});

test("QR de Testnet según canal y omisión del puente", async () => {
  const stellar = "a".repeat(64);
  const funding = "b".repeat(64);
  const received = "c".repeat(64);
  const expert = "https://stellar.expert/explorer/testnet/tx/";

  // En demo los aportes son simulados y no tienen QR.
  const simulated = await request("/donations/" + ctx.via, {
    cookie: ctx.donor,
  });
  assert.equal(simulated.data.qr_url, null);

  // DirectToOrg usa stellar_tx_hash.
  await query(
    "UPDATE donation_receipts SET simulated=false, stellar_tx_hash=$1 WHERE id=$2",
    [stellar, ctx.direct],
  );
  const directQr = await request("/donations/" + ctx.direct, {
    cookie: ctx.donor,
  });
  assert.equal(directQr.data.qr_url, expert + stellar);

  // ViaFoundation omite el QR hasta disponer de funding_tx_hash.
  await query(
    "UPDATE donation_receipts SET simulated=false, stellar_tx_hash=$1 WHERE id=$2",
    [received, ctx.via],
  );
  const bridgePending = await request("/donations/" + ctx.via, {
    cookie: ctx.donor,
  });
  assert.equal(bridgePending.data.qr_url, null);
  const pendingPrint = await request("/donations/" + ctx.via + "/certificate", {
    cookie: ctx.donor,
  });
  assert.doesNotMatch(pendingPrint.data, /data:image\/png/);
  assert.match(pendingPrint.data, /traslado al escrow/);

  await query(
    "UPDATE donation_receipts SET funding_tx_hash=$1, receipt_status='EscrowFunded' WHERE id=$2",
    [funding, ctx.via],
  );
  const bridgeFunded = await request("/donations/" + ctx.via, {
    cookie: ctx.donor,
  });
  assert.equal(bridgeFunded.data.qr_url, expert + funding);
  const fundedPrint = await request("/donations/" + ctx.via + "/certificate", {
    cookie: ctx.donor,
  });
  assert.ok(fundedPrint.data.includes(`href="${expert}${funding}"`));
  assert.match(fundedPrint.data, /data:image\/png/);
  assert.match(fundedPrint.data, /Validación fiscal registrada/);
  assert.match(fundedPrint.data, /Compartir el QR expone la wallet, el monto y la hora/);
});

test("informe contable conciliado y exclusión pública de datos privados", async () => {
  const org = await request("/auth/login", {
    method: "POST",
    body: { email: "org@renova.test", password: process.env.DEMO_PASSWORD },
  });
  const { data: campaign } = await request(`/public/projects/${ctx.campaign}`);
  const milestone = campaign.milestones.find(
    (item) => item.status === "Pending" && item.amount_cop <= campaign.balance,
  );
  assert.ok(milestone);
  const path = `/projects/${ctx.campaign}/milestones/${milestone.id}`;
  const { data: invoice } = await request(path + "/invoice-xml", {
    method: "POST",
    cookie: org.cookie,
    body: {
      mode: "generate",
      doc_type: "invoice",
      supplier_nit: "900123458",
      items: [{ description: "Material privado de prueba", amount_cop: 700 }],
    },
  });
  await request("/admin" + path + "/invoice-xml", {
    method: "PATCH",
    cookie: ctx.admin.cookie,
    body: { id: invoice.id, validation_status: "valid" },
  });
  await request(path + "/evidence", {
    method: "POST",
    cookie: org.cookie,
    body: { privacy_checked: true, text: "Evidencia privada de la ejecución" },
  });
  await request("/admin" + path + "/approve", {
    method: "POST",
    cookie: ctx.admin.cookie,
  });

  await error(
    "/admin/reports/private.pdf",
    { cookie: ctx.donor, expected: 403 },
    "FORBIDDEN",
  );
  const privateReport = await request("/admin/reports/private.pdf?tax_validated=true", {
    cookie: ctx.admin.cookie,
  });
  assert.match(privateReport.data, /Ejecución presupuestal/);
  assert.match(privateReport.data, /Conciliación/);
  const raised = ctx.campaignRaised + 300;
  const released = ctx.campaignReleased + milestone.amount_cop;
  assert.ok(privateReport.data.includes(
    `SALDO · ${ctx.campaignTitle} · Meta ${campaign.goal_cop} · Recaudado ${raised} · Liberado ${released} · Disponible ${raised - released}`,
  ));
  assert.ok(privateReport.data.includes(`Pendiente de traslado ${ctx.previousPending + 50} ·`));
  assert.ok(privateReport.data.includes(`XML · ${invoice.id} · invoice · valid · 700`));
  assert.ok(privateReport.data.includes(`AUDITORÍA · invoice_xml · ${invoice.id} · valid · admin`));

  const publicReport = await request("/public/reports/impact.pdf");
  assert.match(publicReport.data, /Impacto por proyecto/);
  assert.doesNotMatch(publicReport.data, /Donante Prueba SA/);
  assert.doesNotMatch(publicReport.data, /900123456/);
  assert.doesNotMatch(publicReport.data, /900123458|Material privado de prueba|Evidencia privada de la ejecución/);
  assert.doesNotMatch(publicReport.data, /@/);
  assert.ok(!publicReport.data.includes(ctx.via));
  assert.ok(!publicReport.data.includes(invoice.id));

  // La auditoría sigue restringida al rol admin.
  await error(
    "/admin/audit-logs",
    { cookie: ctx.donor, expected: 403 },
    "FORBIDDEN",
  );
  const logs = await request("/admin/audit-logs", { cookie: ctx.admin.cookie });
  assert.equal(
    logs.data.filter(
      (entry) =>
        entry.entity_type === "donation" && entry.entity_id === ctx.via &&
        entry.action === "tax_validated" && entry.actor_role === "admin",
    ).length,
    1,
  );
});
