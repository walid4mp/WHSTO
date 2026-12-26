import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Redis } from "ioredis";
import { config } from "./config.js";
import { TRUSTED_PROXIES } from "./lib/trusted-proxies.js";
import { AppError } from "./lib/errors.js";
import { modules } from "./modules/index.js";

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? (config.NODE_ENV === "development" ? { transport: { target: "pino-pretty" } } : config.NODE_ENV === "production"),
    trustProxy: TRUSTED_PROXIES,
    bodyLimit: 2 * 1024 * 1024,
  });
  await app.register(helmet, { crossOriginResourcePolicy: { policy: "cross-origin" } });
  // كل الأفعال المستخدمة فعلاً؛ الافتراضي في @fastify/cors هو GET,HEAD,POST فقط فيُحجب PATCH/PUT/DELETE بين النطاقات
  await app.register(cors, { origin: config.WEB_ORIGINS.split(",").map((s) => s.trim()), credentials: true, methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"], maxAge: 600 });
  await app.register(rateLimit, {
    global: true, max: 300, timeWindow: "1 minute",
    redis: config.REDIS_URL ? new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1 }) : undefined,
    allowList: () => config.NODE_ENV === "test" && process.env.RATE_LIMIT_IN_TESTS !== "1",
    keyGenerator: (req) => req.ip,
  });
  await app.register(multipart, { limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 10 } });

  // Stripe يحتاج الجسم الخام للتحقق من التوقيع
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
    (req as unknown as { rawBody: Buffer }).rawBody = body as Buffer;
    if (!(body as Buffer).length) return done(null, {});
    try { done(null, JSON.parse((body as Buffer).toString("utf8"))); }
    catch { done(new AppError(400, "invalid_json"), undefined); }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    const e = err as { statusCode?: number; code?: string; message: string };
    if (e.statusCode === 429) return reply.status(429).send({ error: { code: "rate_limited", message: "Too many requests" } });
    // رموز واضحة للعميل بدل رموز Fastify الداخلية (الملف أكبر من الحد، أو طلب ليس multipart)
    if (e.statusCode === 413) return reply.status(413).send({ error: { code: "file_too_large", message: "File too large", details: { maxMb: config.MAX_UPLOAD_MB } } });
    if (e.code === "FST_INVALID_MULTIPART_CONTENT_TYPE") return reply.status(400).send({ error: { code: "no_file", message: e.message } });
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: { code: e.code ?? "bad_request", message: e.message } });
    // انتهاك قيود قاعدة البيانات
    const pgCode = (err as { cause?: { code?: string } }).cause?.code ?? (err as { code?: string }).code;
    if (pgCode === "23505") return reply.status(409).send({ error: { code: "duplicate", message: "Already exists" } });
    if (pgCode === "23514") return reply.status(400).send({ error: { code: "constraint_violation", message: "Constraint violated" } });
    if (pgCode === "23503") return reply.status(400).send({ error: { code: "invalid_reference", message: "Referenced entity not found" } });
    req.log.error(err);
    return reply.status(500).send({ error: { code: "internal_error", message: "Internal server error" } });
  });

  app.get("/health", async () => ({ ok: true, service: "whsto-api", time: new Date().toISOString() }));
  // حالة الخدمات الخارجية (قيم منطقية فقط، بلا أسرار) — تُخزَّن نتيجتها 30 ثانية حتى لا تُستنزف
  let svcCache: { at: number; body: unknown } | null = null;
  app.get("/health/services", async () => {
    if (svcCache && Date.now() - svcCache.at < 30_000) return svcCache.body;
    const { rtcHealth } = await import("./lib/rtc.js");
    const dbCheck = async () => {
      const t0 = Date.now();
      try { await (await import("./db/index.js")).pool.query("select 1"); return { ok: true, latencyMs: Date.now() - t0 }; }
      catch { return { ok: false, latencyMs: Date.now() - t0 }; }
    };
    const body = {
      db: await dbCheck(),
      rtc: await rtcHealth(),
      storage: await (await import("./lib/storage.js")).storageHealth(),
      mail: await (await import("./lib/mailer.js")).mailHealth(),
      ai: await (await import("./lib/ai.js")).aiHealth(),
      push: { android: await (await import("./lib/firebase.js")).fcmHealth(), expo: await (await import("./lib/expo-push.js")).expoHealth() },
      time: new Date().toISOString(),
    };
    svcCache = { at: Date.now(), body };
    return body;
  });
  // أصول الهدايا المدمجة (SVGA وأيقونات): ثابتة الاسم، تُخزَّن مؤقتاً أسبوعاً مع ETag
  await app.register(fastifyStatic, {
    root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../static"), prefix: "/static/", decorateReply: false,
    maxAge: "7d", etag: true, lastModified: true,
    setHeaders: (res, file) => { if (file.endsWith(".svga")) res.raw.setHeader("Content-Type", "application/octet-stream"); },
  });
  for (const m of modules) await app.register(m, { prefix: "/v1" });
  return app;
}
