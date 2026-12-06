import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { db, pool } from "./index.js";

const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../drizzle");
export async function runMigrations() {
  await migrate(db, { migrationsFolder: folder });
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runMigrations().then(async () => { console.log("✓ تم تطبيق الترحيلات"); await pool.end(); })
    .catch(async (e) => { console.error(e); await pool.end(); process.exit(1); });
}
