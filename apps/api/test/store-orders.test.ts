import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, eq } from "drizzle-orm";
vi.hoisted(() => { process.env.STORE_ENABLED = "true"; });
import { createStoreClient, endpoints as E, ORDER_NEXT, ORDER_STATUSES, type OrderStatus, type StoreClient } from "@whsto/store-api";
import { db, pool, schema, type Tx } from "../src/db/index.js";
import { migrateUp } from "../src/store/migrate.js";
import { withoutContext, enterStore, withPlatform, withUser } from "../src/store/context.js";
import * as T from "../src/store/schema.js";
import { api, getApp, lastCode, makeUser, uniq } from "./helpers.js";

type User = Awaited<ReturnType<typeof makeUser>> & { c: StoreClient };
let base = "";
const client = (token: string | null) => createStoreClient({ baseUrl: base, getToken: () => token });
const user = async (): Promise<User> => { const u = await makeUser(); return { ...u, c: client(u.token) }; };
const admin = async (role: "moderator" | "support") => { const u = await user(); await db.update(schema.users).set({ adminRole: role }).where(eq(schema.users.id, u.id)); return u; };
const fails = (p: Promise<unknown>, status: number, code?: string) => expect(p).rejects.toMatchObject({ status, ...(code ? { code } : {}) });
const dbError = async (p: Promise<unknown>, re: RegExp) => { const e = await p.then(() => null, (x) => x); expect(String(e?.cause?.message ?? e?.message)).toMatch(re); };
const rate = { name: "توصيل للمنزل", countries: ["DZ"], price: 50000 };

/** متجر منشور فيه منتج وطريقة توصيل */
async function shop(over: { stock?: number; price?: number; currency?: string; name?: string } = {}) {
  const o = await user();
  const s = (await o.c.call(E.createStore, { body: { slug: `o-${uniq()}`, name: over.name ?? "متجر الأمل", country: "DZ", currency: over.currency ?? "DZD" } })).store, params = { storeId: s.id };
  const p = (await o.c.call(E.createProduct, { params, body: { title: { ar: "قميص قطني" }, variants: [{ price: over.price ?? 250000, initialStock: over.stock ?? 5, options: { المقاس: "M" } }] } })).product;
  await o.c.call(E.setStoreStatus, { params, body: { status: "active" } });
  await o.c.call(E.updateProduct, { params: { ...params, productId: p.id }, body: { status: "active" } });
  const r = (await o.c.call(E.createRate, { params, body: rate })).rate;
  return { o, s, p, v: p.variants[0].id, r, params };
}
type Shop = Awaited<ReturnType<typeof shop>>;
const buyer = async () => { const u = await user(); const a = (await u.c.call(E.createAddress, { body: { recipient: "سارة", phone: "+213555000111", country: "DZ", commune: 3101, line1: "شارع 1" } })).address; return { ...u, a }; };
type Buyer = Awaited<ReturnType<typeof buyer>>;
const add = (b: Buyer, x: Shop, qty = 1) => b.c.call(E.addToCart, { body: { variantId: x.v, qty } });
const cart = async (b: Buyer, country?: string) => (await b.c.call(E.cart, { query: { country } })).cart;
const pay = (b: Buyer, list: Array<{ x: Shop; total: number; note?: string }>, checkoutId = crypto.randomUUID()) =>
  b.c.call(E.checkout, { body: { checkoutId, addressId: b.a.id, stores: list.map(({ x, total, note }) => ({ storeId: x.s.id, rateId: x.r.id, total, note })) } });
const buy = async (b: Buyer, x: Shop, qty = 1) => { await add(b, x, qty); return (await pay(b, [{ x, total: 250000 * qty + 50000 }])).orders[0]; };
const stock = async (x: Shop) => (await x.o.c.call(E.merchantProduct, { params: { ...x.params, productId: x.p.id } })).product.variants[0].stock;
const step = (u: User, x: Shop, orderId: string, status: Exclude<OrderStatus, "placed">, more = {}) => u.c.call(E.moveOrder, { params: { ...x.params, orderId }, body: { status, ...more } });

beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS store CASCADE; DROP TABLE IF EXISTS public.__store_migrations");
  await migrateUp();
  const app = await getApp();
  await app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
afterAll(async () => { await (await getApp()).close(); });

describe("السلة والتوصيل", () => {
  it("تُجمع حسب المتجر، وتُحسب طرق التوصيل للدولة", async () => {
    const a = await shop(), b = await shop({ currency: "EUR", price: 1000 }), u = await buyer();
    await a.o.c.call(E.createRate, { params: a.params, body: { name: "دولي", countries: [], price: 90000, freeOver: 500000, minDays: 7, maxDays: 14 } });
    await add(u, a); await add(u, b, 2);
    expect(await add(u, a)).toEqual({ count: 2 }); // نفس الصنف يزيد الكمية
    const dz = await cart(u, "DZ"), fr = await cart(u, "FR");
    expect(dz.stores.map((s) => [s.store.id, s.subtotal.amount, s.subtotal.currency])).toEqual([[a.s.id, 500000, "DZD"], [b.s.id, 2000, "EUR"]]);
    expect(dz.stores[0].rates!.map((r) => [r.name, r.price.amount])).toEqual([["توصيل للمنزل", 50000]]); // الخاصة بالدولة تفوز
    expect(fr.stores[0].rates!.map((r) => [r.name, r.price.amount])).toEqual([["دولي", 0]]); // مجاني فوق الحد
    expect(fr.stores[1].rates).toEqual([]);
    expect((await cart(u)).stores[0].rates).toBeNull();
    expect(await u.c.call(E.setCartItem, { params: { variantId: b.v }, body: { qty: 0 } })).toEqual({ count: 1 });
    expect((await cart(await buyer())).stores).toEqual([]);
  });
  it("ما اختفى أو نقص يظهر بحالته، ولا يضاف غير المنشور أو النافد", async () => {
    const x = await shop(), u = await buyer();
    await add(u, x, 4);
    await x.o.c.call(E.adjustStock, { params: { ...x.params, variantId: x.v }, body: { delta: -3, reason: "damage" } });
    expect((await cart(u)).stores[0].items[0]).toMatchObject({ state: "short", available: 2 });
    await fails(pay(u, [{ x, total: 1050000 }]), 409, "cart_changed");
    await x.o.c.call(E.adjustStock, { params: { ...x.params, variantId: x.v }, body: { delta: -2, reason: "damage" } });
    expect((await cart(u)).stores[0].items[0]).toMatchObject({ state: "gone", available: null });
    await fails(add(u, x), 409, "out_of_stock");
    await x.o.c.call(E.adjustStock, { params: { ...x.params, variantId: x.v }, body: { delta: 9, reason: "restock" } });
    await x.o.c.call(E.updateProduct, { params: { ...x.params, productId: x.p.id }, body: { status: "draft" } });
    await fails(add(u, x), 404, "product_not_found");
    await fails(add(x.o as Buyer, x), 404, "product_not_found"); // ولا لصاحب المتجر
    expect((await cart(u)).stores[0]).toMatchObject({ items: [{ state: "gone" }], subtotal: { amount: 0 } });
    expect((await client(null).call(E.storeProducts, { params: { slug: x.s.slug } })).items).toEqual([]);
  });
  it("طرق التوصيل: المدير يديرها، وغيره يقرأ، والمتجر بلا طريقة لا يستقبل طلبات", async () => {
    const x = await shop(), m = await user(), params = { ...x.params, rateId: x.r.id };
    const accepts = async () => (await client(null).call(E.product, { params: { id: x.p.id } })).product.store.acceptsOrders;
    expect(await accepts()).toBe(true);
    await x.o.c.call(E.inviteMember, { params: x.params, body: { username: m.username, role: "orders" } }); await m.c.call(E.acceptInvite, { params: x.params });
    expect((await m.c.call(E.shippingRates, { params: x.params })).items).toHaveLength(1);
    await fails(m.c.call(E.deleteRate, { params }), 403, "missing_store_permission");
    for (const bad of [{ countries: ["XX"] }, { price: -1 }, { minDays: 5, maxDays: 2 }, { minDays: 5 }, { freeOver: 0 }]) await fails(x.o.c.call(E.createRate, { params: x.params, body: { ...rate, ...bad } }), 400);
    await x.o.c.call(E.updateRate, { params, body: { ...rate, active: false } });
    expect(await accepts()).toBe(false);
    await x.o.c.call(E.deleteRate, { params });
    await fails(x.o.c.call(E.deleteRate, { params }), 404, "rate_not_found");
  });
});

