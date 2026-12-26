import { randomInt } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { can, customerCanCancel, endpoints as E, MAX_CART_LINES, MAX_QTY, ORDER_NEXT, ratesFor, type Cart, type Order, type OrderStatus, type RateKind } from "@whsto/store-api";
import { schema, type Tx } from "../../db/index.js";
import { badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import { enterStore, leaveStore, log, notifyStoreUser, withStore, withUser, type Scope, type StoreScope } from "../context.js";
import { assertClean, assertCountry, before, cleanZones, destination, imageUrl, matches, normalize, paged, pgCode, publicRate, route } from "../lib.js";
import * as T from "../schema.js";
import { customer } from "./shopper.js";

const S = T.stores, P = T.products, V = T.variants, K = T.cartItems, R = T.rates, O = T.orders, L = T.orderItems;
type StoreRow = typeof S.$inferSelect; type Rate = typeof R.$inferSelect; type OrderRow = typeof O.$inferSelect;
const money = (amount: number, currency: string) => ({ amount, currency });
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // بلا أحرف متشابهة عند الإملاء
const newNumber = () => `WS-${Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;
const cartCount = async (tx: Tx, userId: string) => (await tx.select({ n: count() }).from(K).where(eq(K.userId, userId)))[0].n;

// ── السلة ──
const ratePrice = (r: Rate, subtotal: number) => (r.freeOverMinor !== null && subtotal >= r.freeOverMinor ? 0 : r.priceMinor);
/** أصناف السلة من متجر واحد بأسعارها وتوفرها الآن. lock: عند الشراء يُقفل المتجر والأصناف حتى نهاية المعاملة */
async function cartStore(tx: Tx, userId: string, storeId: string, lock = false) {
  await enterStore(tx, storeId);
  // قفل مشترك: لا يُوقف المتجر أو يتغير سعره أثناء الشراء، ولا تعطل عمليات الشراء بعضها
  const one = tx.select().from(S).where(eq(S.id, storeId));
  const store: StoreRow | undefined = (lock ? await one.for("share") : await one)[0];
  const cart = await tx.select().from(K).where(and(eq(K.userId, userId), eq(K.storeId, storeId))).orderBy(asc(K.createdAt), asc(K.variantId));
  const ids = cart.map((c) => c.variantId);
  if (!store || !ids.length) return null;
  const vq = tx.select().from(V).where(inArray(V.id, ids)).orderBy(asc(V.id)); // ترتيب ثابت يمنع التعطل المتبادل
  const variants = lock ? await vq.for("update") : await vq;
  const products = await tx.select().from(P).where(inArray(P.id, variants.map((v) => v.productId)));
  const media = await tx.select().from(T.productMedia).where(inArray(T.productMedia.productId, products.map((p) => p.id))).orderBy(asc(T.productMedia.position));
  const open = store.status === "active" && store.moderation !== "suspended";
  const lines = cart.map((c) => {
    const v = variants.find((x) => x.id === c.variantId)!, p = products.find((x) => x.id === v.productId)!;
    const live = open && v.active && p.status === "active" && p.moderation === "ok", left = v.trackStock ? v.stock : null;
    return { v, p, qty: c.qty, mediaId: media.find((m) => m.productId === p.id)?.mediaId ?? null, state: !live || left === 0 ? "gone" as const : left !== null && left < c.qty ? "short" as const : "ok" as const, left };
  });
  const rates = await tx.select().from(R).where(and(eq(R.storeId, storeId), eq(R.active, true))).orderBy(asc(R.priceMinor), asc(R.createdAt));
  return { store, lines, rates, subtotal: lines.reduce((n, l) => n + (l.state === "gone" ? 0 : l.v.priceMinor * l.qty), 0) };
}

// ── عرض الطلب ──
async function orderHeads(tx: Tx, rows: OrderRow[]) {
  const items = rows.length ? await tx.select().from(L).where(inArray(L.orderId, rows.map((r) => r.id))).orderBy(asc(L.position)) : [];
  return rows.map((o) => {
    const mine = items.filter((i) => i.orderId === o.id);
    return {
      id: o.id, number: o.number, status: o.status, paymentStatus: o.paymentStatus, total: money(o.totalMinor, o.currency), count: mine.reduce((n, i) => n + i.qty, 0),
      createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString(), store: { id: o.storeId, name: o.storeName },
      items: mine.map((i) => ({ id: i.id, productId: i.productId, title: i.title, options: i.options, image: imageUrl(i.mediaId), price: money(i.priceMinor, o.currency), qty: i.qty })),
    };
  });
}
export { orderHeads };
const addressOf = (o: OrderRow) => { if (!("recipient" in o.address)) return null; const a = o.address as T.OrderAddress; return { ...a, commune: a.commune ?? null }; };
async function fullOrder(tx: Tx, id: string): Promise<Order> {
  const [o] = await tx.select().from(O).where(eq(O.id, id)), EV = T.orderEvents;
  const events = await tx.select().from(EV).where(eq(EV.orderId, id)).orderBy(asc(EV.createdAt), asc(EV.id));
  return {
    ...(await orderHeads(tx, [o]))[0], subtotal: money(o.subtotalMinor, o.currency), shippingPrice: money(o.shippingMinor, o.currency), shipping: { ...o.shipping, kind: o.shipping.kind ?? "home" }, address: addressOf(o), note: o.note, tracking: o.tracking,
    events: events.map((e) => ({ id: e.id, type: e.type, by: e.by, note: e.note, createdAt: e.createdAt.toISOString() })),
  };
}
/** طلب الزبون نفسه، مع تواصل البائع. يدخل سياق المتجر لأن المتجر قد يكون مخفياً عن العموم */
async function shopperOrder(tx: Tx, userId: string, id: string) {
  const [o] = await tx.select({ storeId: O.storeId }).from(O).where(and(eq(O.id, id), eq(O.userId, userId)));
  if (!o) throw notFound("order_not_found");
  await enterStore(tx, o.storeId);
  const [s] = await tx.select().from(S).where(eq(S.id, o.storeId));
  return { order: { ...(await fullOrder(tx, id)), contact: { email: s.contactEmail, phone: s.contactPhone }, slug: s.status === "active" && s.moderation !== "suspended" ? s.slug : null } };
}

// ── تغيير الطلب (داخل سياق المتجر) ──
async function restock(s: Scope, o: OrderRow, reason: "cancel" | "return") {
  const items = (await s.tx.select().from(L).where(and(eq(L.orderId, o.id), eq(L.stockTaken, true)))).sort((a, b) => (a.variantId < b.variantId ? -1 : 1));
  if (items.length) await s.tx.insert(T.movements).values(items.map((i) => ({ storeId: o.storeId, variantId: i.variantId, delta: i.qty, reason, note: o.number, actorId: s.userId })));
}
async function move(s: Scope, o: OrderRow, to: OrderStatus, by: "customer" | "seller", x: { note?: string; tracking?: OrderRow["tracking"]; restock?: boolean } = {}) {
  await s.tx.update(O).set({ status: to, updatedAt: new Date(), ...(x.tracking ? { tracking: x.tracking } : {}) }).where(eq(O.id, o.id));
  await s.tx.insert(T.orderEvents).values({ storeId: o.storeId, orderId: o.id, type: to, by, actorId: s.userId, note: x.note || null });
  if (to === "cancelled") await restock(s, o, "cancel");
  if (to === "returned" && x.restock) await restock(s, o, "return");
}
/** من يتابع الطلبات في المتجر */
async function notifyTeam(s: Scope, o: { id: string; number: string; storeId: string }, type: string) {
  for (const m of await s.tx.select().from(T.members).where(and(eq(T.members.storeId, o.storeId), eq(T.members.status, "active"))))
    if (can(m.role, "orders.write")) await notifyStoreUser(s, { userId: m.userId, storeId: o.storeId, type, data: { orderId: o.id, number: o.number } });
}
async function lockOrder(tx: Tx, id: string, storeId: string) {
  const [o] = await tx.select().from(O).where(and(eq(O.id, id), eq(O.storeId, storeId))).for("update");
  if (!o) throw notFound("order_not_found");
  return o;
}

export default async function orderRoutes(app: FastifyInstance) {
  // ───── الزبون ─────
  route(app, E.cart, async ({ userId, query: q }) => withUser(userId, async ({ tx }) => {
    const to = q.country ? destination(q.country, q.commune) : null;
    const ids = await tx.select({ id: K.storeId, at: sql<string>`min(${K.createdAt})` }).from(K).where(eq(K.userId, userId)).groupBy(K.storeId).orderBy(sql`min(${K.createdAt})`, K.storeId);
    const stores: Cart["stores"] = []; let n = 0;
    for (const { id } of ids) {
      const c = await cartStore(tx, userId, id);
      if (!c) continue;
      const cur = c.store.currency; n += c.lines.length;
      stores.push({
        store: { id, slug: c.store.slug, name: c.store.name }, subtotal: money(c.subtotal, cur),
        items: c.lines.map((l) => ({ variantId: l.v.id, productId: l.p.id, title: l.p.title, options: l.v.options, image: imageUrl(l.mediaId), price: money(l.v.priceMinor, cur), qty: l.qty, state: l.state, available: l.state === "short" ? l.left : null })),
        rates: to ? ratesFor(c.rates, to).map((r) => ({ id: r.id, name: r.name, kind: r.kind, price: money(ratePrice(r, c.subtotal), cur), minDays: r.minDays, maxDays: r.maxDays })) : null,
      });
    }
    return { cart: { count: n, stores } };
  }));
  route(app, E.addToCart, async ({ userId, body }) => withUser(userId, async (s) => {
    await customer(s, userId); // قفل: لا يتجاوز طلبان متزامنان الحد
    // خارج سياق متجر لا يظهر إلا المنشور
    const [v] = await s.tx.select().from(V).innerJoin(P, eq(P.id, V.productId)).where(and(eq(V.id, body.variantId), eq(V.active, true), eq(P.status, "active"), eq(P.moderation, "ok")));
    if (!v) throw notFound("product_not_found");
    if (v.product_variants.trackStock && !v.product_variants.stock) throw conflict("out_of_stock");
    const mine = await s.tx.select({ id: K.variantId }).from(K).where(eq(K.userId, userId));
    if (mine.length >= MAX_CART_LINES && !mine.some((m) => m.id === body.variantId)) throw conflict("cart_full");
    await s.tx.insert(K).values({ userId, storeId: v.product_variants.storeId, variantId: body.variantId, qty: body.qty })
      .onConflictDoUpdate({ target: [K.userId, K.variantId], set: { qty: sql`least(${MAX_QTY}, ${K.qty} + ${body.qty})` } });
    return { count: await cartCount(s.tx, userId) };
  }));
  route(app, E.setCartItem, async ({ userId, params, body }) => withUser(userId, async ({ tx }) => {
    const it = and(eq(K.userId, userId), eq(K.variantId, params.variantId));
    if (body.qty) await tx.update(K).set({ qty: body.qty }).where(it); else await tx.delete(K).where(it);
    return { count: await cartCount(tx, userId) };
  }));

  route(app, E.checkout, async ({ userId, body }) => {
    if (new Set(body.stores.map((x) => x.storeId)).size !== body.stores.length) throw badRequest("duplicate_store");
    await assertClean(...body.stores.map((x) => x.note));
    return withUser(userId, async (s) => {
      const { tx } = s;
      await customer(s, userId); // يسلسل شراء الشخص نفسه، فإعادة الإرسال تجد الطلب الأول
      const done = await tx.select({ id: O.id, number: O.number, storeName: O.storeName }).from(O).where(and(eq(O.userId, userId), eq(O.checkoutId, body.checkoutId))).orderBy(O.storeId);
      if (done.length) return { orders: done };
      const [a] = await tx.select().from(T.addresses).where(and(eq(T.addresses.id, body.addressId), eq(T.addresses.userId, userId)));
      if (!a) throw notFound("address_not_found");
      const address: T.OrderAddress = { recipient: a.recipient, phone: a.phone, country: a.country, region: a.region, city: a.city, postalCode: a.postalCode, line1: a.line1, line2: a.line2, commune: a.commune }, to = destination(a.country, a.commune);
      const out: Array<{ id: string; number: string; storeName: string }> = [];
      for (const x of [...body.stores].sort((m, n) => (m.storeId < n.storeId ? -1 : 1))) { // ترتيب ثابت للأقفال بين عمليات الشراء
        const c = await cartStore(tx, userId, x.storeId, true), changed = () => conflict("cart_changed", undefined, { storeId: x.storeId });
        const rate = c && ratesFor(c.rates, to).find((r) => r.id === x.rateId);
        if (!c || !rate || c.lines.some((l) => l.state !== "ok")) throw changed();
        const shipping = ratePrice(rate, c.subtotal), total = c.subtotal + shipping;
        if (total !== x.total) throw changed(); // تغيّر سعر: يراه الزبون ويؤكد من جديد
        const number = newNumber();
        const [o] = await tx.insert(O).values({
          number, checkoutId: body.checkoutId, userId, storeId: x.storeId, storeName: c.store.name, currency: c.store.currency, subtotalMinor: c.subtotal, shippingMinor: shipping, totalMinor: total,
          shipping: { name: rate.name, kind: rate.kind, minDays: rate.minDays, maxDays: rate.maxDays }, address, note: x.note || null, searchText: normalize([number, a.recipient, a.phone, a.city, a.region ?? ""].join(" ")),
        }).returning({ id: O.id });
        await tx.insert(L).values(c.lines.map((l, position) => ({
          storeId: x.storeId, orderId: o.id, productId: l.p.id, variantId: l.v.id, title: l.p.title, options: l.v.options, sku: l.v.sku, mediaId: l.mediaId, priceMinor: l.v.priceMinor, qty: l.qty, stockTaken: l.v.trackStock, position,
        })));
        const take = c.lines.filter((l) => l.v.trackStock).sort((m, n) => (m.v.id < n.v.id ? -1 : 1));
        if (take.length) await tx.insert(T.movements).values(take.map((l) => ({ storeId: x.storeId, variantId: l.v.id, delta: -l.qty, reason: "order" as const, note: number })));
        await tx.insert(T.orderEvents).values({ storeId: x.storeId, orderId: o.id, type: "placed", by: "customer", actorId: userId });
        await tx.delete(K).where(and(eq(K.userId, userId), eq(K.storeId, x.storeId)));
        await notifyTeam(s, { id: o.id, number, storeId: x.storeId }, "order_new");
        out.push({ id: o.id, number, storeName: c.store.name });
      }
      return { orders: out };
    });
  }, { perHour: 60 });

  route(app, E.orders, async ({ userId, query: q }) => withUser(userId, async ({ tx }) => {
    const rows = await tx.select().from(O).where(and(eq(O.userId, userId), before(q.cursor, O.createdAt, O.id))).orderBy(desc(O.createdAt), desc(O.id)).limit(q.limit + 1);
    return paged(rows, q.limit, await orderHeads(tx, rows));
  }));
  route(app, E.order, async ({ userId, params }) => withUser(userId, ({ tx }) => shopperOrder(tx, userId, params.id)));
  /** يتحقق أن الطلب له قبل دخول سياق المتجر، ثم يقفل المتجر فالطلب بترتيب البائع نفسه */
  const act = (userId: string, id: string, fn: (s: Scope, o: OrderRow) => Promise<void>) => withUser(userId, async (s) => {
    const [mine] = await s.tx.select({ storeId: O.storeId }).from(O).where(and(eq(O.id, id), eq(O.userId, userId)));
    if (!mine) throw notFound("order_not_found");
    await enterStore(s.tx, mine.storeId);
    await s.tx.select({ id: S.id }).from(S).where(eq(S.id, mine.storeId)).for("share");
    await fn(s, await lockOrder(s.tx, id, mine.storeId));
    await leaveStore(s.tx);
    return shopperOrder(s.tx, userId, id);
  });
  route(app, E.cancelOrder, async ({ userId, params }) => act(userId, params.id, async (s, o) => {
    if (o.status === "cancelled") return;
    if (!customerCanCancel(o.status)) throw conflict("order_status_changed");
    await move(s, o, "cancelled", "customer");
    await notifyTeam(s, o, "order_cancelled");
  }));
  route(app, E.receiveOrder, async ({ userId, params }) => act(userId, params.id, async (s, o) => {
    if (o.status === "delivered") return;
    if (o.status !== "shipped") throw conflict("order_status_changed");
    await move(s, o, "delivered", "customer");
    await notifyTeam(s, o, "order_received");
  }));

  route(app, E.report, async ({ userId, body }) => withUser(userId, async ({ tx }) => {
    if (body.orderId && !(await tx.select({ id: O.id }).from(O).where(and(eq(O.id, body.orderId), eq(O.userId, userId), eq(O.storeId, body.storeId)))).length) throw notFound("order_not_found");
    // متجر أُخفي بعد الطلب يبقى قابلاً للبلاغ من صاحب الطلب
    if (!body.orderId) {
      const [st] = await tx.select({ ownerId: S.ownerId }).from(S).where(eq(S.id, body.storeId));
      if (!st) throw notFound("store_not_found");
      if (st.ownerId === userId) throw forbidden("own_store");
    }
    if (body.productId && !(await tx.select({ id: P.id }).from(P).where(and(eq(P.id, body.productId), eq(P.storeId, body.storeId)))).length) throw notFound("product_not_found");
    await openCase(tx, { ...body, kind: "report", userId });
    return { ok: true as const };
  }), { perHour: 20 });

  // ───── البائع: التوصيل ─────
  const rateView = (r: Rate, c: string) => ({ ...publicRate(r, c), active: r.active });
  const rateRow = (b: { name: string; kind: RateKind; countries: string[]; zones: number[]; price: number; freeOver: number | null; minDays: number | null; maxDays: number | null; active: boolean }) =>
    ({ name: b.name, kind: b.kind, countries: [...new Set(b.countries)], zones: cleanZones(b.zones), priceMinor: b.price, freeOverMinor: b.freeOver, minDays: b.minDays, maxDays: b.maxDays, active: b.active });
  route(app, E.shippingRates, async ({ userId, params }) => withStore(userId, params.storeId, "store.read", async (s) => ({
    items: (await s.tx.select().from(R).where(eq(R.storeId, s.store.id)).orderBy(asc(R.createdAt), asc(R.id))).map((r) => rateView(r, s.store.currency)),
  })));
  route(app, E.createRate, async ({ userId, params, body }) => {
    body.countries.forEach(assertCountry); await assertClean(body.name);
    return withStore(userId, params.storeId, "store.update", async (s) => {
      if (body.kind === "pickup" && s.store.lat === null) throw conflict("location_required"); // أين يستلم الزبون؟
      if ((await s.tx.select({ id: R.id }).from(R).where(eq(R.storeId, s.store.id))).length >= 50) throw conflict("rate_limit_reached");
      const [r] = await s.tx.insert(R).values({ storeId: s.store.id, ...rateRow(body) }).returning();
      await log(s, s.store.id, "shipping.created", r.id);
      return { rate: rateView(r, s.store.currency) };
    });
  });
  route(app, E.updateRate, async ({ userId, params, body }) => {
    body.countries.forEach(assertCountry); await assertClean(body.name);
    return withStore(userId, params.storeId, "store.update", async (s) => {
      if (body.kind === "pickup" && s.store.lat === null) throw conflict("location_required"); // أين يستلم الزبون؟
      const [r] = await s.tx.update(R).set(rateRow(body)).where(and(eq(R.id, params.rateId), eq(R.storeId, s.store.id))).returning();
      if (!r) throw notFound("rate_not_found");
      await log(s, s.store.id, "shipping.updated", r.id);
      return { rate: rateView(r, s.store.currency) };
    });
  });
  route(app, E.deleteRate, async ({ userId, params }) => withStore(userId, params.storeId, "store.update", async (s) => {
    if (!(await s.tx.delete(R).where(and(eq(R.id, params.rateId), eq(R.storeId, s.store.id))).returning()).length) throw notFound("rate_not_found");
    await log(s, s.store.id, "shipping.deleted", params.rateId);
    return { ok: true as const };
  }));

  // ───── البائع: الطلبات ─────
  route(app, E.merchantOrders, async ({ userId, params, query: q }) => withStore(userId, params.storeId, "orders.read", async ({ tx, store }) => {
    const mine = eq(O.storeId, store.id);
    const rows = await tx.select().from(O).where(and(mine, q.status ? eq(O.status, q.status) : undefined, matches(O.searchText, q.q), before(q.cursor, O.createdAt, O.id))).orderBy(desc(O.createdAt), desc(O.id)).limit(q.limit + 1);
    const [{ n }] = await tx.select({ n: count() }).from(O).where(and(mine, eq(O.status, "placed")));
    const heads = await orderHeads(tx, rows);
    return { ...paged(rows, q.limit, heads.map((h, i) => ({ ...h, recipient: addressOf(rows[i])?.recipient ?? null, city: addressOf(rows[i])?.city ?? null }))), waiting: n };
  }));
  route(app, E.merchantOrder, async ({ userId, params }) => withStore(userId, params.storeId, "orders.read", async ({ tx, store }) => {
    if (!(await tx.select({ id: O.id }).from(O).where(and(eq(O.id, params.orderId), eq(O.storeId, store.id)))).length) throw notFound("order_not_found");
    return { order: await fullOrder(tx, params.orderId) };
  }));
  const tell = (s: StoreScope, o: OrderRow, status: string, note?: string) => notifyStoreUser(s, { userId: o.userId, storeId: s.store.id, type: "order_update", data: { orderId: o.id, number: o.number, storeName: o.storeName, status, ...(note ? { reason: note } : {}) } });
  route(app, E.moveOrder, async ({ userId, params, body }) => {
    if (body.status === "cancelled" && !body.note) throw badRequest("reason_required");
    await assertClean(body.note, body.tracking?.carrier);
    return withStore(userId, params.storeId, "orders.write", async (s) => {
      const o = await lockOrder(s.tx, params.orderId, s.store.id);
      if (!ORDER_NEXT[o.status].includes(body.status)) throw conflict("order_status_changed", undefined, { status: o.status });
      await move(s, o, body.status, "seller", { note: body.note, tracking: body.status === "shipped" ? body.tracking : undefined, restock: body.restock });
      await log(s, s.store.id, `order.${body.status}`, o.id, { number: o.number });
      await tell(s, o, body.status, body.note);
      return { order: await fullOrder(s.tx, o.id) };
    });
  });
  route(app, E.recordPayment, async ({ userId, params, body }) => withStore(userId, params.storeId, "orders.write", async (s) => {
    const o = await lockOrder(s.tx, params.orderId, s.store.id);
    const ok = body.status === "paid" ? o.status === "delivered" && o.paymentStatus === "unpaid" : o.status === "returned" && o.paymentStatus === "paid";
    if (!ok) throw conflict("order_status_changed", undefined, { status: o.status });
    await s.tx.update(O).set({ paymentStatus: body.status, updatedAt: new Date() }).where(eq(O.id, o.id));
    await s.tx.insert(T.orderEvents).values({ storeId: s.store.id, orderId: o.id, type: body.status, by: "seller", actorId: userId });
    await log(s, s.store.id, `order.${body.status}`, o.id, { number: o.number });
    await tell(s, o, body.status);
    return { order: await fullOrder(s.tx, o.id) };
  }));
  // يُسمح به والمتجر موقوف: هذا غرضه. للمالك والمدير فقط
  route(app, E.appeal, async ({ userId, params, body }) => withStore(userId, params.storeId, "store.read", async (s) => {
    if (!can(s.role, "store.update")) throw forbidden("missing_store_permission", "store.update");
    if (body.productId) {
      const [p] = await s.tx.select({ m: P.moderation }).from(P).where(and(eq(P.id, body.productId), eq(P.storeId, s.store.id)));
      if (!p) throw notFound("product_not_found");
      if (p.m === "ok") throw conflict("nothing_to_appeal");
    } else if (s.store.moderation === "ok" && s.store.marketplaceStatus !== "rejected") throw conflict("nothing_to_appeal");
    await openCase(s.tx, { ...body, kind: "appeal", reason: "appeal", storeId: s.store.id, userId });
    return { ok: true as const };
  }), { perHour: 20 });
}
async function openCase(tx: Tx, v: typeof T.cases.$inferInsert) {
  try { await tx.insert(T.cases).values(v); } catch (e) { if (pgCode(e) === "23505") throw conflict("already_reported"); throw e; }
}
