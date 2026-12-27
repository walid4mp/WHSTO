import { describe, it, expect, vi } from "vitest";
import pg from "pg";
import { config } from "../src/config.js";
import { pool } from "../src/db/index.js";
import { dbHealth } from "../src/db/health.js";
import { describeDatabase, directUrl, pooledUrl, poolOptions } from "../src/db/url.js";
import { runMigrations } from "../src/db/migrate.js";
import { runJobsOnce } from "../src/jobs.js";

const NEON = "postgresql://u:p@ep-cool-name-123-pooler.eu-central-1.aws.neon.tech/whsto?sslmode=require&channel_binding=require";

describe("الاتصال بالقاعدة", () => {
  it("يميز المزوّد، ويشتق الاتصال المباشر، ويفرض TLS مع التحقق على Neon", () => {
    expect(describeDatabase(NEON)).toEqual({ provider: "neon", pooled: true });
    expect(describeDatabase("postgres://u:p@dpg-abc-a/whsto").provider).toBe("render");
    expect(describeDatabase("postgres://u:p@x.neon.tech.evil.com/w").provider).toBe("other");
    expect(new URL(directUrl(NEON)).hostname).toBe("ep-cool-name-123.eu-central-1.aws.neon.tech");
    expect(directUrl("postgres://u:p@my-pooler.example.com/w")).toContain("my-pooler.example.com");
    for (const u of [NEON, NEON.replace("sslmode=require", "sslmode=disable")]) {
      expect((new pg.Client(poolOptions(u)) as unknown as { ssl: unknown }).ssl).toEqual({ rejectUnauthorized: true });
    }
  });

  it("الخادم يمر عبر مجمّع Neon ولو كان الرابط مباشراً، ويمكن إيقافه، ولا يمس غير Neon", () => {
    const direct = directUrl(NEON), other = "postgres://u:p@db.example.com:5432/w?x=1";
    expect(pooledUrl(direct, true)).toBe(NEON); // المستخدم وكلمة السر والقاعدة كما هي
    expect(pooledUrl(NEON, true)).toBe(NEON);
    expect(pooledUrl(direct, false)).toBe(direct);
    for (const u of [other, "postgres://u:p@x.neon.tech.evil.com/w"]) expect(pooledUrl(u, true)).toBe(u);
  });

  it("انقطاع الاتصالات الخاملة (سكون Neon) لا يُسقط الخادم، والطلب التالي ينجح", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const c = await pool.connect();
    c.release();
    (c as unknown as { connection: { stream: { destroy(e: Error): void } } }).connection.stream.destroy(new Error("Connection terminated"));
    await new Promise((r) => setTimeout(r, 100));
    expect((await pool.query("SELECT 1 AS x")).rows[0].x).toBe(1);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("المهام الدورية: نسخة واحدة فقط في اللحظة نفسها، والقفل يتحرر بعدها", async () => {
    const [a, b] = await Promise.all([runJobsOnce(), runJobsOnce()]);
    expect([a, b].filter((r) => "skipped" in r)).toHaveLength(1);
    expect(await runJobsOnce()).not.toHaveProperty("skipped");
  });

  it("الترحيلات المتزامنة آمنة، والفحص لا يكشف المضيف أو الأسرار", async () => {
    await pool.query("DROP SCHEMA IF EXISTS store CASCADE; DROP TABLE IF EXISTS public.__store_migrations"); // ما تركته اختبارات المتجر في القاعدة نفسها
    await Promise.all([runMigrations(), runMigrations()]);
    const h = await dbHealth();
    expect(h).toMatchObject({ ok: true, migrations: 36, tables: 137 });
    const u = new URL(config.DATABASE_URL);
    expect(JSON.stringify(h)).not.toContain(u.password);
    expect(JSON.stringify(h)).not.toContain(u.hostname + ":");
  });
});