describe("الشراء", () => {
  it("طلب من متجرين: لقطة ثابتة، وخصم المخزون، ولا يعرف بائع بالآخر", async () => {
    const a = await shop({ name: "متجر أول" }), b = await shop({ currency: "EUR", price: 1000, name: "متجر ثان" }), u = await buyer();
    await add(u, a, 2); await add(u, b);
    const r = await pay(u, [{ x: a, total: 550000, note: "اتصل قبل الوصول" }, { x: b, total: 51000 }]);
    expect(r.orders).toHaveLength(2);
    for (const o of r.orders) expect(o.number).toMatch(/^WS-[2-9A-HJ-NP-Z]{8}$/);
    expect([await stock(a), await stock(b), (await cart(u)).count]).toEqual([3, 4, 0]);
    const id = r.orders.find((o) => o.storeName === "متجر أول")!.id, mine = (await u.c.call(E.order, { params: { id } })).order;
    expect(mine).toMatchObject({ status: "placed", paymentStatus: "unpaid", total: { amount: 550000, currency: "DZD" }, shippingPrice: { amount: 50000 }, note: "اتصل قبل الوصول", slug: a.s.slug, address: { recipient: "سارة" }, items: [{ qty: 2, price: { amount: 250000 }, title: { ar: "قميص قطني" } }] });
    // تعديل المنتج والعنوان لاحقاً لا يغيّر الطلب
    await a.o.c.call(E.updateVariant, { params: { ...a.params, variantId: a.v }, body: { price: 999 } });
    await a.o.c.call(E.updateProduct, { params: { ...a.params, productId: a.p.id }, body: { title: { ar: "آخر" } } });
    await u.c.call(E.deleteAddress, { params: { id: u.a.id } });
    expect((await u.c.call(E.order, { params: { id } })).order).toEqual(mine);
    const seen = await a.o.c.call(E.merchantOrders, { params: a.params });
    expect([seen.items.length, seen.waiting, seen.items[0].recipient]).toEqual([1, 1, "سارة"]);
    expect(JSON.stringify(seen) + JSON.stringify(await a.o.c.call(E.merchantOrder, { params: { ...a.params, orderId: id } }))).not.toMatch(/متجر ثان|checkout/);
    expect((await a.o.c.call(E.merchantOrders, { params: a.params, query: { q: "وهران سارة" } })).items).toHaveLength(1);
    expect((await a.o.c.call(E.merchantOrders, { params: a.params, query: { status: "shipped" } })).items).toEqual([]);
    expect((await a.o.c.call(E.notifications, {})).items.find((n) => n.type === "order_new")).toMatchObject({ type: "order_new", data: { orderId: id } });
    await fails(a.o.c.call(E.merchantOrder, { params: { ...a.params, orderId: r.orders.find((o) => o.id !== id)!.id } }), 404, "order_not_found");
  });
  it("إن تغيّر سعر أو صنف في متجر واحد لا يُنشأ شيء ولا يُخصم شيء", async () => {
    const a = await shop(), b = await shop(), u = await buyer();
    await add(u, a); await add(u, b);
    await b.o.c.call(E.updateVariant, { params: { ...b.params, variantId: b.v }, body: { price: 260000 } });
    await fails(pay(u, [{ x: a, total: 300000 }, { x: b, total: 300000 }]), 409, "cart_changed");
    expect([await stock(a), await stock(b), (await cart(u)).count, (await u.c.call(E.orders, {})).items.length]).toEqual([5, 5, 2, 0]);
    await b.o.c.call(E.setStoreStatus, { params: b.params, body: { status: "paused" } });
    await fails(pay(u, [{ x: b, total: 310000 }]), 409, "cart_changed");
    await fails(pay({ ...u, a: { ...u.a, id: (await buyer()).a.id } }, [{ x: a, total: 300000 }]), 404, "address_not_found"); // عنوان غيره
    await fails(pay(u, [{ x: a, total: 300000 }, { x: a, total: 300000 }]), 400, "duplicate_store");
    await fails(u.c.call(E.checkout, { body: { checkoutId: crypto.randomUUID(), addressId: u.a.id, stores: [{ storeId: a.s.id, rateId: b.r.id, total: 300000 }] } }), 409, "cart_changed"); // طريقة توصيل متجر آخر
    expect((await pay(u, [{ x: a, total: 300000 }])).orders).toHaveLength(1);
  });
  it("إعادة الإرسال المتزامنة تنشئ طلباً واحداً", async () => {
    const x = await shop(), u = await buyer(), id = crypto.randomUUID();
    await add(u, x);
    const r = await Promise.all(Array.from({ length: 5 }, () => pay(u, [{ x, total: 300000 }], id)));
    expect(new Set(r.map((y) => y.orders[0].id)).size).toBe(1);
    expect(await stock(x)).toBe(4);
  });
  it("لا بيع فوق المخزون: 8 زبائن على 3 قطع، ومتجران بترتيب معكوس بلا تعطل", async () => {
    const x = await shop({ stock: 3 }), y = await shop({ stock: 50 }), us = await Promise.all(Array.from({ length: 8 }, buyer));
    for (const u of us) { await add(u, x); await add(u, y); }
    const list = [{ x, total: 300000 }, { x: y, total: 300000 }];
    const r = await Promise.allSettled(us.map((u, i) => pay(u, i % 2 ? list : [...list].reverse())));
    expect(r.filter((z) => z.status === "fulfilled")).toHaveLength(3);
    for (const z of r) if (z.status === "rejected") expect(z.reason.code).toBe("cart_changed");
    expect([await stock(x), await stock(y)]).toEqual([0, 47]);
  });
});

