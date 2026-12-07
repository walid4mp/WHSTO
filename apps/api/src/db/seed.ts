/**
 * بيانات الكتالوج الأساسية فقط (هدايا، باقات، إنجازات، ألعاب، ملصقات، إعدادات، صفحات).
 * لا ينشئ مستخدمين وهميين ولا أرقاماً مزيفة. آمن للتشغيل أكثر من مرة.
 */
import "dotenv/config";
import { pool } from "./index.js";
import { runMigrations } from "./migrate.js";
import { seedCatalog } from "./catalog.js";

async function main() {
  await runMigrations();
  const n = await seedCatalog();
  console.log(`seed: OK (${n} gifts)`);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
