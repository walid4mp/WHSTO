import pg from "pg";
import { directUrl, poolOptions } from "../src/db/url.js";
export default async function () {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://whsto:whsto_dev@localhost:5432/whsto_test";
  // الاختبارات تمسح القاعدة: لا تعمل إلا على قاعدة اسمها يدل على أنها للاختبار
  if (!/test/.test(new URL(url).pathname)) throw new Error("TEST_DATABASE_URL must point to a database whose name contains \"test\"");
  const c = new pg.Client(poolOptions(directUrl(url)));
  await c.connect();
  await c.query("DROP SCHEMA IF EXISTS store CASCADE; DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
  await c.end();
  process.env.DATABASE_URL = url;
  process.env.NODE_ENV = "test";
  const { runMigrations } = await import("../src/db/migrate.js");
  const { pool } = await import("../src/db/index.js");
  await runMigrations();
  await pool.end();
}
