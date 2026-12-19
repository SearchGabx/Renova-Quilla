import bcrypt from "bcryptjs";
import pg from "pg";
import { z } from "zod";

const email = z
  .string()
  .trim()
  .toLowerCase()
  .email()
  .max(254)
  .parse(process.argv[2]);
if (!process.env.DATABASE_URL)
  throw new Error("Define DATABASE_URL en .env.local.");
if (process.stdin.isTTY)
  throw new Error("Envía la contraseña al comando por stdin.");

let password = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) {
  password += chunk;
  if (Buffer.byteLength(password) > 74)
    throw new Error("Contraseña demasiado larga.");
}
password = password.replace(/\r?\n$/, "");
if (password.length < 12 || bcrypt.truncates(password)) {
  throw new Error(
    "La contraseña debe tener al menos 12 caracteres y hasta 72 bytes.",
  );
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const hash = await bcrypt.hash(password, 12);
  const { rowCount } = await db.query(
    `INSERT INTO users (email, password_hash, role) VALUES ($1, $2, 'admin')
     ON CONFLICT (email) DO NOTHING`,
    [email, hash],
  );
  if (rowCount !== 1) throw new Error("Ese correo ya pertenece a una cuenta.");
  console.log("Cuenta administradora creada.");
} finally {
  await db.end();
}
