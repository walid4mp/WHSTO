import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { makeUser } from "./helpers.js";
import { config } from "../src/config.js";

/** المتجر لا يغيّر شيئاً في WHSTO ما لم يُفعَّل وتُطبَّق هجراته */
describe("تعطيل المتجر", () => {
  afterAll(() => { config.STORE_ENABLED = "false"; });
  it("معطّل افتراضياً", async () => {
    expect(config.STORE_ENABLED).toBe("false");
    const app = await buildApp({ logger: false });
    expect((await app.inject("/v1/store/config")).statusCode).toBe(404);
    // قسم المتجر لا يظهر في لوحة إدارة WHSTO
    const u = await makeUser(); await db.update(schema.users).set({ adminRole: "super_admin" }).where(eq(schema.users.id, u.id));
    const me = (await app.inject({ url: "/v1/admin/me", headers: { authorization: `Bearer ${u.token}` } })).json();
    expect(me.permissions).toContain("users.view");
    expect(me.permissions.filter((p: string) => p.startsWith("store."))).toEqual([]);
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
