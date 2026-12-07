import { buildApp } from "./app.js";
import { config } from "./config.js";
import { initRealtime } from "./lib/realtime.js";
import { runMigrations } from "./db/migrate.js";
import { seedCatalog } from "./db/catalog.js";
import { startJobs } from "./jobs.js";

await runMigrations();
// بيانات الكتالوج الأساسية (هدايا، باقات، صفحات، ألعاب...) تُضاف إن كانت ناقصة فقط
await seedCatalog().catch((e) => console.error("catalog seed failed", e));
const app = await buildApp();
await app.ready();
initRealtime(app.server);
await app.listen({ port: config.PORT, host: config.HOST });
startJobs(app.log);
