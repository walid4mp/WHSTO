import { buildApp } from "./app.js";
import { config } from "./config.js";
import { initRealtime } from "./lib/realtime.js";
import { runMigrations } from "./db/migrate.js";
import { seedCatalog, seedMusic } from "./db/catalog.js";
import { seedQuiz } from "./lib/quiz-seed/index.js";
import { seedPlans } from "./lib/plans.js";
import { startJobs } from "./jobs.js";

await runMigrations();
// بيانات الكتالوج الأساسية (هدايا، باقات، صفحات، ألعاب...) تُضاف إن كانت ناقصة فقط
await seedCatalog().catch((e) => console.error("catalog seed failed", e));
await seedMusic().catch((e) => console.error("music seed failed", e));
await seedPlans().catch((e) => console.error("plan seed failed", e));
await seedQuiz().then((r) => r.inserted && console.log(`quiz seed: +${r.inserted} questions`)).catch((e) => console.error("quiz seed failed", e));
// صور WHSTO المضمنة (البروفايل وحالات الحساب) تُسجل في المكتبة إن كانت ناقصة
await import("./lib/identity.js").then(({ syncBuiltinAssets }) => syncBuiltinAssets()).catch((e) => console.error("avatar assets sync failed", e));
const dbState = await (await import("./db/health.js")).dbHealth();
console.log(`[db] provider=${dbState.provider} pooled=${dbState.pooled} ok=${dbState.ok}${"tables" in dbState ? ` tables=${dbState.tables} migrations=${dbState.migrations}` : ""}`);
const app = await buildApp();
await app.ready();
initRealtime(app.server);
await app.listen({ port: config.PORT, host: config.HOST });
startJobs(app.log);
// المباريات الجارية (مؤقتات الأسئلة وأدوار الذكاء الاصطناعي ومهلات العودة) تُستأنف بعد إعادة التشغيل
void import("./lib/match.js").then(({ resumeMatches }) => resumeMatches()).then((n) => n && console.log(`[games] resumed ${n} live matches`)).catch((e) => console.error("[games] resume failed", e));
// فحص مسارات البريد عند الإقلاع (بالخلفية): يحدد المسار العامل قبل أول رسالة فلا ينتظر المستخدم مهلة منفذ محجوب
void import("./lib/mailer.js").then(({ mailHealth }) => mailHealth(0)).then((h) => {
  console.log(`[mail] provider=${h.provider} active=${h.active ?? "none"} ${h.routes.map((r) => `${r.id}:${r.ok ? "ok" : `fail(${r.error})`}`).join(" ")}`);
}).catch((e) => console.error(`[mail] health check failed: ${(e as Error).message}`));