describe("مسار الطلب", () => {
  it("من التأكيد إلى التحصيل، مع إشعار الزبون وسجله", async () => {
    const x = await shop(), u = await buyer(), { id } = await buy(u, x), pp = { ...x.params, orderId: id };
    await step(x.o, x, id, "confirmed");
    await fails(x.o.c.call(E.recordPayment, { params: pp, body: { status: "paid" } }), 409, "order_status_changed"); // لا «مدفوع» قبل التسليم
    await step(x.o, x, id, "shipped", { tracking: { carrier: "ناقل", number: "TR1", url: "https://example.com/t/1" } });
    await fails(step(x.o, x, id, "shipped", { tracking: { carrier: "x", number: "1", url: "javascript:alert(1)" } }), 400);
    await fails(u.c.call(E.cancelOrder, { params: { id } }), 409, "order_status_changed");
    expect((await u.c.call(E.order, { params: { id } })).order.tracking).toEqual({ carrier: "ناقل", number: "TR1", url: "https://example.com/t/1" });
    expect((await u.c.call(E.receiveOrder, { params: { id } })).order).toMatchObject({ status: "delivered", paymentStatus: "unpaid" });
    const paid = (await x.o.c.call(E.recordPayment, { params: pp, body: { status: "paid" } })).order;
    expect(paid.events.map((e) => [e.type, e.by])).toEqual([["placed", "customer"], ["confirmed", "seller"], ["shipped", "seller"], ["delivered", "customer"], ["paid", "seller"]]);
    expect((await u.c.call(E.notifications, {})).items.map((n) => (n.data as { status: string }).status)).toEqual(["paid", "shipped", "confirmed"]);
    expect((await step(x.o, x, id, "returned")).order.status).toBe("returned");
    expect(await stock(x)).toBe(5);
    expect((await x.o.c.call(E.recordPayment, { params: pp, body: { status: "refunded" } })).order.paymentStatus).toBe("refunded");
    await fails(x.o.c.call(E.recordPayment, { params: pp, body: { status: "refunded" } }), 409);
  });
  it("الإلغاء يعيد المخزون مرة واحدة، والبائع يذكر السبب", async () => {
    const x = await shop(), u = await buyer(), a = await buy(u, x, 2), b = await buy(u, x, 3);
    expect(await stock(x)).toBe(0);
    await Promise.allSettled([1, 2, 3].map(() => u.c.call(E.cancelOrder, { params: { id: a.id } })));
    expect(await stock(x)).toBe(2);
    await fails(step(x.o, x, b.id, "cancelled"), 400, "reason_required");
    await step(x.o, x, b.id, "cancelled", { note: "نفدت القطعة" });
    await fails(step(x.o, x, b.id, "confirmed"), 409, "order_status_changed");
    expect(await stock(x)).toBe(5);
    expect((await u.c.call(E.notifications, {})).items[0]).toMatchObject({ type: "order_update", data: { status: "cancelled", reason: "نفدت القطعة" } });
    expect((await x.o.c.call(E.stockMovements, { params: { ...x.params, variantId: x.v } })).items.map((m) => [m.reason, m.delta])).toEqual(expect.arrayContaining([["order", -2], ["cancel", 2], ["order", -3], ["cancel", 3]]));
  });
  it("كل انتقال غير مسموح ترفضه القاعدة نفسها، وشروط الطلب لا تُعدَّل", async () => {
    const x = await shop({ stock: 50 }), u = await buyer(), path: Record<OrderStatus, OrderStatus[]> = { placed: [], confirmed: ["confirmed"], shipped: ["confirmed", "shipped"], delivered: ["confirmed", "delivered"], cancelled: ["cancelled"], returned: ["confirmed", "delivered", "returned"] };
    const inS = <R>(f: (tx: Tx) => Promise<R>) => withUser(x.o.id, async ({ tx }) => { await enterStore(tx, x.s.id); return f(tx); });
    for (const from of ORDER_STATUSES) {
      const { id } = await buy(u, x), it = eq(T.orders.id, id);
      for (const status of path[from]) await inS((tx) => tx.update(T.orders).set({ status }).where(it));
      for (const to of ORDER_STATUSES) if (to !== from && !ORDER_NEXT[from].includes(to)) await dbError(inS((tx) => tx.update(T.orders).set({ status: to }).where(it)), /illegal order/);
      if (from !== "delivered") await dbError(inS((tx) => tx.update(T.orders).set({ paymentStatus: "paid" }).where(it)), /illegal payment/);
      await dbError(inS((tx) => tx.update(T.orders).set({ subtotalMinor: 1, totalMinor: 50001 }).where(it)), /immutable/);
      await dbError(inS((tx) => tx.update(T.orders).set({ address: { recipient: "x" } as never }).where(it)), /immutable/);
      await dbError(inS((tx) => tx.insert(T.orderItems).values({ storeId: x.s.id, orderId: id, productId: x.p.id, variantId: x.v, title: {}, priceMinor: 1, qty: 1, stockTaken: false })), /fixed/);
      await dbError(withUser(u.id, ({ tx }) => tx.update(T.orders).set({ paymentStatus: "paid", status: "delivered" }).where(it)), /store context/); // الزبون خارج سياق المتجر
      expect(await inS((tx) => tx.delete(T.orders).returning())).toEqual([]);
    }
    await dbError(withUser(u.id, async ({ tx }) => { await enterStore(tx, x.s.id); await tx.insert(T.orders).values({ number: "WS-X", checkoutId: crypto.randomUUID(), userId: u.id, storeId: x.s.id, storeName: "x", currency: "DZD", subtotalMinor: 0, shippingMinor: 0, totalMinor: 0, paymentStatus: "paid", shipping: { name: "x", minDays: null, maxDays: null }, address: {} }); }), /start unpaid/);
  });
  it("العزل: لا زبون ولا بائع آخر يرى الطلب أو يغيّره", async () => {
    const x = await shop(), y = await shop(), u = await buyer(), z = await buyer(), { id } = await buy(u, x);
    for (const e of [E.order, E.cancelOrder, E.receiveOrder]) await fails(z.c.call(e, { params: { id } }), 404, "order_not_found");
    await fails(step(y.o, y, id, "confirmed"), 404, "order_not_found");
    for (const t of ["orders", "order_items", "order_events", "cart_items", "cases", "shipping_rates"]) if (t !== "shipping_rates") expect([t, (await withoutContext((tx) => tx.execute(sql.raw(`SELECT count(*)::int n FROM store.${t}`)))).rows[0].n]).toEqual([t, 0]);
    const inY = <R>(f: (tx: Tx) => Promise<R>) => withUser(y.o.id, async ({ tx }) => { await enterStore(tx, y.s.id); return f(tx); });
    for (const t of [T.orders, T.orderItems, T.orderEvents, T.rates]) expect((await inY((tx) => tx.select().from(t))).filter((r) => r.storeId !== y.s.id)).toEqual([]);
    expect(await inY((tx) => tx.update(T.orders).set({ status: "cancelled" }).where(eq(T.orders.id, id)).returning())).toEqual([]);
    expect(await withUser(z.id, ({ tx }) => tx.select().from(T.orderItems))).toEqual([]);
    expect(await withPlatform(z.id, ({ tx }) => tx.select().from(T.cartItems))).toEqual([]);
  });
  it("المحلل لا يرى عناوين الزبائن، والموقوف ينجز طلباته القائمة، والإغلاق ينتظرها", async () => {
    const x = await shop(), u = await buyer(), m = await user(), mod = await admin("moderator"), { id } = await buy(u, x);
    await x.o.c.call(E.inviteMember, { params: x.params, body: { username: m.username, role: "analyst" } }); await m.c.call(E.acceptInvite, { params: x.params });
    await fails(m.c.call(E.merchantOrders, { params: x.params }), 403, "missing_store_permission"); // عناوين الزبائن لمن يعالج الطلبات فقط
    await fails(step(m, x, id, "confirmed"), 403, "missing_store_permission");
    await fails(x.o.c.call(E.setStoreStatus, { params: x.params, body: { status: "closed" } }), 409, "store_has_open_orders");
    await mod.c.call(E.adminModerateStore, { params: x.params, body: { moderation: "suspended", reason: "مخالفة" } });
    await add(u, x).then(() => expect.unreachable(), (e) => expect(e.status).toBe(404));
    await step(x.o, x, id, "confirmed"); await step(x.o, x, id, "delivered");
    expect((await u.c.call(E.order, { params: { id } })).order).toMatchObject({ status: "delivered", slug: null });
  });
  it("حذف حساب الزبون: ينتظر طلباته القائمة، ثم يمحو اسمه وعنوانه ويبقى السجل", async () => {
    const x = await shop(), u = await buyer(), { id, number } = await buy(u, x);
    await api("POST", "/auth/account/delete/request", { token: u.token });
    const body = { code: lastCode(u.email), password: "Passw0rd!x" };
    expect(await api("POST", "/auth/account/delete", { token: u.token, body })).toMatchObject({ status: 409, body: { error: { code: "finish_orders_first" } } });
    await u.c.call(E.cancelOrder, { params: { id } });
    expect((await api("POST", "/auth/account/delete", { token: u.token, body })).status).toBe(200);
    const o = (await x.o.c.call(E.merchantOrder, { params: { ...x.params, orderId: id } })).order;
    expect(o).toMatchObject({ number, address: null, total: { amount: 300000 } });
    expect((await x.o.c.call(E.merchantOrders, { params: x.params, query: { q: "سارة" } })).items).toEqual([]);
    expect((await x.o.c.call(E.merchantOrders, { params: x.params, query: { q: number } })).items).toHaveLength(1);
  });
});

