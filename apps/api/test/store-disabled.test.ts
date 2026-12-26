import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import { migrateUp } from "../src/store/migrate.js";
import { enterStore, withPlatform, withUser } from "../src/store/context.js";
import * as T from "../src/store/schema.js";
import { api, lastCode, makeUser, pngBuffer, upload } from "./helpers.js";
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
  it("صور المنتجات مرفوضة والمتجر معطّل، وبقية الصور تعمل", async () => {
    const u = await makeUser(), png = await pngBuffer();
    expect(await upload(u.token, png, "p.png", "?purpose=product")).toMatchObject({ status: 400, body: { error: { code: "store_disabled" } } });
    expect((await upload(u.token, png, "a.png", "?purpose=avatar")).status).toBe(200);
  });
  it("متجر فُعّل ثم عُطّل: حذف الحساب لا يُمنع، ويمحو بيانات صاحبه", async () => {
    await migrateUp();
    const u = await makeUser(), other = await makeUser(), sid = crypto.randomUUID(), oid = crypto.randomUUID();
    const address = { recipient: "سارة", phone: "+213555000111", country: "DZ", region: null, city: "وهران", postalCode: null, line1: "شارع 1", line2: null };
    for (const x of [u, other]) await withUser(x.id, async ({ tx }) => {
      await tx.insert(T.customers).values({ userId: x.id });
      await tx.insert(T.addresses).values({ ...address, userId: x.id });
    });
    await withUser(u.id, async ({ tx }) => {
      await enterStore(tx, sid);
      await tx.insert(T.stores).values({ id: sid, ownerId: u.id, slug: `d-${sid.slice(0, 8)}`, name: "متجر", country: "DZ", currency: "DZD", status: "active", contactEmail: "c@example.com" });
      await tx.insert(T.members).values({ storeId: sid, userId: u.id, role: "owner", status: "active" });
      await tx.insert(T.orders).values({ id: oid, number: "D234567892", checkoutId: crypto.randomUUID(), userId: u.id, storeId: sid, storeName: "متجر", currency: "DZD", subtotalMinor: 100, shippingMinor: 0, totalMinor: 100, shipping: { name: "توصيل", minDays: null, maxDays: null }, address, note: "ملاحظة", searchText: "سارة" });
    });
    await api("POST", "/auth/account/delete/request", { token: u.token });
    expect((await api("POST", "/auth/account/delete", { token: u.token, body: { code: lastCode(u.email), password: "Passw0rd!x" } })).status).toBe(200);
    const left = (id: string) => withUser(id, async ({ tx }) => (await tx.select().from(T.addresses)).length);
    expect([await left(u.id), await left(other.id)]).toEqual([0, 1]);
    const [s, o] = await withPlatform(other.id, async ({ tx }) => [(await tx.select().from(T.stores).where(eq(T.stores.id, sid)))[0], (await tx.select().from(T.orders).where(eq(T.orders.id, oid)))[0]] as const);
    expect(s).toMatchObject({ status: "closed", contactEmail: null });
    expect(o).toMatchObject({ address: {}, note: null, searchText: "d234567892" });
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
