import pg from "pg";
export default async function () {
  const c = new pg.Client({ connectionString: "postgres://whsto:whsto_dev@localhost:5432/whsto_test" });
  await c.connect();
  await c.query("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
  await c.end();
  process.env.DATABASE_URL = "postgres://whsto:whsto_dev@localhost:5432/whsto_test";
  process.env.NODE_ENV = "test";
  const { runMigrations } = await import("../src/db/migrate.js");
  const { pool } = await import("../src/db/index.js");
  await runMigrations();
  await pool.end();
}
