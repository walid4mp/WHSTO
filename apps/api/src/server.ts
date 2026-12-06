import { buildApp } from "./app.js";
import { config } from "./config.js";
import { initRealtime } from "./lib/realtime.js";
import { runMigrations } from "./db/migrate.js";
import { startJobs } from "./jobs.js";

await runMigrations();
const app = await buildApp();
await app.ready();
initRealtime(app.server);
await app.listen({ port: config.PORT, host: config.HOST });
startJobs(app.log);
