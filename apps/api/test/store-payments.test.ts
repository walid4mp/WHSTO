import crypto from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
const PORT = vi.hoisted(() => { const p = 21000 + (process.pid % 20000); process.env.STORE_ENABLED = "true"; const b = `http://127.0.0.1:${p}`; Object.assign(process.env, { CHARGILY_BASE: b, YALIDINE_BASE: b, ZREXPRESS_BASE: b }); return p; });
import { createStoreClient, endpoints as E, type StoreClient } from "@whsto/store-api";
import { pool } from "../src/db/index.js";
import { migrateUp } from "../src/store/migrate.js";
import { enterStore, withStoreSystem, withUser, withoutContext } from "../src/store/context.js";
import { sweepPayments } from "../src/store/payments.js";
import * as T from "../src/store/schema.js";
import { getApp, makeUser, uniq } from "./helpers.js";
import { fakeProviders, LIVE, TEST } from "./fake-providers.js";

type User = Awaited<ReturnType<typeof makeUser>> & { c: StoreClient };
let base = "";
const fake = fakeProviders(PORT), st = fake.st, H = 3_600_000;
const user = async (): Promise<User> => { const u = await makeUser(); return { ...u, c: createStoreClient({ baseUrl: base, getToken: () => u.token }) }; };
const fails = (p: Promise<unknown>, status: number, code?: string) => expect(p).rejects.toMatchObject({ status, ...(code ? { code } : {}) });
const dbError = async (p: Promise<unknown>, re: RegExp) => { const e = await p.then(() => null, (x) => x); expect(String(e?.cause?.message ?? e?.message)).toMatch(re); };

async function shop(key: string | null = LIVE, over: { kind?: "home" | "desk"; price?: number } = {}) {
  const o = await user(), s = (await o.c.call(E.createStore, { body: { slug: `p-${uniq()}`, name: "متجر الدفع", country: "DZ", currency: "DZD" } })).store, params = { storeId: s.id };
  const p = (await o.c.call(E.createProduct, { params, body: { title: { ar: "قميص" }, variants: [{ price: over.price ?? 250000, initialStock: 5, weightG: 1200 }] } })).product;
  await o.c.call(E.setStoreStatus, { params, body: { status: "active" } }); await o.c.call(E.updateProduct, { params: { ...params, productId: p.id }, body: { status: "active" } });
  const r = (await o.c.call(E.createRate, { params, body: { name: "توصيل", countries: ["DZ"], price: 50000, kind: over.kind ?? "home" } })).rate;
  if (key) await o.c.call(E.saveConnection, { params: { ...params, provider: "chargily" }, body: { key } });
  return { o, s, params, v: p.variants[0].id, p, r };
}
type Shop = Awaited<ReturnType<typeof shop>>;
const buyer = async (u?: User) => { const b = u ?? await user(); const a = (await b.c.call(E.createAddress, { body: { recipient: "سارة بن علي", phone: "+213555000111", country: "DZ", commune: 3101, line1: "شارع 1" } })).address; return { ...b, a }; };
type Buyer = Awaited<ReturnType<typeof buyer>>;
const buy = async (b: Buyer, x: Shop, payment: "cod" | "online" = "online") => { await b.c.call(E.addToCart, { body: { variantId: x.v } }); return (await b.c.call(E.checkout, { body: { checkoutId: crypto.randomUUID(), addressId: b.a.id, stores: [{ storeId: x.s.id, rateId: x.r.id, total: x.p.variants[0].price.amount + 50000, payment }] } })).orders[0].id; };
const pay = async (b: Buyer, id: string) => (await b.c.call(E.payOrder, { params: { id }, body: {} })).url;
const mine = async (b: Buyer, id: string) => (await b.c.call(E.order, { params: { id } })).order;
const check = async (b: Buyer, id: string) => (await b.c.call(E.checkPayment, { params: { id } })).order;
const checkoutFor = (id: string) => [...st.checkouts.values()].filter((c) => c.metadata.order_id === id).at(-1)!;
const stock = async (x: Shop) => (await x.o.c.call(E.merchantProduct, { params: { ...x.params, productId: x.p.id } })).product.variants[0].stock;
const step = (x: Shop, orderId: string, status: "confirmed" | "cancelled" | "shipped" | "delivered" | "returned", more = {}) => x.o.c.call(E.moveOrder, { params: { ...x.params, orderId }, body: { status, ...more } });
const hook = (x: Shop, body: unknown, key = LIVE, sig?: string) => { const raw = JSON.stringify(body); return fetch(`${base}/v1/store/webhooks/chargily/${x.s.id}`, { method: "POST", headers: { "content-type": "application/json", signature: sig ?? crypto.createHmac("sha256", key).update(raw).digest("hex") }, body: raw }); };
const types = async (u: User) => (await u.c.call(E.notifications, {})).items.map((n) => n.type === "order_update" ? `order_update_${n.data.status}` : n.type);

