import pg from "pg";

export const demo = process.env.RENOVA_DEMO === "true";

export class ApiError extends Error {
  constructor(status, message, { code, headers } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export function check(condition, message, status = 409) {
  if (!condition) throw new ApiError(status, message);
}

function pool() {
  check(
    process.env.DATABASE_URL,
    "Configura DATABASE_URL y ejecuta npm run db:setup.",
    503,
  );
  return (globalThis.renovaPool ??= new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 3000,
  }));
}

export async function rows(sql, args = [], db = pool()) {
  return (await db.query(sql, args)).rows;
}

export async function one(sql, args, db) {
  const [record] = await rows(sql, args, db);
  check(record, "Registro no encontrado.", 404);
  return record;
}

export async function transaction(work) {
  const db = await pool().connect();
  try {
    await db.query("BEGIN");
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

export function audit(db, user, type, id, action, metadata = {}) {
  return db.query(
    `INSERT INTO audit_log(actor_id,actor_role,entity_type,entity_id,action,metadata_json)
    VALUES ($1,$2,$3,$4,$5,$6)`,
    [user.id, user.role, type, id, action, metadata],
  );
}
