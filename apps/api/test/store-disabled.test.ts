import { afterAll, describe, expect, it } from "vitest";
import { pool } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { config } from "../src/config.js";

/** المتجر لا يغيّر شيئاً في WHSTO ما لم يُفعَّل وتُطبَّق هجراته */
describe("تعطيل المتجر", () => {
  afterAll(() => { config.STORE_ENABLED = "false"; });
  it("معطّل افتراضياً", async () => {
    expect(config.STORE_ENABLED).toBe("false");
    const app = await buildApp({ logger: false });
    expect((await app.inject("/v1/store/config")).statusCode).toBe(404);
    await app.close();
  });
  it("مفعّل بلا هجرات: لا مسارات للمتجر، وبقية WHSTO تعمل", async () => {
    await pool.query("DROP SCHEMA IF EXISTS store CASCADE; DROP TABLE IF EXISTS public.__store_migrations");
    config.STORE_ENABLED = "true";
    const app = await buildApp({ logger: false });
    expect((await app.inject("/v1/store/config")).statusCode).toBe(404);
    expect((await app.inject("/health")).statusCode).toBe(200);
    await app.close();
  });
});
