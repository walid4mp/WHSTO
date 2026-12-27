import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
vi.hoisted(() => { process.env.STORE_ENABLED = "true"; });
import { createStoreClient, endpoints as E, type StoreClient } from "@whsto/store-api";
import { db, pool, schema } from "../src/db/index.js";
import { withPlatform, withStore, withSystem, withUser } from "../src/store/context.js";
import { migrateDown, migrateUp } from "../src/store/migrate.js";
import { sweepReminders, tellFans } from "../src/store/notify.js";
import { sweepPlans } from "../src/store/plans.js";
import { pushText } from "../src/store/push.js";
import * as T from "../src/store/schema.js";
import { getApp, makeUser, uniq } from "./helpers.js";

/** باقات البائعين والتذكيرات */
let base = "", guest: StoreClient, boss: Awaited<ReturnType<typeof user>>;
const HOUR = 3600_000, DAY = 24 * HOUR;
const client = (token: string | null) => createStoreClient({ baseUrl: base, getToken: () => token });
const user = async () => { const u = await makeUser(); return { ...u, c: client(u.token) }; };
type U = Awaited<ReturnType<typeof user>>;
const fails = (p: Promise<unknown>, status: number, code?: string) => expect(p).rejects.toMatchObject({ status, ...(code ? { code } : {}) });
const dbError = async (p: Promise<unknown>, re: RegExp) => { const e = await p.then(() => null, (x) => x); expect(String(e?.cause?.message ?? e?.message)).toMatch(re); };
const types = async (u: U) => (await u.c.call(E.notifications, { query: { limit: 50 } })).items.map((n) => n.type);
const count = async (u: U, type: string) => (await types(u)).filter((t) => t === type).length;
/** ظهراً بتوقيت الجزائر: التذكيرات لا تُرسل ليلاً */
const noon = (() => { const d = new Date(); d.setUTCHours(11, 0, 0, 0); return d.getTime(); })();

const newStore = async (o: U) => (await o.c.call(E.createStore, { body: { slug: `p-${uniq()}`, name: "متجر الباقات", country: "DZ", currency: "DZD" } })).store;
const product = async (o: U, storeId: string, stock = 50) => {
  const p = (await o.c.call(E.createProduct, { params: { storeId }, body: { title: { ar: "قميص", en: "Shirt" }, variants: [{ price: 250000, initialStock: stock }] } })).product;
  await o.c.call(E.updateProduct, { params: { storeId, productId: p.id }, body: { status: "active" } }); return p;
};
async function shop(stock = 50) {
  const o = await user(), s = await newStore(o), params = { storeId: s.id };
  await o.c.call(E.setStoreStatus, { params, body: { status: "active" } });
  const r = (await o.c.call(E.createRate, { params, body: { name: "توصيل", countries: ["DZ"], price: 50000, minDays: 1, maxDays: 3 } })).rate, p = await product(o, s.id, stock);
  return { o, s, params, r, p, v: p.variants[0].id };
}
type Shop = Awaited<ReturnType<typeof shop>>;
async function buy(x: Shop, u: U, qty = 1) {
  const a = (await u.c.call(E.createAddress, { body: { recipient: "أمين", phone: "+213555000111", country: "DZ", commune: 3101, line1: "حي" } })).address;
  await u.c.call(E.addToCart, { body: { variantId: x.v, qty } });
  return (await u.c.call(E.checkout, { body: { checkoutId: crypto.randomUUID(), addressId: a.id, stores: [{ storeId: x.s.id, rateId: x.r.id, total: 250000 * qty + 50000 }] } })).orders[0];
}
const move = (x: Shop, orderId: string, status: "confirmed" | "shipped" | "delivered") => x.o.c.call(E.moveOrder, { params: { ...x.params, orderId }, body: { status } });
const settings = (body: object) => boss.c.call(E.adminUpdateSettings, { body });
const setUntil = (id: string, ms: number) => withSystem(({ tx }) => tx.update(T.stores).set({ planUntil: new Date(ms) }).where(eq(T.stores.id, id)));
const plans = async () => { const [trial, basic, pro] = (await boss.c.call(E.adminPlans, {})).items; return { trial, basic, pro }; };
const visible = (x: Shop) => guest.call(E.product, { params: { id: x.p.id } }).then(() => true, () => false);

beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS store CASCADE; DROP TABLE IF EXISTS public.__store_migrations");
  await migrateUp();
  const app = await getApp(); await app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`; guest = client(null); boss = await user();
  await db.update(schema.users).set({ adminRole: "super_admin" }).where(eq(schema.users.id, boss.id));
});
afterAll(async () => { await db.update(schema.users).set({ adminRole: null }).where(eq(schema.users.id, boss.id)); await (await getApp()).close(); });

describe("التذكيرات والإشعارات", () => {
  it("«هل وصلك طلبك؟» بعد مدة التوصيل المعلنة، مرة واحدة، ونهاراً فقط، ولا تصل من أوقفها", async () => {
    const x = await shop(), a = await user(), b = await user(), oa = await buy(x, a), ob = await buy(x, b);
    await b.c.call(E.updateShopper, { body: { reminders: false } });
    for (const o of [oa, ob]) { await move(x, o.id, "confirmed"); await move(x, o.id, "shipped"); }
    await sweepReminders(noon + 2 * DAY); expect(await count(a, "order_ask")).toBe(0); // التوصيل حتى 3 أيام
    await sweepReminders(noon + 4 * DAY - 10 * HOUR); expect(await count(a, "order_ask")).toBe(0); // الثانية ليلاً
    await sweepReminders(noon + 5 * DAY); await sweepReminders(noon + 6 * DAY);
    expect(await count(a, "order_ask")).toBe(1); expect(await count(b, "order_ask")).toBe(0);
    const n = (await a.c.call(E.notifications, { query: {} })).items.find((i) => i.type === "order_ask")!;
    expect(n.data).toMatchObject({ orderId: oa.id, number: oa.number, storeName: x.s.name });
    // «نعم وصلني» من الإشعار نفسه
    expect((await a.c.call(E.receiveOrder, { params: { id: oa.id } })).order.status).toBe("delivered");
    expect(await types(x.o)).toContain("order_received");
  });
  it("«قيّم البائع» بعد يوم من الوصول، ولا يُسأل من قيّم", async () => {
    const x = await shop(), a = await user(), b = await user();
    for (const u of [a, b]) { const o = await buy(x, u); await move(x, o.id, "confirmed"); await move(x, o.id, "delivered"); if (u === b) await b.c.call(E.saveReview, { body: { orderId: o.id, productId: null, rating: 5 } }); }
    await sweepReminders(noon + 2 * HOUR); expect(await count(a, "rate_ask")).toBe(0);
    await sweepReminders(noon + 2 * DAY); await sweepReminders(noon + 3 * DAY);
    expect(await count(a, "rate_ask")).toBe(1); expect(await count(b, "rate_ask")).toBe(0);
  });
  it("البائع: طلب ينتظر التأكيد ثم ينتظر الشحن، والطلب القديم جداً لا يُذكَّر به", async () => {
    const x = await shop(), o = await buy(x, await user());
    await sweepReminders(noon + 40 * DAY); expect(await count(x.o, "order_waiting")).toBe(0);
    await sweepReminders(noon + DAY); expect(await count(x.o, "order_waiting")).toBe(1);
    await move(x, o.id, "confirmed"); await sweepReminders(noon + 3 * DAY); await sweepReminders(noon + 4 * DAY);
    expect([await count(x.o, "order_waiting"), await count(x.o, "order_to_ship")]).toEqual([1, 1]);
  });
  it("المخزون: مرة عند بقاء القليل ومرة عند النفاد", async () => {
    const x = await shop(5);
    await buy(x, await user(), 1); expect(await count(x.o, "stock_low")).toBe(0);
    await buy(x, await user(), 1); await buy(x, await user(), 1); expect(await count(x.o, "stock_low")).toBe(1);
    await buy(x, await user(), 2); expect(await count(x.o, "stock_out")).toBe(1);
  });
  it("المفضلة: تخفيض السعر وعودة المنتج، مرة في الأسبوع، ولمن لم يوقفها", async () => {
    const x = await shop(1), a = await user(), b = await user(), params = { ...x.params, variantId: x.v };
    for (const u of [a, b]) await u.c.call(E.addFavorite, { params: { id: x.p.id } });
    await b.c.call(E.updateShopper, { body: { favAlerts: false } });
    await x.o.c.call(E.updateVariant, { params, body: { price: 260000 } });
    await x.o.c.call(E.updateVariant, { params, body: { price: 200000 } });
    await vi.waitFor(async () => expect(await count(a, "fav_price")).toBe(1));
    await tellFans(x.p.id, "fav_price"); expect(await count(a, "fav_price")).toBe(1); // تلاعب بالسعر لا يزعج أحداً
    await x.o.c.call(E.adjustStock, { params, body: { delta: -1, reason: "damage" } }); await x.o.c.call(E.adjustStock, { params, body: { delta: 4, reason: "restock" } });
    await vi.waitFor(async () => expect(await count(a, "fav_stock")).toBe(1));
    expect((await types(b)).filter((t) => t.startsWith("fav_"))).toEqual([]);
  });
  it("السلة المتروكة لمن قبل العروض فقط", async () => {
    const x = await shop(), a = await user(), b = await user();
    for (const u of [a, b]) await u.c.call(E.addToCart, { body: { variantId: x.v } });
    await a.c.call(E.updateShopper, { body: { marketingOptIn: true } });
    await sweepReminders(noon + 2 * DAY); await sweepReminders(noon + 2 * DAY + HOUR);
    expect([await count(a, "cart_left"), await count(b, "cart_left")]).toEqual([1, 0]);
  });
  it("الإدارة تعرف بمتجر ينتظر الموافقة وببلاغ، ولكل نوع نص هاتف", async () => {
    const o = await user(), s = (await o.c.call(E.createStore, { body: { slug: `p-${uniq()}`, name: "ينتظر", country: "DZ", currency: "DZD", marketplaceVisible: true } })).store;
    const x = await shop(); await (await user()).c.call(E.report, { body: { storeId: x.s.id, reason: "other", details: "تفاصيل كافية للبلاغ" } });
    expect(await types(boss)).toEqual(expect.arrayContaining(["admin_store", "admin_case"])); expect(await types(o)).not.toContain("admin_store");
    expect(pushText({ storeId: s.id, type: "stock_low", data: { title: { ar: "قميص", en: "Shirt" }, left: 2 } }, "en")).toBe("Only 2 left of Shirt");
    for (const type of ["pay_ask", "order_ask", "rate_ask", "order_waiting", "order_to_ship", "stock_out", "fav_price", "fav_stock", "cart_left", "plan_trial", "plan_soon", "plan_ended", "plan_active", "plan_rejected", "admin_store", "admin_case", "admin_plan", "case_report", "case_appeal", "member_joined", "role_changed"]) expect(pushText({ storeId: s.id, type }, "ar"), type).toBeTruthy();
  });
});

describe("باقات البائعين", () => {
  let old: Shop;
  it("قبل التشغيل كل شيء مفتوح، ولا تُشغَّل بلا سعر ولا طريقة تحويل", async () => {
    old = await shop();
    expect(await guest.call(E.plans, {})).toEqual({ enabled: false, items: [] });
    expect(await old.o.c.call(E.storePlan, { params: old.params })).toMatchObject({ enabled: false, current: null, plans: [] });
    await old.o.c.call(E.createCoupon, { params: old.params, body: { code: "OPEN10", percent: 10 } });
    await fails(settings({ subscriptions: true, payInfo: "CCP 123" }), 409, "plans_not_ready");
    const { basic, pro, trial } = await plans();
    await fails(boss.c.call(E.adminUpdatePlan, { params: { id: trial.id }, body: { price: 1000 } }), 400, "trial_is_free");
    await boss.c.call(E.adminUpdatePlan, { params: { id: basic.id }, body: { price: 150000 } }); await boss.c.call(E.adminUpdatePlan, { params: { id: pro.id }, body: { price: 300000 } });
    await fails(settings({ subscriptions: true }), 409, "plans_not_ready");
    await settings({ subscriptions: true, payInfo: "CCP 0012345 clé 67" });
    await fails(settings({ payInfo: "" }), 409, "plans_not_ready");
  });
  it("المتاجر القائمة تأخذ شهراً كاملاً، والتجربة بحدودها", async () => {
    const d = await old.o.c.call(E.storePlan, { params: old.params });
    expect(d.current).toMatchObject({ locked: false, plan: { trial: true, maxProducts: 10 } }); expect(d.plans.map((p) => p.price?.amount)).toEqual([150000, 300000]);
    expect(Date.parse(d.current!.until) - Date.now()).toBeGreaterThan(29.9 * DAY); expect(await types(old.o)).toContain("plan_trial");
    await fails(old.o.c.call(E.createCoupon, { params: old.params, body: { code: "NEW10", percent: 10 } }), 409, "plan_feature");
    await fails(guest.call(E.checkCoupon, { body: { storeId: old.s.id, code: "OPEN10" } }), 404, "coupon_not_found");
    await fails(old.o.c.call(E.storeStats, { params: old.params, query: {} }), 409, "plan_feature");
    await fails(old.o.c.call(E.saveConnection, { params: { ...old.params, provider: "yalidine" }, body: { key: "12345678", id: "1", wilaya: 16 } }), 409, "plan_feature");
    const mate = await makeUser(); await fails(old.o.c.call(E.inviteMember, { params: old.params, body: { username: mate.username, role: "orders" } }), 409, "plan_members");
    for (let i = 1; i < 10; i++) await old.o.c.call(E.createProduct, { params: old.params, body: { title: { ar: "قميص" }, variants: [{ price: 1000 }] } });
    await fails(old.o.c.call(E.createProduct, { params: old.params, body: { title: { ar: "زائد" }, variants: [{ price: 1000 }] } }), 409, "plan_products");
    // الأرشفة تفرغ مكاناً، والإعادة من الأرشيف لا تتجاوز الحد
    await old.o.c.call(E.updateProduct, { params: { ...old.params, productId: old.p.id }, body: { status: "archived" } });
    await old.o.c.call(E.createProduct, { params: old.params, body: { title: { ar: "بديل" }, variants: [{ price: 1000 }] } });
    await fails(old.o.c.call(E.updateProduct, { params: { ...old.params, productId: old.p.id }, body: { status: "active" } }), 409, "plan_products");
  });
  it("التجربة لأول متجر فقط", async () => {
    const o = await user(), a = await newStore(o); expect(a.planLocked).toBe(false);
    await o.c.call(E.setStoreStatus, { params: { storeId: a.id }, body: { status: "closed" } });
    const b = await newStore(o); expect(b.planLocked).toBe(true); // إغلاق المتجر وفتح غيره لا يجدد المجاني
    await fails(o.c.call(E.setStoreStatus, { params: { storeId: b.id }, body: { status: "active" } }), 409, "plan_required");
  });
  it("تنبيه قبل النهاية، ثم يختفي المتجر عن الزبائن وتبقى طلباته للبائع، والتجديد يعيده", async () => {
    const x = await shop(), a = await user(), o = await buy(x, a), b = await user(); await b.c.call(E.addToCart, { body: { variantId: x.v } });
    await setUntil(x.s.id, Date.now() + 2 * DAY); await sweepPlans(); await sweepPlans();
    expect(await count(x.o, "plan_soon")).toBe(1); expect(await visible(x)).toBe(true);
    await setUntil(x.s.id, Date.now() - 1000); await sweepPlans(); await sweepPlans();
    expect(await count(x.o, "plan_ended")).toBe(1); expect(await visible(x)).toBe(false);
    await fails(guest.call(E.storeBySlug, { params: { slug: x.s.slug } }), 404);
    expect((await b.c.call(E.cart, { query: { country: "DZ" } })).cart.stores[0].items[0].state).toBe("gone");
    expect((await a.c.call(E.order, { params: { id: o.id } })).order.number).toBe(o.number);
    await move(x, o.id, "confirmed"); // الزبون لا يعلق
    const { basic } = await plans(), ask = { planId: basic.id, months: 3 as const, total: 450000, reference: "CCP-778899" };
    await fails(x.o.c.call(E.requestPlan, { params: x.params, body: { ...ask, total: 1 } }), 409, "plan_price_changed");
    const d = await x.o.c.call(E.requestPlan, { params: x.params, body: ask });
    expect(d.requests[0]).toMatchObject({ status: "pending", amount: { amount: 450000, currency: "DZD" } }); expect(d.current!.locked).toBe(true); // الإبلاغ وحده لا يفتح شيئاً
    await fails(x.o.c.call(E.requestPlan, { params: x.params, body: ask }), 409, "plan_request_waiting");
    expect(await types(boss)).toContain("admin_plan"); expect((await boss.c.call(E.adminOverview, {})).planRequests).toBe(1);
    const id = (await boss.c.call(E.adminPlanRequests, { query: { status: "pending" } })).items[0].id;
    const r = await Promise.allSettled([1, 2].map(() => boss.c.call(E.adminDecidePlan, { params: { id }, body: { status: "approved" } })));
    expect(r.filter((y) => y.status === "fulfilled")).toHaveLength(1); // نقرتان: مدة واحدة
    const now = (await x.o.c.call(E.storePlan, { params: x.params })).current!;
    expect(now).toMatchObject({ locked: false, plan: { id: basic.id } }); expect(Math.round((Date.parse(now.until) - Date.now()) / DAY)).toBe(90);
    expect(await visible(x)).toBe(true); expect(await types(x.o)).toContain("plan_active");
    await x.o.c.call(E.createCoupon, { params: x.params, body: { code: "PAID10", percent: 10 } });
  });
  it("من أبلغ عن دفعه لا يُغلق متجره وهو ينتظر، والرفض بسبب يصل البائع", async () => {
    const x = await shop(), { basic } = await plans();
    await x.o.c.call(E.requestPlan, { params: x.params, body: { planId: basic.id, months: 1, total: 150000, reference: "777" } });
    await setUntil(x.s.id, Date.now() + 200); await new Promise((f) => setTimeout(f, 300));
    await sweepPlans(); expect(await visible(x)).toBe(true);
    const id = (await boss.c.call(E.adminPlanRequests, { query: { status: "pending" } })).items[0].id;
    await fails(boss.c.call(E.adminDecidePlan, { params: { id }, body: { status: "rejected" } }), 400);
    await boss.c.call(E.adminDecidePlan, { params: { id }, body: { status: "rejected", reply: "لم يصل أي مبلغ بهذا الرقم" } });
    await sweepPlans(); expect(await visible(x)).toBe(false); expect(await types(x.o)).toContain("plan_rejected");
  });
  it("الترقية تحوّل الأيام الباقية بقيمتها، والهدية تمدد", async () => {
    const x = await shop(), { basic, pro } = await plans(), grant = (planId: string) => boss.c.call(E.adminGrantPlan, { params: x.params, body: { planId, months: 1, reason: "هدية الافتتاح" } }), left = (s: { planUntil: string | null }) => Math.round((Date.parse(s.planUntil!) - Date.now()) / DAY);
    expect(left((await grant(basic.id)).store)).toBe(60); // 30 تجربة + 30
    expect(left((await grant(pro.id)).store)).toBe(60); // 60 يوماً بنصف السعر = 30، ثم 30
    const o = await buy(x, await user(), 2); await buy(x, await user());
    await x.o.c.call(E.moveOrder, { params: { ...x.params, orderId: o.id }, body: { status: "cancelled", note: "نفد" } });
    const st = await x.o.c.call(E.storeStats, { params: x.params, query: { days: 7 } });
    expect(st).toMatchObject({ now: { orders: 1, sales: 250000, units: 1, cancelled: 1 }, before: { orders: 0, sales: 0 } }); expect(st.daily).toHaveLength(7); expect(st.daily.at(-1)).toMatchObject({ orders: 1, sales: 250000 }); expect(st.top[0]).toMatchObject({ productId: x.p.id, units: 1 });
  });
  it("القاعدة نفسها تمنع البائع من فتح متجره أو قبول طلبه، ولا يرى طلبات غيره", async () => {
    const x = await shop(), y = await user(), sy = await newStore(y);
    await dbError(withStore(x.o.id, x.s.id, "store.update", ({ tx }) => tx.update(T.stores).set({ planUntil: new Date(Date.now() + 900 * DAY) }).where(eq(T.stores.id, x.s.id))), /plan is platform-only/);
    expect(await withStore(x.o.id, x.s.id, "store.update", ({ tx }) => tx.update(T.plans).set({ priceMinor: 1 }).returning())).toEqual([]);
    expect(await withStore(y.id, sy.id, "store.read", ({ tx }) => tx.select().from(T.planRequests))).toEqual([]);
    expect(await withUser(x.o.id, ({ tx }) => tx.select().from(T.nudges))).toEqual([]);
    const [r] = await withPlatform(boss.id, ({ tx }) => tx.select().from(T.planRequests).where(eq(T.planRequests.status, "approved")));
    await dbError(withPlatform(boss.id, ({ tx }) => tx.update(T.planRequests).set({ amountMinor: 1 }).where(eq(T.planRequests.id, r.id))), /immutable/);
    await fails(x.o.c.call(E.adminDecidePlan, { params: { id: r.id }, body: { status: "approved" } }), 403);
  });
  it("إيقاف الاشتراكات يعيد كل متجر مغلق، والهجرة لا تمحو سجل المال", async () => {
    const x = await shop(); await setUntil(x.s.id, Date.now() - 1000); await sweepPlans(); expect(await visible(x)).toBe(false);
    await settings({ subscriptions: false }); expect(await visible(x)).toBe(true);
    await x.o.c.call(E.createCoupon, { params: x.params, body: { code: "BACK10", percent: 10 } });
    expect(await migrateDown(true)).toBe("0008_social_link");
    await expect(migrateDown(true)).rejects.toThrow(/plan requests exist/);
    await db.execute(sql`SELECT 1`);
  });
});
