import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { SignJWT } from "jose";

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
const password = "Renova-smoke-" + randomUUID();
const suffix = randomUUID();

async function request(path, { body, cookie, expected = 200 } = {}) {
  const headers = new Headers();
  if (cookie) headers.set("Cookie", cookie);
  if (body) {
    headers.set("Content-Type", "application/json");
    headers.set("Origin", base.origin);
  }
  const response = await fetch(new URL("/api/v1" + path, base), {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  assert.equal(response.status, expected, `${path}: ${JSON.stringify(data)}`);
  return {
    response,
    data,
    cookie: response.headers.get("set-cookie")?.split(";")[0],
  };
}

function newAccount(role, id) {
  return {
    email: `${id}-${suffix}@renova.test`,
    password,
    role,
    ...(role === "org" && { name: "Organización " + id }),
  };
}

async function error(path, options, code) {
  const result = await request(path, options);
  assert.equal(result.data.code, code);
  assert.equal(typeof result.data.message, "string");
  assert.equal(result.cookie, undefined);
  assert.match(result.response.headers.get("Cache-Control"), /no-store/);
  return result;
}

test("registro, acceso, expiración y límites de autenticación", async () => {
  await error(
    "/auth/register",
    { body: newAccount("admin", "admin"), expected: 400 },
    "INVALID_INPUT",
  );
  await error("/me", { expected: 401 }, "UNAUTHENTICATED");
  const account = newAccount("donor", "session");
  const registered = await request("/auth/register", { body: account });
  assert.equal(registered.data.role, "donor");
  const setCookie = registered.response.headers.get("Set-Cookie");
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Max-Age=28800/i);
  await error(
    "/auth/register",
    {
      body: { ...account, email: " " + account.email.toUpperCase() + " " },
      expected: 409,
    },
    "EMAIL_ALREADY_REGISTERED",
  );
  const invalid = await error(
    "/auth/login",
    {
      body: { email: account.email, password: "Contraseña incorrecta" },
      expected: 401,
    },
    "INVALID_CREDENTIALS",
  );
  const unknown = await error(
    "/auth/login",
    {
      body: newAccount("donor", "missing"),
      expected: 401,
    },
    "INVALID_CREDENTIALS",
  );
  assert.equal(unknown.data.message, invalid.data.message);
  const logged = await request("/auth/login", { body: account });
  const own = await request("/me", { cookie: logged.cookie });
  assert.equal(own.data.id, registered.data.id);
  assert.ok(!Object.hasOwn(own.data, "password_hash"));

  const expired = await new SignJWT({ role: "donor", userId: own.data.id })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("renova")
    .setSubject(own.data.id)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
    .sign(new TextEncoder().encode(process.env.JWT_SECRET));
  await error(
    "/me",
    { cookie: "renova=" + expired, expected: 401 },
    "UNAUTHENTICATED",
  );

  const results = await Promise.all(
    Array.from({ length: 5 }, async () => {
      const response = await fetch(new URL("/api/v1/auth/login", base), {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base.origin },
        body: JSON.stringify({
          email: account.email.toUpperCase(),
          password: "Contraseña incorrecta",
        }),
      });
      const data = await response.json();
      if (response.status === 429) {
        assert.equal(data.code, "RATE_LIMITED");
        const retryAfter = Number(response.headers.get("Retry-After"));
        assert.ok(retryAfter >= 1 && retryAfter <= 900);
      } else {
        assert.equal(response.status, 401);
        assert.equal(data.code, "INVALID_CREDENTIALS");
      }
      return response.status;
    }),
  );
  assert.deepEqual(results.sort(), [401, 401, 401, 429, 429]);
});

test("dos organizaciones y dos donantes conservan su aislamiento", async () => {
  const [orgA, orgB, donorA, donorB] = await Promise.all(
    [
      ["org", "a"],
      ["org", "b"],
      ["donor", "a"],
      ["donor", "b"],
    ].map(([role, id]) =>
      request("/auth/register", { body: newAccount(role, role + id) }),
    ),
  );
  const [profileA, profileB] = await Promise.all(
    [orgA, orgB].map(({ cookie }) => request("/me", { cookie })),
  );
  for (const [owner, other, profile] of [
    [orgA, orgB, profileA],
    [orgB, orgA, profileB],
  ]) {
    const org = "/orgs/" + profile.data.org_id;
    const courses = await request(org + "/modules", { cookie: owner.cookie });
    assert.equal(courses.data.length, 3);
    await error(
      org + "/modules",
      { cookie: other.cookie, expected: 404 },
      "NOT_FOUND",
    );
    await error(
      org + "/projects",
      { cookie: other.cookie, expected: 404 },
      "NOT_FOUND",
    );
  }
  const { data: projects } = await request("/public/projects");
  const campaign = projects.find(
    (project) =>
      project.status === "Active" && project.goal_cop > project.raised,
  );
  assert.ok(
    campaign,
    "Ejecuta db:seed con RENOVA_DEMO=true en una base de prueba.",
  );
  const receiptIds = [];
  for (const [owner, other] of [
    [donorA, donorB],
    [donorB, donorA],
  ]) {
    const { data: donation } = await request(
      `/projects/${campaign.id}/donations`,
      {
        body: { amount_cop: 1, donation_channel: "DirectToOrg" },
        cookie: owner.cookie,
      },
    );
    await request("/donations/" + donation.id, { cookie: owner.cookie });
    await error(
      "/donations/" + donation.id,
      { cookie: other.cookie, expected: 404 },
      "NOT_FOUND",
    );
    await error(
      "/donations/" + donation.id + "/certificate",
      { cookie: other.cookie, expected: 404 },
      "NOT_FOUND",
    );
    receiptIds.push(donation.id);
  }
  for (const [index, donor] of [donorA, donorB].entries()) {
    const { data: list } = await request("/donations", {
      cookie: donor.cookie,
    });
    assert.deepEqual(
      list.map((item) => item.id),
      [receiptIds[index]],
    );
  }
  await error(
    "/admin/audit-logs",
    { cookie: donorA.cookie, expected: 403 },
    "FORBIDDEN",
  );
});
