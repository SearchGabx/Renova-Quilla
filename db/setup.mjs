import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import pg from "pg";

const { DATABASE_URL, DEMO_PASSWORD, RENOVA_DEMO } = process.env;
if (!DATABASE_URL) throw new Error("Define DATABASE_URL en .env.local");
const db = new pg.Client({ connectionString: DATABASE_URL });

async function seed() {
  if (
    RENOVA_DEMO !== "true" ||
    !DEMO_PASSWORD ||
    DEMO_PASSWORD.length < 12 ||
    bcrypt.truncates(DEMO_PASSWORD)
  ) {
    throw new Error(
      "Configura RENOVA_DEMO=true y DEMO_PASSWORD de 12 a 72 bytes.",
    );
  }
  const offlineDemo = !process.env.RENOVA_BADGE_CONTRACT_ID?.trim() &&
    !process.env.TRUSTLESS_WORK_API_KEY?.trim();
  for (const role of ["admin", "donor", "org"]) {
    const result = await db.query(
      "INSERT INTO users (email,password_hash,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id",
      [role + "@renova.test", await bcrypt.hash(DEMO_PASSWORD, 12), role],
    );
    if (!result.rowCount || role !== "org") continue;
    const org = await db.query(
      "INSERT INTO organizations (user_id,name,credential_status) VALUES ($1,$2,$3) RETURNING id",
      [result.rows[0].id, "Colectivo Río Abajo", offlineDemo ? "Active" : "None"],
    );
    const orgId = org.rows[0].id;
    await db.query(
      `INSERT INTO module_progress (
         org_id,module_key,status,mock_deliverable,completed_at,reviewed_at,
         certificate_folio,certificate_issued_at
       )
       SELECT $1, key, 'approved', 'Ejemplo aprobado', now(), now(),
         'RNV-' || CASE key
           WHEN 'marketing' THEN 'MKT'
           WHEN 'proyectos' THEN 'PRY'
           ELSE 'CON'
         END || '-' || to_char(now(), 'YYYY') || '-' ||
         lpad(nextval('course_certificate_seq')::text, 4, '0'),
         now()
       FROM unnest(ARRAY['marketing','proyectos','contabilidad']) AS key`,
      [orgId],
    );
    if (!offlineDemo) continue;
    const campaigns = [
      [
        "Tambores para el barrio",
        "Cultura",
        "Instrumentos y sonido para las clases de percusión de la escuela comunitaria.",
        ["Tambores", "Equipo de sonido", "Taller abierto"],
        650000,
      ],
      [
        "Huertas del Caribe",
        "Ambiente",
        "Semillas y herramientas para cultivar alimentos en patios comunitarios.",
        ["Preparar la tierra", "Sembrar", "Instalar el riego"],
        320000,
      ],
      [
        "Lecturas junto al río",
        "Educación",
        "Una biblioteca itinerante para llevar libros a los barrios de Barranquilla.",
        ["Comprar libros", "Equipar la biblioteca", "Iniciar el recorrido"],
        180000,
      ],
    ];
    for (const [title, category, summary, steps, raised] of campaigns) {
      const project = await db.query(
        `INSERT INTO campaigns (org_id,title,category,public_summary,goal_cop)
        VALUES ($1,$2,$3,$4,1000000) RETURNING id`,
        [orgId, title, category, summary],
      );
      await db.query(
        `INSERT INTO milestones (campaign_id,position,title,amount_cop)
        SELECT $1,n,label,CASE WHEN n=1 THEN 500000 ELSE 250000 END
        FROM unnest($2::text[]) WITH ORDINALITY AS step(label,n)`,
        [project.rows[0].id, steps],
      );
      await db.query(
        `INSERT INTO donation_receipts (campaign_id,donor_user_id,donation_channel,receipt_status,amount_cop,simulated)
         SELECT $1,id,'DirectToOrg','EscrowFunded',$2,true FROM users
         WHERE role='donor' AND email='donor@renova.test'`,
        [project.rows[0].id, raised],
      );
    }
  }
}

await db.connect();
try {
  await db.query("BEGIN");
  await db.query("SELECT pg_advisory_xact_lock(302441, 1)");
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY,
    checksum text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const applied = new Map(
    (
      await db.query("SELECT version, checksum FROM schema_migrations")
    ).rows.map(({ version, checksum }) => [version, checksum]),
  );
  const directory = new URL("migrations/", import.meta.url);
  const files = (await readdir(directory))
    .filter((file) => /^\d{3}_.+\.sql$/.test(file))
    .sort();
  for (const file of files) {
    const sql = await readFile(new URL(file, directory), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    if (applied.has(file)) {
      // El PR #20 publicó temporalmente 001 con las tablas que ahora crea 003.
      if (
        file === "001_initial_schema.sql" &&
        applied.get(file) === "da0a1b565287ad4290dec7d0e7d91a89ee42dcdb642714561c7a69781d46f680" &&
        checksum === "ac5c45ef9f0f6d46502928686d1bc2f80f673dc5ab0b1cd8f3e51f189115da3b"
      ) {
        await db.query(
          "UPDATE schema_migrations SET checksum = $1 WHERE version = $2",
          [checksum, file],
        );
        continue;
      }
      if (applied.get(file) !== checksum)
        throw new Error(`Cambió la migración aplicada ${file}.`);
      continue;
    }
    await db.query(sql);
    await db.query(
      "INSERT INTO schema_migrations(version, checksum) VALUES ($1, $2)",
      [file, checksum],
    );
    console.log(`Aplicada ${file}`);
  }
  if (process.argv.includes("--seed")) await seed();
  await db.query("COMMIT");
  console.log("Base de Renova preparada.");
} catch (error) {
  await db.query("ROLLBACK");
  throw error;
} finally {
  await db.end();
}
