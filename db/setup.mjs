import { readFile } from "node:fs/promises";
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
  for (const role of ["admin", "donor", "org"]) {
    const result = await db.query(
      "INSERT INTO users (email,password_hash,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id",
      [role + "@renova.test", await bcrypt.hash(DEMO_PASSWORD, 12), role],
    );
    if (!result.rowCount || role !== "org") continue;
    const org = await db.query(
      "INSERT INTO organizations (user_id,name,credential_status) VALUES ($1,$2,'Active') RETURNING id",
      [result.rows[0].id, "Colectivo Río Abajo"],
    );
    const orgId = org.rows[0].id;
    await db.query(
      `INSERT INTO module_progress (org_id,module_key,status,mock_deliverable,completed_at,reviewed_at)
      SELECT $1, key,'approved','Ejemplo aprobado',now(),now()
      FROM unnest(ARRAY['marketing','proyectos','contabilidad']) AS key`,
      [orgId],
    );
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
  await db.query(
    await readFile(new URL("schema.sql", import.meta.url), "utf8"),
  );
  if (process.argv.includes("--seed")) await seed();
  await db.query("COMMIT");
  console.log("Base de Renova preparada.");
} catch (error) {
  await db.query("ROLLBACK");
  throw error;
} finally {
  await db.end();
}
