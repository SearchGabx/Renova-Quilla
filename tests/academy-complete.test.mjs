import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { completeModule } from "../lib/server/projects.js";
import { ApiError } from "../lib/server/db.js";

function installMockPool({ schemaReady = true, allowDdl = true } = {}) {
  process.env.DATABASE_URL ||= "postgres://mock:mock@127.0.0.1:5432/renova_mock";
  const orgId = randomUUID();
  const userId = randomUUID();
  let seq = 0;
  let hasSchema = schemaReady;
  const audits = [];
  const modules = new Map(
    ["marketing", "proyectos", "contabilidad"].map((key) => [
      key,
      {
        id: randomUUID(),
        org_id: orgId,
        module_key: key,
        status: "pending",
        completed_at: null,
        reviewed_at: null,
        certificate_folio: null,
        certificate_issued_at: null,
        rejection_reason: null,
      },
    ]),
  );

  const client = {
    async query(sql, args = []) {
      if (
        sql === "BEGIN" ||
        sql === "COMMIT" ||
        sql === "ROLLBACK" ||
        sql.startsWith("SAVEPOINT ") ||
        sql.startsWith("RELEASE SAVEPOINT ") ||
        sql.startsWith("ROLLBACK TO SAVEPOINT ")
      ) {
        return { rows: [] };
      }
      if (sql.includes("to_regclass('course_certificate_seq')")) {
        return { rows: [{ ready: hasSchema }] };
      }
      if (
        sql.includes("CREATE SEQUENCE IF NOT EXISTS course_certificate_seq") ||
        sql.includes("ALTER TABLE module_progress")
      ) {
        if (!allowDdl) {
          const err = new Error("permission denied for table module_progress");
          err.code = "42501";
          throw err;
        }
        hasSchema = true;
        return { rows: [] };
      }
      if (sql.includes("nextval('course_certificate_seq')")) {
        if (!hasSchema) {
          const err = new Error('relation "course_certificate_seq" does not exist');
          err.code = "42P01";
          throw err;
        }
        seq += 1;
        return { rows: [{ n: seq }] };
      }
      if (sql.includes("SELECT * FROM module_progress") && sql.includes("FOR UPDATE")) {
        const mod = modules.get(args[1]);
        return { rows: mod && mod.org_id === args[0] ? [{ ...mod }] : [] };
      }
      if (sql.includes("UPDATE module_progress SET")) {
        const mod = [...modules.values()].find(
          (m) => m.id === args[0] && m.org_id === args[1],
        );
        if (!mod) return { rows: [] };
        const now = new Date();
        mod.status = "approved";
        mod.completed_at ??= now;
        mod.reviewed_at = now;
        if (sql.includes("certificate_folio=$3")) {
          if (!hasSchema) {
            const err = new Error('column "certificate_folio" does not exist');
            err.code = "42703";
            throw err;
          }
          mod.certificate_folio = args[2];
          mod.certificate_issued_at = args[3]
            ? (mod.certificate_issued_at ?? now)
            : now;
          mod.rejection_reason = null;
        }
        return { rows: [{ ...mod }] };
      }
      if (sql.includes("INSERT INTO audit_log")) {
        audits.push({
          actor_id: args[0],
          actor_role: args[1],
          entity_type: args[2],
          entity_id: args[3],
          action: args[4],
          metadata_json: args[5],
        });
        return { rows: [] };
      }
      throw new Error("Unexpected SQL in mock: " + sql);
    },
    release() {},
  };

  globalThis.renovaPool = {
    async connect() {
      return client;
    },
    query: client.query,
  };

  return {
    orgId,
    user: { id: userId, role: "org", org_id: orgId },
    modules,
    audits,
    getHasSchema: () => hasSchema,
  };
}

test("completeModule acepta directo los 3 cursos de la Academia con folio", async () => {
  const ctx = installMockPool({ schemaReady: true });

  for (const [key, prefix] of [
    ["marketing", "MKT"],
    ["proyectos", "PRY"],
    ["contabilidad", "CON"],
  ]) {
    const result = await completeModule({
      user: ctx.user,
      params: { orgId: ctx.orgId, moduleKey: key },
    });
    assert.equal(result.status, "approved");
    assert.match(
      result.certificate_folio,
      new RegExp(`^RNV-${prefix}-\\d{4}-\\d{4}$`),
    );
    assert.ok(result.completed_at instanceof Date);
    assert.ok(result.reviewed_at instanceof Date);
  }

  assert.equal(ctx.audits.length, 3);
  assert.ok(ctx.audits.every((a) => a.action === "approved"));

  await assert.rejects(
    () =>
      completeModule({
        user: ctx.user,
        params: { orgId: ctx.orgId, moduleKey: "contabilidad" },
      }),
    (err) => err instanceof ApiError && err.status === 409,
  );
});

test("completeModule evita el error 503 si falta la migración 009 (auto-migración y fallback)", async () => {
  // Caso 1: base sin 009 pero con permisos DDL -> crea secuencia/columnas y genera folio.
  const autoCtx = installMockPool({ schemaReady: false, allowDdl: true });
  const autoDone = await completeModule({
    user: autoCtx.user,
    params: { orgId: autoCtx.orgId, moduleKey: "contabilidad" },
  });
  assert.equal(autoCtx.getHasSchema(), true);
  assert.equal(autoDone.status, "approved");
  assert.match(autoDone.certificate_folio, /^RNV-CON-\d{4}-0001$/);

  // Caso 2: base sin 009 y sin permisos DDL -> hace rollback al savepoint y aprueba sin 503.
  const fallbackCtx = installMockPool({ schemaReady: false, allowDdl: false });
  const fallbackDone = await completeModule({
    user: fallbackCtx.user,
    params: { orgId: fallbackCtx.orgId, moduleKey: "contabilidad" },
  });
  assert.equal(fallbackCtx.getHasSchema(), false);
  assert.equal(fallbackDone.status, "approved");
  assert.equal(fallbackDone.certificate_folio, null);
  assert.equal(fallbackCtx.audits.length, 1);
  assert.equal(fallbackCtx.audits[0].action, "approved");
});
