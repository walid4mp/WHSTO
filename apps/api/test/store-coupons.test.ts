import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
vi.hoisted(() => { process.env.STORE_ENABLED = "true"; });
import { createStoreClient, discountOf, endpoints as E, type StoreClient } from "@whsto/store-api";
import { db, pool } from "../src/db/index.js";
import { migrateDown, migrateUp } from "../src/store/migrate.js";
import { enterStore, withoutContext, withUser } from "../src/store/context.js";
import * as T from "../src/store/schema.js";
import { getApp, makeUser, uniq } from "./helpers.js";

/** قسائم الخصم والمفضلة */
let base = "", guest: StoreClient;
const client = (token: string | null) => createStoreClient({ baseUrl: base, getToken: () => token });
const user = async () => { const u = await makeUser(); return { ...u, c: client(u.token) }; };
const fails = (p: Promise<unknown>, status: number, code?: string) => expect(p).rejects.toMatchObject({ status, ...(code ? { code } : {}) });
const dbError = async (p: Promise<unknown>, re: RegExp) => { const e = await p.then(() => null, (x) => x); expect(String(e?.cause?.message ?? e?.message)).toMatch(re); };
const key = () => crypto.randomUUID();
let phones = 0; const phone = () => `+2135560${String(10000 + ++phones)}`;

async function shop() {
  const o = await user(), s = (await o.c.call(E.createStore, { body: { slug: `c-${uniq()}`, name: "متجر القسائم", country: "DZ", currency: "DZD" } })).store, params = { storeId: s.id };
  await o.c.call(E.setStoreStatus, { params, body: { status: "active" } });
  const r = (await o.c.call(E.createRate, { params, body: { name: "توصيل", countries: ["DZ"], price: 50000 } })).rate;
  const p = (await o.c.call(E.createProduct, { params, body: { title: { ar: "قميص" }, variants: [{ price: 250000, initialStock: 50 }] } })).product;
  await o.c.call(E.updateProduct, { params: { ...params, productId: p.id }, body: { status: "active" } });
  return { o, s, params, r, p, v: p.variants[0].id };
}
type Shop = Awaited<ReturnType<typeof shop>>;
const coupon = async (x: Shop, b: Record<string, unknown> = {}) => (await x.o.c.call(E.createCoupon, { params: x.params, body: { code: `K${uniq()}`.replace(/[^a-z0-9]/gi, "").slice(0, 20), ...("amount" in b ? {} : { percent: 10 }), ...b } as never })).coupon;
const buy = (x: Shop, code: string | undefined, discount: number, o: { phone?: string; qty?: number; key?: string } = {}) => guest.call(E.guestCheckout, { body: { key: o.key ?? key(), contact: { recipient: "أمين", phone: o.phone ?? phone(), country: "DZ", commune: 3101 }, items: [{ variantId: x.v, qty: o.qty ?? 1 }], stores: [{ storeId: x.s.id, rateId: x.r.id, total: 250000 * (o.qty ?? 1) - discount + 50000, coupon: code }] } });
const used = async (x: Shop, id: string) => (await x.o.c.call(E.coupons, { params: x.params })).items.find((c) => c.id === id)!.used;

beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS store CASCADE; DROP TABLE IF EXISTS public.__store_migrations");
  await migrateUp();
  const app = await getApp(); await app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`; guest = client(null);
});
afterAll(async () => { await (await getApp()).close(); });

describe("حساب الخصم", () => {
  const dzd = (amount: number) => ({ amount, currency: "DZD" }), of = (x: object) => ({ code: "A", percent: null, amount: null, min: dzd(0), ...x });
  it("يُقرّب إلى دينار كامل، ولا يتجاوز ثمن المنتجات، ويحترم الحد الأدنى والعملات بلا كسور", () => {
    expect(discountOf(of({ percent: 15 }), 129900, "DZD")).toBe(19400); // 194.85 ← 194
    expect(discountOf(of({ amount: dzd(500000) }), 129900, "DZD")).toBe(129900);
    expect(discountOf(of({ percent: 50, min: dzd(200000) }), 199999, "DZD")).toBe(0);
    expect(discountOf(of({ percent: 10, min: { amount: 0, currency: "JPY" } }), 1235, "JPY")).toBe(123);
  });
});

describe("القسائم", () => {
  it("البائع يصنعها والزبون يتحقق منها ويشتري بها، والخصم محفوظ في الطلب عند الطرفين", async () => {
    const x = await shop(), k = await coupon(x, { code: "ramadan-20", percent: 20 });
    expect(k).toMatchObject({ code: "RAMADAN20", used: 0, active: true });
    expect((await guest.call(E.checkCoupon, { body: { storeId: x.s.id, code: " Ramadan 20 " } })).coupon).toEqual({ code: "RAMADAN20", percent: 20, amount: null, min: { amount: 0, currency: "DZD" } });
    const kk = key(), { orders: [o] } = await buy(x, "ramadan20", 50000, { key: kk });
    expect((await guest.call(E.guestOrders, { body: { keys: [kk] } })).items[0]).toMatchObject({ subtotal: { amount: 250000 }, discount: { amount: 50000 }, coupon: "RAMADAN20", total: { amount: 250000 } });
    expect((await x.o.c.call(E.merchantOrder, { params: { ...x.params, orderId: o.id } })).order).toMatchObject({ discount: { amount: 50000 }, total: { amount: 250000 } });
    // إعادة الإرسال لا تستهلك القسيمة مرتين
    expect((await buy(x, "ramadan20", 50000, { key: kk })).orders[0].id).toBe(o.id);
    expect(await used(x, k.id)).toBe(1);
  });
  it("الخادم يحسب الخصم بنفسه: مجموع ناقص بلا قسيمة، أو أكبر من حقها، يُرفض ولا يُنشأ شيء", async () => {
    const x = await shop(), k = await coupon(x);
    await fails(buy(x, undefined, 25000), 409, "cart_changed");
    await fails(buy(x, k.code, 100000), 409, "cart_changed");
    expect(await used(x, k.id)).toBe(0);
  });
  it("مرة لكل زبون بحسابه أو هاتفه، والإلغاء يعيدها", async () => {
    const x = await shop(), k = await coupon(x), ph = phone(), first = key(), { orders: [o] } = await buy(x, k.code, 25000, { phone: ph, key: first });
    await fails(buy(x, k.code, 25000, { phone: ph }), 409, "coupon_once");
    // الرقم نفسه من حساب
    const u = await user(), a = (await u.c.call(E.createAddress, { body: { recipient: "أمين", phone: ph, country: "DZ", commune: 3101, line1: "شارع 1" } })).address, b = (await u.c.call(E.createAddress, { body: { recipient: "أمين", phone: phone(), country: "DZ", commune: 3101, line1: "شارع 1" } })).address;
    await u.c.call(E.addToCart, { body: { variantId: x.v } });
    const mine = (addressId: string) => u.c.call(E.checkout, { body: { checkoutId: key(), addressId, stores: [{ storeId: x.s.id, rateId: x.r.id, total: 275000, coupon: k.code }] } });
    await fails(mine(a.id), 409, "coupon_once");
    await mine(b.id);
    await u.c.call(E.addToCart, { body: { variantId: x.v } });
    const other = (await u.c.call(E.createAddress, { body: { recipient: "أمين", phone: phone(), country: "DZ", commune: 3101, line1: "شارع 1" } })).address;
    await fails(mine(other.id), 409, "coupon_once"); // رقم آخر لكن الحساب نفسه
    expect(await used(x, k.id)).toBe(2);
    await guest.call(E.guestCancel, { params: { id: o.id }, body: { key: first } });
    expect(await used(x, k.id)).toBe(1);
    await buy(x, k.code, 25000, { phone: ph });
  });
  it("الحد الأقصى لا يُتجاوز بشراء متزامن", async () => {
    const x = await shop(), k = await coupon(x, { maxUses: 3 }), r = await Promise.allSettled(Array.from({ length: 8 }, () => buy(x, k.code, 25000)));
    expect(r.filter((y) => y.status === "fulfilled").length).toBe(3);
    for (const y of r) if (y.status === "rejected") expect(y.reason).toMatchObject({ status: 409, code: "coupon_used_up" });
    expect(await used(x, k.id)).toBe(3);
  });
  it("المنتهية والموقوفة والمجهولة وقسيمة متجر آخر وما دون الحد: لكل حالة رد", async () => {
    const x = await shop(), y = await shop(), k = await coupon(x, { amount: 30000, min: 400000 }), check = (code: string, storeId = x.s.id) => guest.call(E.checkCoupon, { body: { storeId, code } });
    await fails(buy(x, k.code, 30000), 409, "coupon_min");
    await buy(x, k.code, 30000, { qty: 2 });
    await fails(check(k.code, y.s.id), 404, "coupon_not_found"); await fails(check("NOPE"), 404, "coupon_not_found");
    await x.o.c.call(E.setCoupon, { params: { ...x.params, couponId: k.id }, body: { active: false } });
    await fails(check(k.code), 404, "coupon_not_found"); await fails(buy(x, k.code, 30000, { qty: 2 }), 404, "coupon_not_found");
    const e = await coupon(x, { endsAt: new Date(Date.now() + 86400_000).toISOString() });
    await db.transaction(async (tx) => { await enterStore(tx, x.s.id); await tx.update(T.coupons).set({ endsAt: new Date(Date.now() - 1000) }).where(eq(T.coupons.id, e.id)); });
    await fails(check(e.code), 409, "coupon_ended"); await fails(buy(x, e.code, 25000), 409, "coupon_ended");
  });
  it("المدخلات والصلاحيات: رمز مكرر، قيمتان، تاريخ ماضٍ، وغير صاحب المتجر", async () => {
    const x = await shop(), k = await coupon(x), stranger = await user(), make = (b: object, c = x.o.c) => c.call(E.createCoupon, { params: x.params, body: { code: "ABC123", ...b } as never });
    await fails(make({ code: k.code, percent: 5 }), 409, "coupon_exists");
    await fails(make({ percent: 5, amount: 100 }), 400); await fails(make({}), 400); await fails(make({ percent: 95 }), 400); await fails(make({ code: "عرض", percent: 5 }), 400);
    await fails(make({ percent: 5, endsAt: new Date(Date.now() - 1000).toISOString() }), 400, "coupon_past");
    await fails(make({ percent: 5 }, stranger.c), 404); await fails(stranger.c.call(E.coupons, { params: x.params }), 404); await fails(stranger.c.call(E.setCoupon, { params: { ...x.params, couponId: k.id }, body: { active: false } }), 404);
  });
  it("القاعدة نفسها تمنع: قراءة القسائم بلا سياق، وتغيير الخصم، ومجموع لا يطابق", async () => {
    const x = await shop(), k = await coupon(x), { orders: [o] } = await buy(x, k.code, 25000);
    expect(await withoutContext((tx) => tx.select().from(T.coupons))).toEqual([]);
    const inStore = (f: Parameters<typeof withUser>[1]) => withUser(x.o.id, async (s) => { await enterStore(s.tx, x.s.id); return f(s); });
    await dbError(inStore(({ tx }) => tx.update(T.coupons).set({ percent: 50 }).where(eq(T.coupons.id, k.id))), /immutable/);
    await dbError(inStore(({ tx }) => tx.update(T.orders).set({ discountMinor: 1 }).where(eq(T.orders.id, o.id))), /immutable/);
    await dbError(inStore(({ tx }) => tx.execute(sql`INSERT INTO store.orders (number, checkout_id, user_id, store_id, store_name, currency, subtotal_minor, shipping_minor, total_minor, shipping, address) VALUES ('WS-BAD', ${key()}, ${x.o.id}, ${x.s.id}, 'x', 'DZD', 1000, 0, 500, '{}', '{}')`)), /orders_total_check/);
  });
  it("الهجرة لا تتراجع مع طلب بخصم", async () => { expect(await migrateDown(true)).toBe("0008_social_link"); expect(await migrateDown(true)).toBe("0007_plans_reminders"); await expect(migrateDown(true)).rejects.toThrow(/discounted orders exist/); await migrateUp(); });
});

describe("المفضلة", () => {
  it("تُحفظ مرة، وتُخفي ما أوقف عرضه، ولا يراها غير صاحبها، وتُحذف", async () => {
    const x = await shop(), u = await user(), v = await user(), id = x.p.id, get = async () => ({ ...(await u.c.call(E.favorites, {})), ...(await u.c.call(E.favoriteIds, {})) });
    await fails(guest.call(E.favorites, {}), 401);
    await u.c.call(E.addFavorite, { params: { id } }); await u.c.call(E.addFavorite, { params: { id } });
    expect((await get()).items.map((p) => p.id)).toEqual([id]);
    expect((await v.c.call(E.favoriteIds, {})).ids).toEqual([]);
    await x.o.c.call(E.updateProduct, { params: { ...x.params, productId: id }, body: { status: "archived" } });
    expect(await get()).toEqual({ ids: [id], items: [] });
    await fails(v.c.call(E.addFavorite, { params: { id } }), 404, "product_not_found");
    await u.c.call(E.removeFavorite, { params: { id } });
    expect((await get()).ids).toEqual([]);
  });
});
