import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";
import { config } from "../config.js";
import { directUrl, poolOptions } from "./url.js";

const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../drizzle");
const LOCK_ID = 774_212;

/** اتصال مباشر واحد مع قفل، فلا تتصادم نسختان تُقلعان معاً أثناء النشر */
export async function runMigrations() {
  const client = new pg.Client(poolOptions(config.DATABASE_URL_DIRECT ?? directUrl(config.DATABASE_URL)));
  client.on("error", (e) => console.error(`[db] migration connection lost: ${e.name}`));
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
    await migrate(drizzle(client), { migrationsFolder: folder });
  } finally {
    // تحرير صريح: لو مرّ الاتصال عبر مجمّع لبقي القفل معلقاً على اتصال الخادم
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]).catch(() => {});
    await client.end();
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runMigrations().then(() => console.log("✓ تم تطبيق الترحيلات"))
    .catch((e) => { console.error(e); process.exit(1); });
}