describe("البلاغات والاعتراضات", () => {
  it("بلاغ يصل للإدارة لا للبائع، ورد يصل لصاحبه", async () => {
    const x = await shop(), u = await buyer(), mod = await admin("moderator"), sup = await admin("support"), body = { storeId: x.s.id, productId: x.p.id, reason: "counterfeit" as const, details: "منتج مقلد بوضوح" };
    await u.c.call(E.report, { body });
    await fails(u.c.call(E.report, { body }), 409, "already_reported");
    await fails(x.o.c.call(E.report, { body }), 403, "own_store");
    await fails((await buyer()).c.call(E.report, { body: { storeId: x.s.id, orderId: (await buy(u, x)).id, reason: "order_problem", details: "طلب ليس لي أصلاً" } }), 404, "order_not_found");
    expect((await sup.c.call(E.adminOverview, {})).openCases).toBeGreaterThan(0);
    await fails(sup.c.call(E.adminCases, {}), 403);
    const k = (await mod.c.call(E.adminCases, { query: { status: "open", kind: "report" } })).items.find((i) => i.store.id === x.s.id)!;
    expect(k).toMatchObject({ reason: "counterfeit", product: { id: x.p.id }, user: { id: u.id } });
    await mod.c.call(E.adminResolveCase, { params: { id: k.id }, body: { status: "accepted", reply: "أزلنا المنتج" } });
    await fails(mod.c.call(E.adminResolveCase, { params: { id: k.id }, body: { status: "rejected", reply: "رد آخر" } }), 409, "case_closed");
    expect((await u.c.call(E.notifications, {})).items[0]).toMatchObject({ type: "case_report", data: { status: "accepted", reason: "أزلنا المنتج" } });
    expect(JSON.stringify([await x.o.c.call(E.notifications, {}), await x.o.c.call(E.activity, { params: x.params })])).not.toContain("مقلد");
    await u.c.call(E.report, { body }); // بعد الإغلاق يمكن بلاغ جديد
  });
  it("اعتراض البائع على الإيقاف وإزالة المنتج، ولا يقرر فيه مشرف يملك المتجر", async () => {
    const x = await shop(), mod = await admin("moderator"), details = "صححنا المخالفة المذكورة";
    await fails(x.o.c.call(E.appeal, { params: x.params, body: { details } }), 409, "nothing_to_appeal");
    await mod.c.call(E.adminModerateStore, { params: x.params, body: { moderation: "suspended", reason: "مخالفة" } });
    await mod.c.call(E.adminModerateProduct, { params: { id: x.p.id }, body: { moderation: "removed", reason: "مخالفة" } });
    await x.o.c.call(E.appeal, { params: x.params, body: { details } });
    await x.o.c.call(E.appeal, { params: x.params, body: { details, productId: x.p.id } });
    await fails(x.o.c.call(E.appeal, { params: x.params, body: { details } }), 409, "already_reported");
    const ks = (await mod.c.call(E.adminCases, { query: { kind: "appeal" } })).items.filter((i) => i.store.id === x.s.id);
    expect(ks).toHaveLength(2);
    await db.update(schema.users).set({ adminRole: "moderator" }).where(eq(schema.users.id, x.o.id));
    await fails(x.o.c.call(E.adminResolveCase, { params: { id: ks[0].id }, body: { status: "accepted", reply: "نعم" } }), 400);
    await fails(x.o.c.call(E.adminResolveCase, { params: { id: ks[0].id }, body: { status: "accepted", reply: "نعم لي" } }), 403, "own_store");
  });
  it("الإدارة ترى الطلبات بلا اسم الزبون وعنوانه، وتبحث بالرقم فقط", async () => {
    const x = await shop(), u = await buyer(), sup = await admin("support"), o = await buy(u, x);
    const r = await sup.c.call(E.adminOrders, { query: { q: o.number.toLowerCase() } });
    expect(r.items.map((i) => i.id)).toEqual([o.id]);
    expect(JSON.stringify(r)).not.toMatch(/سارة|\+213|وهران/);
    expect((await sup.c.call(E.adminOrders, { query: { q: "سارة" } })).items).toEqual([]);
  });
});
