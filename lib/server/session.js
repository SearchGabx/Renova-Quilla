import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { check, one, rows, transaction } from "./db";

const account = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z
    .string()
    .min(8)
    .max(72)
    .refine((value) => !bcrypt.truncates(value)),
});
const registration = account.extend({
  role: z.enum(["donor", "org"]),
  name: z.string().trim().min(2).max(90).optional(),
});

function key() {
  const secret = process.env.JWT_SECRET;
  check(secret?.length >= 32, "Configura JWT_SECRET.", 503);
  return new TextEncoder().encode(secret);
}

export async function session() {
  const token = (await cookies()).get("renova")?.value;
  if (!token) return null;
  const verified = await jwtVerify(token, key(), {
    algorithms: ["HS256"],
    issuer: "renova",
  }).catch(() => null);
  if (!verified) return null;
  const [user] = await rows(
    `SELECT u.id,email,role,stellar_address,o.id AS org_id,name,rut_status,credential_status
    FROM users u LEFT JOIN organizations o ON u.id=o.user_id WHERE u.id=$1 AND role=$2`,
    [verified.payload.sub, verified.payload.role],
  );
  return user ?? null;
}

async function issue(user) {
  const token = await new SignJWT({ userId: user.id, role: user.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuer("renova")
    .setIssuedAt()
    .setExpirationTime("8h")
    .sign(key());
  (await cookies()).set("renova", token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 28800,
  });
  return { id: user.id, role: user.role };
}

export async function register({ body }) {
  const { email, password, role, name } = registration.parse(body);
  check(role !== "org" || name, "Escribe el nombre de la organización.", 400);
  key();
  const [taken] = await rows("SELECT 1 FROM users WHERE email=$1", [email]);
  check(!taken, "Ya existe una cuenta con ese correo. Ingresa con ella.", 409);
  const hash = await bcrypt.hash(password, 12);
  const user = await transaction(async (db) => {
    const created = await one(
      "INSERT INTO users(email,password_hash,role) VALUES ($1,$2,$3) RETURNING id,role",
      [email, hash, role],
      db,
    );
    if (role === "org") {
      const org = await one(
        "INSERT INTO organizations(user_id,name) VALUES ($1,$2) RETURNING id",
        [created.id, name],
        db,
      );
      await db.query(
        `INSERT INTO module_progress(org_id,module_key)
        SELECT $1, key FROM unnest(ARRAY['marketing','proyectos','contabilidad']) AS key`,
        [org.id],
      );
    }
    return created;
  });
  return issue(user);
}

export async function login({ body }) {
  const { email, password } = account.parse(body);
  const [user] = await rows(
    "SELECT id,role,password_hash FROM users WHERE email=$1",
    [email],
  );
  check(
    user && (await bcrypt.compare(password, user.password_hash)),
    "Correo o contraseña incorrectos.",
    401,
  );
  return issue(user);
}

export async function logout() {
  (await cookies()).delete("renova");
  return { ok: true };
}