beforeAll(async () => {
  await fake.start();
  await pool.query("DROP SCHEMA IF EXISTS store CASCADE; DROP TABLE IF EXISTS public.__store_migrations"); await migrateUp();
  const app = await getApp(); await app.listen({ port: 0, host: "127.0.0.1" }); base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
beforeEach(() => { st.down = null; st.refuse = ""; });
afterAll(async () => { await (await getApp()).close(); await fake.stop(); });

describe("حساب الدفع", () => {
  it("لا يُحفظ مفتاح مرفوض، ولا يعود المفتاح في أي رد، ويُخزَّن مشفّراً، وللمالك وحده", async () => {
    const x = await shop(null), params = { ...x.params, provider: "chargily" as const };
    await fails(x.o.c.call(E.saveConnection, { params, body: { key: "pk_wrongformat" } }), 400, "key_format");
    await fails(x.o.c.call(E.saveConnection, { params, body: { key: "live_sk_unknown00" } }), 502, "provider_key_rejected");
    st.down = /balance/; await fails(x.o.c.call(E.saveConnection, { params, body: { key: LIVE } }), 502, "provider_unreachable"); st.down = null;
    await fails(x.o.c.call(E.saveConnection, { params, body: {} }), 404, "connection_not_found");
    const r = await x.o.c.call(E.saveConnection, { params, body: { key: LIVE } }), list = await x.o.c.call(E.connections, { params: x.params });
    expect(r.connection).toMatchObject({ provider: "chargily", hint: "1234", live: true, active: true });
    expect(JSON.stringify([r, list, (await x.o.c.call(E.activity, { params: x.params })).items])).not.toContain(LIVE);
    const [row] = await withStoreSystem(x.s.id, ({ tx }) => tx.select().from(T.connections)); expect(row.secret).not.toContain("live_sk");
    const m = await user(); await x.o.c.call(E.inviteMember, { params: x.params, body: { username: m.username, role: "manager" } }); await m.c.call(E.acceptInvite, { params: x.params });
    await fails(m.c.call(E.saveConnection, { params, body: { key: TEST } }), 403, "missing_store_permission"); await fails(m.c.call(E.deleteConnection, { params }), 403, "missing_store_permission");
    await fails((await user()).c.call(E.connections, { params: x.params }), 404, "store_not_found");
    expect(await withoutContext((tx) => tx.select().from(T.connections))).toEqual([]);
  });
  it("يظهر للزبون حين يفعّله البائع. والتجريبي لفريق المتجر وحده", async () => {
    const x = await shop(null), b = await buyer(), online = async (u: User) => { await u.c.call(E.addToCart, { body: { variantId: x.v } }); const r = (await u.c.call(E.cart, {})).cart.stores[0].online; await u.c.call(E.setCartItem, { params: { variantId: x.v }, body: { qty: 0 } }); return r; }, params = { ...x.params, provider: "chargily" as const };
    expect(await online(b)).toBeNull(); await fails(buy(b, x), 409, "online_payment_off");
    await x.o.c.call(E.saveConnection, { params, body: { key: TEST } });
    expect([await online(b), await online(x.o)]).toEqual([null, "test"]); await fails(buy(b, x), 409);
    await x.o.c.call(E.saveConnection, { params, body: { key: LIVE } }); expect(await online(b)).toBe("live");
    await x.o.c.call(E.saveConnection, { params, body: { active: false } }); expect(await online(b)).toBeNull();
  });
});

describe("الدفع", () => {
  it("دفع ناجح: صفحة لدى المزود بالمبلغ الصحيح، ثم يصير مدفوعاً ويُبلَّغ البائع", async () => {
    const x = await shop(), b = await buyer(), id = await buy(b, x);
    expect(await mine(b, id)).toMatchObject({ status: "placed", paymentMethod: "online", paymentStatus: "unpaid" });
    expect(await types(x.o)).not.toContain("order_new");
    expect((await x.o.c.call(E.merchantOrders, { params: x.params })).waiting).toBe(0);
    await fails(step(x, id, "confirmed"), 409, "order_status_changed"); // لا يُجهَّز قبل الدفع
    const url = await pay(b, id), c = checkoutFor(id);
    expect(c).toMatchObject({ checkout_url: url, amount: 3000, currency: "dzd", livemode: true }); // بالدينار لا بالسنتيم
    expect(c.webhook_endpoint).toMatch(new RegExp(`/v1/store/webhooks/chargily/${x.s.id}$`)); expect(c.success_url).toContain(`/orders/${id}?paid=1`);
    expect(await pay(b, id)).toBe(url); // الصفحة نفسها لا ثانية
    expect((await check(b, id)).paymentStatus).toBe("unpaid"); // العودة بلا دفع لا تغيّر شيئاً
    c.status = "paid";
    expect(await check(b, id)).toMatchObject({ paymentStatus: "paid", testPayment: false, events: [{ type: "placed" }, { type: "paid", by: "system" }] });
    expect(await pay(b, id)).toBeNull();
    expect(await types(x.o)).toContain("order_paid"); expect(await types(b)).toContain("order_update_paid_online");
    expect((await x.o.c.call(E.merchantOrders, { params: x.params })).waiting).toBe(1);
    await step(x, id, "confirmed"); await step(x, id, "shipped"); await step(x, id, "delivered");
    await fails(x.o.c.call(E.recordPayment, { params: { ...x.params, orderId: id }, body: { status: "paid" } }), 409);
  });
  it("الإشعار: توقيع خاطئ مرفوض، وإشعار صحيح التوقيع لا يُصدَّق إن لم يؤكده المزود، والتكرار آمن", async () => {
    const x = await shop(), y = await shop(), b = await buyer(), id = await buy(b, x); await pay(b, id);
    const c = checkoutFor(id), body = { id: "ev", entity: "event", type: "checkout.paid", data: { ...c, status: "paid" } };
    expect((await hook(x, body, "live_sk_attacker")).status).toBe(403); expect((await hook(x, body, LIVE, "")).status).toBe(403);
    expect((await hook(x, body)).status).toBe(200); expect((await mine(b, id)).paymentStatus).toBe("unpaid"); // المزود يقول: لم يُدفع
    c.status = "paid";
    st.down = /GET .*checkouts/; expect((await hook(x, body)).status).toBe(502); expect((await mine(b, id)).paymentStatus).toBe("unpaid"); st.down = null;
    expect((await hook(y, body)).status).toBe(200); expect((await mine(b, id)).paymentStatus).toBe("unpaid"); // متجر آخر لا يؤكد دفعة غيره
    expect(await Promise.all([1, 2, 3].map(async () => (await hook(x, body)).status))).toEqual([200, 200, 200]);
    expect((await mine(b, id)).events.map((e) => e.type)).toEqual(["placed", "paid"]);
    expect((await fetch(`${base}/v1/store/webhooks/chargily/nope`, { method: "POST" })).status).toBe(404);
  });
  it("مبلغ أو وضع أو طلب مختلف لدى المزود لا يُعدّ دفعاً", async () => {
    const x = await shop(), b = await buyer();
    for (const bad of [{ amount: 30 }, { currency: "usd" }, { livemode: false }, { metadata: { order_id: crypto.randomUUID() } }]) {
      const id = await buy(b, x); await pay(b, id); Object.assign(checkoutFor(id), { status: "paid", ...bad });
      const c = [...st.checkouts.values()].at(-1)!; expect((await hook(x, { data: { id: c.id } })).status).toBe(502);
      expect((await mine(b, id)).paymentStatus).toBe("unpaid");
    }
  });
  it("القاعدة نفسها ترفض مدفوعاً بلا دفعة مؤكدة، ودفعة بمبلغ آخر، وتغيير دفعة", async () => {
    const x = await shop(), b = await buyer(), id = await buy(b, x); await pay(b, id);
    const inStore = (fn: (tx: Parameters<Parameters<typeof withoutContext>[0]>[0]) => Promise<unknown>) => withStoreSystem(x.s.id, ({ tx }) => fn(tx));
    await dbError(inStore((tx) => tx.update(T.orders).set({ paymentStatus: "paid" }).where(eq(T.orders.id, id))), /illegal payment change/);
    await dbError(inStore((tx) => tx.update(T.orders).set({ status: "confirmed" }).where(eq(T.orders.id, id))), /not paid/);
    await dbError(inStore((tx) => tx.insert(T.payments).values({ storeId: x.s.id, orderId: id, amountMinor: 100, currency: "DZD", live: true })), /does not match/);
    await dbError(inStore((tx) => tx.insert(T.payments).values({ storeId: x.s.id, orderId: id, amountMinor: 300000, currency: "DZD", live: true })), /payments_pending_uq/);
    await dbError(inStore((tx) => tx.update(T.payments).set({ amountMinor: 1 })), /immutable/);
    const other = await buyer(); expect(await withUser(other.id, ({ tx }) => tx.select().from(T.payments))).toEqual([]);
    await dbError(withUser(other.id, async ({ tx }) => { await tx.insert(T.payments).values({ storeId: x.s.id, orderId: id, amountMinor: 300000, currency: "DZD", live: true }); }), /does not match|row-level/);
    await fails(pay(other, id), 404, "order_not_found"); await fails(check(other, id), 404);
    await withUser(b.id, async ({ tx }) => { await enterStore(tx, x.s.id); });
  });
  it("نقرتان معاً تفتحان صفحة واحدة، والمزود المتوقف يعطي خطأ واضحاً ثم تنجح إعادة المحاولة", async () => {
    const x = await shop(), b = await buyer(), id = await buy(b, x);
    const r = await Promise.allSettled([pay(b, id), pay(b, id), pay(b, id)]);
    expect(r.some((p) => p.status === "fulfilled")).toBe(true); expect([...st.checkouts.values()].filter((c) => c.metadata.order_id === id)).toHaveLength(1);
    const id2 = await buy(b, x); st.down = /POST .*checkouts/; await fails(pay(b, id2), 502, "provider_unreachable");
    st.down = null; expect(await pay(b, id2)).toMatch(/^http/);
    checkoutFor(id2).status = "failed"; const old = checkoutFor(id2).id; await pay(b, id2); expect(checkoutFor(id2).id).not.toBe(old); // فشل: صفحة جديدة
  });
  it("لا يُبدَّل المفتاح أو يُحذف وهناك دفعة مفتوحة", async () => {
    const x = await shop(), b = await buyer(), id = await buy(b, x), params = { ...x.params, provider: "chargily" as const }; await pay(b, id);
    await fails(x.o.c.call(E.saveConnection, { params, body: { key: TEST } }), 409, "payments_pending"); await fails(x.o.c.call(E.deleteConnection, { params }), 409, "payments_pending");
    checkoutFor(id).status = "paid"; await check(b, id); await x.o.c.call(E.deleteConnection, { params });
    expect((await x.o.c.call(E.connections, { params: x.params })).items).toEqual([]);
  });
  it("الدفع التجريبي موسوم بوضوح", async () => {
    const x = await shop(TEST), b = await buyer(x.o), id = await buy(b, x); await pay(b, id); checkoutFor(id).status = "paid";
    expect(await check(b, id)).toMatchObject({ paymentStatus: "paid", testPayment: true });
  });
});

describe("الإلغاء والمهلة", () => {
  it("إلغاء طلب غير مدفوع يغلق صفحته. وإلغاء المدفوع يطلب من البائع رد المبلغ", async () => {
    const x = await shop(), b = await buyer(), id = await buy(b, x); await pay(b, id);
    await b.c.call(E.cancelOrder, { params: { id } }); await vi.waitFor(() => expect(checkoutFor(id).status).toBe("expired")); await fails(pay(b, id), 409, "order_status_changed");
    const paid = await buy(b, x); await pay(b, paid); checkoutFor(paid).status = "paid"; await check(b, paid);
    await b.c.call(E.cancelOrder, { params: { id: paid } }); expect(await stock(x)).toBe(5);
    await x.o.c.call(E.recordPayment, { params: { ...x.params, orderId: paid }, body: { status: "refunded" } }); expect((await mine(b, paid)).paymentStatus).toBe("refunded");
  });
  it("المتروك يُلغى بعد 3 ساعات ويعود مخزونه، وما دُفع بلا إشعار يُلتقط", async () => {
    const x = await shop(), b = await buyer(), left = await buy(b, x), never = await buy(b, x), paid = await buy(b, x);
    await pay(b, left); await pay(b, paid); checkoutFor(paid).status = "paid"; expect(await stock(x)).toBe(2);
    await sweepPayments(undefined, Date.now() + 10 * 60_000);
    expect([(await mine(b, paid)).paymentStatus, (await mine(b, left)).status, (await mine(b, never)).status]).toEqual(["paid", "placed", "placed"]);
    await sweepPayments(undefined, Date.now() + 4 * H);
    expect(checkoutFor(left).status).toBe("expired");
    expect([await mine(b, left), await mine(b, never)]).toMatchObject([{ status: "cancelled", events: [{}, { type: "cancelled", by: "system" }] }, { status: "cancelled" }]);
    expect(await stock(x)).toBe(4); expect(await types(b)).toContain("order_update_unpaid");
  });
  it("مزود لا يجيب لا يُلغى طلبه قبل يومين، ودفع بعد الإلغاء يُسجَّل ويُنبَّه البائع", async () => {
    const x = await shop(), b = await buyer(), id = await buy(b, x); await pay(b, id); st.down = /checkouts/;
    await sweepPayments(undefined, Date.now() + 4 * H); expect((await mine(b, id)).status).toBe("placed");
    await sweepPayments(undefined, Date.now() + 50 * H); expect((await mine(b, id)).status).toBe("cancelled");
    st.down = null; const c = checkoutFor(id); c.status = "paid"; expect((await hook(x, { data: { id: c.id } })).status).toBe(200);
    expect(await mine(b, id)).toMatchObject({ status: "cancelled", paymentStatus: "paid" }); expect(await types(x.o)).toContain("refund_due");
  });
});

describe("شركات التوصيل", () => {
  const link = (x: Shop, provider: "yalidine" | "zrexpress" = "yalidine", more = {}) => x.o.c.call(E.saveConnection, { params: { ...x.params, provider }, body: { ...(provider === "yalidine" ? { key: "yal-token-1", id: "42" } : { key: "zr-token-1", id: "zr-key" }), wilaya: 16, ...more } });
  const parcel = (x: Shop, orderId: string, more = {}) => x.o.c.call(E.sendParcel, { params: { ...x.params, orderId }, body: { provider: "yalidine", ...more } });
  it("Yalidine: يُنشأ الطرد بالبلدية والمبلغ الصحيحين ويصل رقم التتبع للزبون", async () => {
    const x = await shop(), b = await buyer(), id = await buy(b, x, "cod");
    await fails(link(x, "yalidine", { wilaya: null }), 400, "wilaya_required"); await fails(link(x, "yalidine", { key: "yal-token-2" }), 502, "provider_key_rejected");
    await fails(parcel(x, id), 409); await step(x, id, "confirmed"); await fails(parcel(x, id), 404, "connection_not_found"); await link(x);
    const n = st.parcels.length, r = (await parcel(x, id)).order;
    expect(st.parcels.slice(n)).toMatchObject([{ order_id: r.number, from_wilaya_name: "Alger", to_commune_name: "ORAN", to_wilaya_name: "Oran", contact_phone: "0555000111", firstname: "سارة", familyname: "بن علي", price: 3000, freeshipping: true, is_stopdesk: false, weight: 2, product_list: "قميص x1" }]);
    expect(r).toMatchObject({ status: "shipped", tracking: { carrier: "Yalidine" }, parcel: { status: "created", label: "https://example.com/label.pdf" } });
    const o = await mine(b, id); expect(o.tracking!.number).toMatch(/^yal-/); expect(o.parcel).toBeNull();
    expect((await x.o.c.call(E.refreshParcel, { params: { ...x.params, orderId: id } })).order.parcel!.state).toBe("En préparation");
    await fails(parcel(x, id), 409);
  });
  it("المدفوع لا يُقبض مرتين، والرفض لا يغيّر الطلب، والمكتب إلزامي", async () => {
    const x = await shop(LIVE, { kind: "desk" }), b = await buyer(), id = await buy(b, x); await pay(b, id); checkoutFor(id).status = "paid"; await check(b, id); await step(x, id, "confirmed"); await link(x);
    await fails(parcel(x, id), 400, "office_required"); const [office] = (await x.o.c.call(E.parcelOffices, { params: { ...x.params, orderId: id } })).items; expect(office).toEqual({ id: "310101", name: "Agence Oran - Oran" });
    st.refuse = "Adresse invalide"; await expect(parcel(x, id, { office: office.id })).rejects.toMatchObject({ code: "provider_refused", details: { message: "Adresse invalide" } });
    expect((await mine(b, id)).status).toBe("confirmed"); st.refuse = "";
    await parcel(x, id, { office: office.id }); expect(st.parcels.at(-1)).toMatchObject({ price: 0, is_stopdesk: true, stopdesk_id: 310101 });
  });
  it("انقطاع أثناء الإرسال: حالة «لا نعرف»، ولا طرد ثانٍ إلا بتأكيد البائع", async () => {
    const x = await shop(), b = await buyer(), id = await buy(b, x, "cod"); await step(x, id, "confirmed"); await link(x);
    st.down = /POST \/v1\/parcels/; await fails(parcel(x, id), 409, "parcel_unknown"); st.down = null;
    expect((await x.o.c.call(E.merchantOrder, { params: { ...x.params, orderId: id } })).order).toMatchObject({ status: "confirmed", parcel: { status: "unknown" } });
    const n = st.parcels.length; await fails(parcel(x, id), 409, "parcel_unknown"); await fails(b.c.call(E.cancelOrder, { params: { id } }), 409); expect(st.parcels).toHaveLength(n);
    expect((await parcel(x, id, { again: true })).order.status).toBe("shipped"); expect(st.parcels).toHaveLength(n + 1);
    const id2 = await buy(b, x, "cod"); await step(x, id2, "confirmed"); st.down = /communes/; await fails(parcel(x, id2), 502, "provider_unreachable"); // انقطع قبل الإرسال: لا شك
    st.down = null; const r = await Promise.allSettled([parcel(x, id2), parcel(x, id2)]); expect(r.filter((p) => p.status === "fulfilled")).toHaveLength(1); expect(st.parcels).toHaveLength(n + 2);
  });
  it("ZR Express", async () => {
    const x = await shop(), b = await buyer(), id = await buy(b, x, "cod"); await step(x, id, "confirmed"); await link(x, "zrexpress");
    expect((await parcel(x, id, { provider: "zrexpress" })).order).toMatchObject({ status: "shipped", tracking: { carrier: "ZR Express", url: null } });
    expect(st.colis.at(-1)).toMatchObject({ TypeLivraison: "0", IDWilaya: "31", Commune: "Oran", Total: "3000", MobileA: "0555000111" });
    expect((await x.o.c.call(E.refreshParcel, { params: { ...x.params, orderId: id } })).order.parcel!.state).toBe("En livraison");
  });
});
