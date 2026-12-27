import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
vi.hoisted(() => { process.env.STORE_ENABLED = "true"; });
import { createStoreClient, endpoints as E, type CallArgs, type OrderStatus, type StoreClient } from "@whsto/store-api";
import { db, pool, schema } from "../src/db/index.js";
import { migrateDown, migrateUp } from "../src/store/migrate.js";
import { asGuest, enterStore, withGuest, withoutContext, withPlatform, withPublic, withUser } from "../src/store/context.js";
import { buildMessage, pushText, sendToPhone } from "../src/store/push.js";
import * as T from "../src/store/schema.js";
import { api, getApp, makeUser, uniq } from "./helpers.js";

/** التصنيفات، والترتيب والتصفية، والتقييمات، والشراء بلا حساب، وإشعارات الهاتف */
type User = Awaited<ReturnType<typeof makeUser>> & { c: StoreClient };
let base = "", guest: StoreClient;
const client = (token: string | null) => createStoreClient({ baseUrl: base, getToken: () => token });
const user = async (displayName?: string): Promise<User> => { const u = await makeUser(); if (displayName) await db.update(schema.users).set({ displayName }).where(eq(schema.users.id, u.id)); return { ...u, c: client(u.token) }; };
const admin = async () => { const u = await user(); await db.update(schema.users).set({ adminRole: "super_admin" }).where(eq(schema.users.id, u.id)); return u; };
const fails = (p: Promise<unknown>, status: number, code?: string) => expect(p).rejects.toMatchObject({ status, ...(code ? { code } : {}) });
const dbError = async (p: Promise<unknown>, re: RegExp) => { const e = await p.then(() => null, (x) => x); expect(String(e?.cause?.message ?? e?.message)).toMatch(re); };
const key = () => crypto.randomUUID();
let phones = 0; const phone = () => `+2135550${String(10000 + ++phones)}`;

async function shop(over: { currency?: string; name?: string; stock?: number; price?: number } = {}) {
  const o = await user(), s = (await o.c.call(E.createStore, { body: { slug: `m-${uniq()}`, name: over.name ?? "متجر السوق", country: "DZ", currency: over.currency ?? "DZD" } })).store, params = { storeId: s.id };
  await o.c.call(E.setStoreStatus, { params, body: { status: "active" } });
  await db.transaction(async (tx) => { await tx.execute(sql`SELECT set_config('store.platform', 'on', true)`); await tx.update(T.stores).set({ marketplaceVisible: true, marketplaceStatus: "approved" }).where(eq(T.stores.id, s.id)); });
  const r = (await o.c.call(E.createRate, { params, body: { name: "توصيل للمنزل", countries: ["DZ"], price: 50000 } })).rate;
  const x = { o, s, params, r }, p = await product(x, { price: over.price ?? 250000, initialStock: over.stock ?? 5 });
  return { ...x, p, v: p.variants[0].id };
}
type Shop = Awaited<ReturnType<typeof shop>>;
async function product(x: Pick<Shop, "o" | "params">, v: { price: number; initialStock?: number; compareAt?: number }, more: Record<string, unknown> = {}) {
  const p = (await x.o.c.call(E.createProduct, { params: x.params, body: { title: { ar: "قميص" }, variants: [{ initialStock: 5, ...v }], ...more } })).product;
  await x.o.c.call(E.updateProduct, { params: { ...x.params, productId: p.id }, body: { status: "active" } });
  return p;
}
type Body = CallArgs<typeof E.guestCheckout>["body"];
const order = (x: Shop, over: Partial<Body> = {}, qty = 1): Body => ({ key: key(), contact: { recipient: "أمين", phone: phone(), country: "DZ", commune: 3101 }, items: [{ variantId: x.v, qty }], stores: [{ storeId: x.s.id, rateId: x.r.id, total: 250000 * qty + 50000 }], ...over });
const step = (x: Shop, orderId: string, ...list: Array<Exclude<OrderStatus, "placed">>) => list.reduce<Promise<unknown>>((a, status) => a.then(() => x.o.c.call(E.moveOrder, { params: { ...x.params, orderId }, body: { status } })), Promise.resolve());
/** زبون بحساب وصله طلبه */
async function delivered(x: Shop, name?: string, qty = 1) {
  const u = await user(name), a = (await u.c.call(E.createAddress, { body: { recipient: "سارة", phone: phone(), country: "DZ", commune: 3101, line1: "شارع 1" } })).address;
  await u.c.call(E.addToCart, { body: { variantId: x.v, qty } });
  const o = (await u.c.call(E.checkout, { body: { checkoutId: key(), addressId: a.id, stores: [{ storeId: x.s.id, rateId: x.r.id, total: 250000 * qty + 50000 }] } })).orders[0];
  await step(x, o.id, "confirmed", "delivered");
  return { ...u, orderId: o.id };
}
const pub = async (id: string) => (await guest.call(E.product, { params: { id } })).product;

beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS store CASCADE; DROP TABLE IF EXISTS public.__store_migrations");
  await migrateUp();
  const app = await getApp(); await app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`; guest = client(null);
});
afterAll(async () => { await (await getApp()).close(); });

describe("التصنيفات", () => {
  it("مجموعة البداية بثلاث لغات، والعدد والصورة من المعروض في السوق وحده، والفرع يُحسب في أصله", async () => {
    const all = (await guest.call(E.categories, {})).items, beauty = all.find((c) => c.slug === "beauty")!;
    expect(all.length).toBe(16);
    for (const c of all) expect([c.slug, !!c.name.ar && !!c.name.en && !!c.name.fr, c.count, c.image]).toEqual([c.slug, true, 0, null]);
    const root = await admin(), child = (await root.c.call(E.adminCreateCategory, { body: { slug: `b-${uniq()}`, name: { ar: "عطور" }, parentId: beauty.id } })).category;
    const x = await shop(), a = await product(x, { price: 1000 }, { categoryId: child.id }), b = await product(x, { price: 1000 }, { categoryId: beauty.id });
    const now = (await guest.call(E.categories, {})).items;
    expect([now.find((c) => c.id === beauty.id)!.count, now.find((c) => c.id === child.id)!.count]).toEqual([2, 1]);
    const ids = async (categoryId: string) => (await guest.call(E.marketplaceProducts, { query: { categoryId } })).items.map((p) => p.id).sort();
    expect(await ids(beauty.id)).toEqual([a.id, b.id].sort());
    expect(await ids(child.id)).toEqual([a.id]);
    await x.o.c.call(E.updateProduct, { params: { ...x.params, productId: b.id }, body: { status: "archived" } });
    expect((await guest.call(E.categories, {})).items.find((c) => c.id === beauty.id)!.count).toBe(1);
  });
});

describe("الترتيب والتصفية", () => {
  it("السعر والتخفيض والتوفر والتقييم والمبيعات، بلا تكرار أو نقص بين الصفحات", async () => {
    const x = await shop({ price: 300000 }), slug = x.s.slug;
    const cheap = await product(x, { price: 100000 }), sale = await product(x, { price: 200000, compareAt: 260000 }), out = await product(x, { price: 50000, initialStock: 0 }), same = await product(x, { price: 200000 });
    const list = async (query: Record<string, unknown>) => { const got: string[] = []; let cursor: string | undefined; do { const r = await guest.call(E.storeProducts, { params: { slug }, query: { limit: 2, cursor, ...query } as never }); got.push(...r.items.map((p) => p.id)); cursor = r.nextCursor ?? undefined; } while (cursor); return got; };
    const twins = [sale.id, same.id].sort();
    expect(await list({ sort: "cheap" })).toEqual([out.id, cheap.id, ...twins, x.p.id]);
    expect(await list({ sort: "dear" })).toEqual([x.p.id, ...twins, cheap.id, out.id]);
    expect(await list({})).toEqual([same.id, out.id, sale.id, cheap.id, x.p.id]);
    expect(await list({ sort: "cheap", minPrice: 100000, maxPrice: 200000 })).toEqual([cheap.id, ...twins]);
    expect(await list({ sale: "1" })).toEqual([sale.id]);
    expect(await list({ stock: "1", sort: "cheap" })).toEqual([cheap.id, ...twins, x.p.id]);
    const b = await delivered({ ...x, p: cheap, v: cheap.variants[0].id }, undefined, 1).catch((e) => e);
    expect(b.code).toBe("cart_changed"); // السعر المتفق عليه 1000 لا 2500: لا يمر طلب بمبلغ لم يعد صحيحاً
    expect((await list({ sort: "sold" })).length).toBe(5); expect((await list({ sort: "rating" })).length).toBe(5); expect(await list({ stars: 4 })).toEqual([]);
  });
  it("السوق: ترتيب السعر يحتاج عملة، فلا يُقارن دينار بيورو", async () => {
    const e = await shop({ currency: "EUR", price: 10 }), d = await shop({ price: 20 });
    for (const q of ["sort=cheap", "minPrice=5", "maxPrice=900", "sort=dear"]) expect((await api("GET", `/store/marketplace/products?${q}`)).status).toBe(400);
    const ids = (await guest.call(E.marketplaceProducts, { query: { sort: "cheap", currency: "DZD", limit: 50 } })).items.map((p) => p.id);
    expect(ids[0]).toBe(d.p.id); expect(ids).not.toContain(e.p.id);
    expect((await api("GET", "/store/marketplace/products?sort=rating&cursor=junk")).status).toBeLessThan(500);
  });
});

describe("التقييمات", () => {
  it("بعد الوصول فقط، ومرة لكل منتج، والتعديل يغيّر المتوسط، والاسم مختصر", async () => {
    const x = await shop({ stock: 20 }), a = await delivered(x, "سارة بن علي", 2), b = await delivered(x);
    expect((await pub(x.p.id)).sold).toBe(3);
    const say = (u: User & { orderId: string }, rating: number, productId: string | null = x.p.id, body?: string) => u.c.call(E.saveReview, { body: { orderId: u.orderId, productId, rating, body } });
    await say(a, 5, x.p.id, "قماش جيد"); await say(b, 2);
    expect((await pub(x.p.id)).rating).toEqual({ average: 3.5, count: 2 });
    await Promise.all([say(b, 4), say(b, 4)]);
    expect((await pub(x.p.id)).rating).toEqual({ average: 4.5, count: 2 });
    const r = await guest.call(E.productReviews, { params: { id: x.p.id } }), mine = r.items.find((i) => i.rating === 5)!;
    expect(r.summary).toEqual({ average: 4.5, count: 2, stars: [0, 0, 0, 1, 1] });
    expect(mine).toMatchObject({ author: "سارة ب.", body: "قماش جيد", reply: null }); expect(JSON.stringify(r)).not.toContain("علي"); expect(JSON.stringify(r)).not.toContain(a.id);
    await say(a, 4, null);
    expect((await guest.call(E.storeBySlug, { params: { slug: x.s.slug } })).store.rating).toEqual({ average: 4, count: 1 });
    expect((await guest.call(E.storeReviews, { params: { slug: x.s.slug } })).items.length).toBe(1);
    expect((await a.c.call(E.order, { params: { id: a.orderId } })).order.reviews.map((v) => [v.productId, v.rating]).sort()).toEqual([[null, 4], [x.p.id, 5]].sort());
    expect((await guest.call(E.storeProducts, { params: { slug: x.s.slug }, query: { stars: 4 } })).items.length).toBe(1);
    await a.c.call(E.deleteReview, { params: { id: mine.id } });
    expect((await pub(x.p.id)).rating).toEqual({ average: 4, count: 1 });
    await fails(b.c.call(E.deleteReview, { params: { id: mine.id } }), 404);
  });
  it("آراء زبائن مختلفين في اللحظة نفسها عن متجر واحد تُحفظ كلها ولا تتعارض", async () => {
    const x = await shop({ stock: 20 }), us = await Promise.all([1, 2, 3, 4].map(() => delivered(x)));
    await Promise.all(us.flatMap((u) => [x.p.id, null].map((productId) => u.c.call(E.saveReview, { body: { orderId: u.orderId, productId, rating: 4 } }))));
    expect((await pub(x.p.id)).rating).toEqual({ average: 4, count: 4 });
    expect((await guest.call(E.storeBySlug, { params: { slug: x.s.slug } })).store.rating).toEqual({ average: 4, count: 4 });
  });
  it("لا رأي قبل الوصول، ولا في طلب غيره، ولا في منتج لم يشتره، ولا من فريق المتجر", async () => {
    const x = await shop({ stock: 20 }), a = await delivered(x), other = await product(x, { price: 100 }), b = await user();
    await fails(a.c.call(E.saveReview, { body: { orderId: a.orderId, productId: other.id, rating: 5 } }), 404, "order_not_found");
    await fails(b.c.call(E.saveReview, { body: { orderId: a.orderId, productId: x.p.id, rating: 1 } }), 404, "order_not_found");
    const g = (await guest.call(E.guestCheckout, { body: order(x) })).orders[0];
    await fails(b.c.call(E.saveReview, { body: { orderId: g.id, productId: x.p.id, rating: 5 } }), 404);
    await fails(a.c.call(E.saveReview, { body: { orderId: a.orderId, productId: x.p.id, rating: 6 } }), 400);
    await x.o.c.call(E.inviteMember, { params: x.params, body: { username: a.username, role: "analyst" } }); await a.c.call(E.acceptInvite, { params: x.params });
    await fails(a.c.call(E.saveReview, { body: { orderId: a.orderId, productId: x.p.id, rating: 5 } }), 403, "own_store");
    // والقاعدة ترفض ولو أخطأ الخادم
    const row = { storeId: x.s.id, productId: x.p.id, orderId: a.orderId, rating: 5 };
    await dbError(withUser(b.id, ({ tx }) => tx.insert(T.reviews).values({ ...row, userId: b.id })), /row-level security/);
    await dbError(withUser(a.id, ({ tx }) => tx.insert(T.reviews).values({ ...row, productId: other.id, userId: a.id })), /row-level security/);
    await dbError(withUser(x.o.id, async ({ tx }) => { await enterStore(tx, x.s.id); await tx.insert(T.reviews).values({ ...row, userId: a.id }); }), /row-level security/);
  });
  it("البائع يرد ولا يغيّر الرأي، والإدارة تخفي فيخرج من المتوسط، وحذف الحساب يحذفه", async () => {
    const x = await shop({ stock: 20 }), a = await delivered(x), b = await delivered(x), root = await admin();
    await a.c.call(E.saveReview, { body: { orderId: a.orderId, productId: x.p.id, rating: 1, body: "سيئ" } }); await b.c.call(E.saveReview, { body: { orderId: b.orderId, productId: x.p.id, rating: 5 } });
    const mine = (await x.o.c.call(E.merchantReviews, { params: x.params, query: { stars: 1 } })).items; expect(mine.map((r) => r.body)).toEqual(["سيئ"]);
    const target = { params: { ...x.params, reviewId: mine[0].id } };
    expect((await x.o.c.call(E.replyReview, { ...target, body: { reply: "نعتذر منك" } })).review.reply).toBe("نعتذر منك");
    expect((await a.c.call(E.notifications, {})).items.map((n) => n.type)).toContain("review_reply"); expect((await x.o.c.call(E.notifications, {})).items.map((n) => n.type)).toContain("review_new");
    await dbError(withUser(x.o.id, async ({ tx }) => { await enterStore(tx, x.s.id); await tx.update(T.reviews).set({ rating: 5 }).where(eq(T.reviews.id, mine[0].id)); }), /only the buyer/);
    await dbError(withUser(a.id, ({ tx }) => tx.update(T.reviews).set({ reply: "x", repliedAt: new Date() }).where(eq(T.reviews.id, mine[0].id))), /only the seller/);
    await dbError(withPlatform(root.id, ({ tx }) => tx.update(T.reviews).set({ rating: 5 }).where(eq(T.reviews.id, mine[0].id))), /only the buyer/);
    await root.c.call(E.adminHideReview, { params: { id: mine[0].id }, body: { hidden: true, reason: "كلام مسيء" } });
    expect((await pub(x.p.id)).rating).toEqual({ average: 5, count: 1 });
    expect((await guest.call(E.productReviews, { params: { id: x.p.id } })).items.length).toBe(1);
    expect((await root.c.call(E.adminReviews, { query: { hidden: "1", storeId: x.s.id } })).items[0]).toMatchObject({ hidden: true, hiddenReason: "كلام مسيء" });
    await root.c.call(E.adminHideReview, { params: { id: mine[0].id }, body: { hidden: false, reason: "بعد المراجعة" } });
    expect((await pub(x.p.id)).rating).toEqual({ average: 3, count: 2 });
    const { eraseStoreAccount } = await import("../src/store/account.js");
    await db.transaction((tx) => eraseStoreAccount(tx, a.id));
    expect((await pub(x.p.id)).rating).toEqual({ average: 5, count: 1 });
  });
  it("الإرجاع ينقص المبيعات", async () => {
    const x = await shop({ stock: 9 }), a = await delivered(x, undefined, 3);
    expect((await pub(x.p.id)).sold).toBe(3); await step(x, a.orderId, "returned"); expect((await pub(x.p.id)).sold).toBe(0);
  });
});

describe("الشراء بلا حساب", () => {
  const left = async (x: Shop) => (await x.o.c.call(E.merchantProduct, { params: { ...x.params, productId: x.p.id } })).product.variants[0].stock;
  it("سلة ثم شراء: يصل البائع بلا مفتاح، وإعادة الإرسال لا تكرر الطلب", async () => {
    const x = await shop(), gone = key(), b = order(x);
    const c = await guest.call(E.guestCart, { body: { items: [{ variantId: x.v, qty: 9 }, { variantId: gone, qty: 1 }], country: "DZ", commune: 3101 } });
    expect(c.missing).toEqual([gone]); expect(c.cart.stores[0].items[0]).toMatchObject({ state: "short", available: 5 }); expect(c.cart.stores[0]).toMatchObject({ online: null }); expect(c.cart.stores[0].rates!.length).toBe(1);
    const [one, two] = await Promise.all([guest.call(E.guestCheckout, { body: b }), guest.call(E.guestCheckout, { body: b })]);
    expect(two).toEqual(one); expect(await guest.call(E.guestCheckout, { body: b })).toEqual(one); expect(await left(x)).toBe(4);
    const seen = await x.o.c.call(E.merchantOrder, { params: { ...x.params, orderId: one.orders[0].id } });
    expect(seen.order).toMatchObject({ guest: true, paymentMethod: "cod", status: "placed", address: { recipient: "أمين", line1: "" } }); expect(seen.order.address!.city).toBeTruthy();
    expect(JSON.stringify(seen)).not.toContain(b.key);
    expect(await withoutContext((tx) => tx.select().from(T.orders))).toEqual([]); // بلا سياق لا يظهر
    expect((await x.o.c.call(E.notifications, {})).items[0]).toMatchObject({ type: "order_new" });
  });
  it("المفتاح وحده يفتح الطلب، وبه يُلغى فيعود المخزون", async () => {
    const x = await shop(), b = order(x, {}, 2), other = order(x), [o] = (await guest.call(E.guestCheckout, { body: b })).orders; await guest.call(E.guestCheckout, { body: other });
    const list = (await guest.call(E.guestOrders, { body: { keys: [b.key, key()] } })).items;
    expect(list.map((i) => [i.id, i.key, i.guest])).toEqual([[o.id, b.key, true]]);
    await fails(guest.call(E.guestCancel, { params: { id: o.id }, body: { key: other.key } }), 404, "order_not_found");
    await fails((await user()).c.call(E.order, { params: { id: o.id } }), 404);
    expect((await guest.call(E.guestCancel, { params: { id: o.id }, body: { key: b.key } })).order.status).toBe("cancelled"); expect(await left(x)).toBe(4);
    const [o2] = (await guest.call(E.guestOrders, { body: { keys: [other.key] } })).items; await step(x, o2.id, "confirmed", "shipped");
    expect((await guest.call(E.guestReceive, { params: { id: o2.id }, body: { key: other.key } })).order.status).toBe("delivered");
  });
  it("المبلغ يُفحص، والعنوان الناقص يُرفض، وأكثر من خمسة طلبات منتظرة لرقم واحد تُرفض", async () => {
    const x = await shop({ stock: 30 }), b = order(x);
    await fails(guest.call(E.guestCheckout, { body: { ...b, stores: [{ ...b.stores[0], total: 1 }] } }), 409, "cart_changed");
    await fails(guest.call(E.guestCheckout, { body: { ...b, contact: { ...b.contact, commune: null } } }), 400);
    await fails(guest.call(E.guestCheckout, { body: { ...b, items: [{ variantId: key(), qty: 1 }] } }), 409, "cart_changed");
    await fails(guest.call(E.guestCheckout, { body: { ...b, items: [...b.items, ...b.items] } }), 400, "duplicate_item");
    expect(await left(x)).toBe(30);
    for (let i = 0; i < 5; i++) await guest.call(E.guestCheckout, { body: order(x, { contact: b.contact }) });
    await fails(guest.call(E.guestCheckout, { body: order(x, { contact: b.contact }) }), 409, "guest_limit");
    await guest.call(E.guestCheckout, { body: order(x) }); // رقم آخر لا يتأثر
  });
  it("بعد إنشاء حساب ينتقل الطلب إليه فيقيّمه، ولا ينتقل مرتين", async () => {
    const x = await shop(), b = order(x), [o] = (await guest.call(E.guestCheckout, { body: b })).orders, u = await user(), thief = await user();
    expect(await thief.c.call(E.claimOrders, { body: { keys: [key()] } })).toEqual({ claimed: 0 });
    expect(await u.c.call(E.claimOrders, { body: { keys: [b.key] } })).toEqual({ claimed: 1 });
    expect(await thief.c.call(E.claimOrders, { body: { keys: [b.key] } })).toEqual({ claimed: 0 });
    expect((await guest.call(E.guestOrders, { body: { keys: [b.key] } })).items).toEqual([]);
    expect((await u.c.call(E.order, { params: { id: o.id } })).order.guest).toBe(false);
    await step(x, o.id, "confirmed", "delivered");
    await u.c.call(E.saveReview, { body: { orderId: o.id, productId: x.p.id, rating: 5 } });
  });
  it("القاعدة: لا قراءة ولا نقل بلا المفتاح، ولا دفع إلكتروني لزبون بلا حساب", async () => {
    const x = await shop(), [o] = (await guest.call(E.guestCheckout, { body: order(x) })).orders, u = await user(), O = T.orders;
    expect(await withPublic(({ tx }) => tx.select().from(O).where(eq(O.id, o.id)))).toEqual([]);
    expect(await withGuest("0".repeat(64), ({ tx }) => tx.select().from(O).where(eq(O.id, o.id)))).toEqual([]);
    await dbError(withUser(x.o.id, async ({ tx }) => { await enterStore(tx, x.s.id); await tx.update(O).set({ userId: u.id, guestKey: null }).where(eq(O.id, o.id)); }), /customer is immutable/);
    const [row] = await withUser(x.o.id, async ({ tx }) => { await enterStore(tx, x.s.id); return tx.select().from(O).where(eq(O.id, o.id)); });
    const { totalMinor: _t, createdAt: _c, ...copy } = row as typeof row & { totalMinor: number };
    await dbError(withPublic(async ({ tx }) => { await asGuest(tx, "1".repeat(64)); await enterStore(tx, x.s.id); await tx.insert(O).values({ ...copy, id: key(), number: "X1", guestKey: "1".repeat(64), checkoutId: key(), paymentMethod: "online" }); }), /row-level security/);
    expect(await migrateDown(true)).toBe("0008_social_link");
    expect(await migrateDown(true)).toBe("0007_plans_reminders");
    expect(await migrateDown(true)).toBe("0006_coupons_favorites");
    await expect(migrateDown(true)).rejects.toThrow(/guest orders exist/); // الرجوع لا يحذف طلبات زبائن
    expect(await migrateUp()).toEqual(["0006_coupons_favorites", "0007_plans_reminders", "0008_social_link"]);
  });
});

describe("إشعارات الهاتف", () => {
  it("تصل إلى صاحب الجهاز بلغته، والجهاز الميت يُحذف، ومن يسجّل دخوله يرث الجهاز", async () => {
    const a = await user(), b = await user(), t1 = `tok-${key()}`, t2 = `tok-${key()}`, sent: Array<{ token: string; body: string }> = [];
    const sender = { sendEach: async (m: Array<ReturnType<typeof buildMessage>>) => { for (const x of m) sent.push({ token: (x as { token: string }).token, body: x.notification!.body! }); return { responses: m.map((x) => ((x as { token: string }).token === t2 ? { success: false, error: { code: "messaging/registration-token-not-registered" } } : { success: true })) }; } };
    const n = { storeId: key(), type: "order_update", data: { orderId: key(), number: "W-1", storeName: "الأمل", status: "shipped" } };
    await a.c.call(E.savePush, { body: { token: t1, locale: "fr" } }); await a.c.call(E.savePush, { body: { token: t2 } });
    expect(await sendToPhone(a.id, n, sender)).toBe(1);
    expect(sent.sort((x, y) => (x.token === t1 ? -1 : 1)).map((s) => s.body)).toEqual(["Votre commande W-1 est en route", "طلبك W-1 في الطريق إليك"]);
    expect(await sendToPhone(a.id, n, sender)).toBe(1); expect(sent.length).toBe(3); // حُذف الميت
    await b.c.call(E.savePush, { body: { token: t1 } }); expect(await sendToPhone(a.id, n, sender)).toBe(0); expect(await sendToPhone(b.id, n, sender)).toBe(1);
    await a.c.call(E.removePush, { body: { token: t1 } }); expect(await sendToPhone(b.id, n, sender)).toBe(1); // لا يحذف جهاز غيره
    await b.c.call(E.removePush, { body: { token: t1 } }); expect(await sendToPhone(b.id, n, sender)).toBe(0);
    expect(await sendToPhone(b.id, n, null)).toBe(0); expect(pushText({ storeId: "x", type: "unknown" }, "ar")).toBeNull();
  });
});
