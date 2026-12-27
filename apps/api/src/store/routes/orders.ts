import { createHash, randomInt } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { can, customerCanCancel, discountOf, endpoints as E, MAX_CART_LINES, MAX_QTY, moneyStep, nextSteps, ratesFor, type Cart, type RateKind } from "@whsto/store-api";
import { schema, type Tx } from "../../db/index.js";
import { badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import { asGuest, asPlatform, enterStore, leaveStore, log, notifyStoreUser, withGuest, withPublic, withStore, withUser, type Scope, type StoreScope } from "../context.js";
import { assertClean, assertCountry, before, cleanZones, destination, imageUrl, matches, normalize, paged, pgCode, placeNames, publicRate, route } from "../lib.js";
import { addressOf, fullOrder, lockOrder, money, move, notifyMembers, notifyTeam, orderHeads, ownedBy, shopperOrder, type Buyer, type OrderRow } from "../orders.js";
import { couponTerms, takeCoupon } from "../coupons.js";
import { closePayment, onlineFor } from "../payments.js";
import { notifyStaff } from "../notify.js";
import * as T from "../schema.js";
import { customer } from "./shopper.js";

const S = T.stores, P = T.products, V = T.variants, K = T.cartItems, R = T.rates, O = T.orders, L = T.orderItems;
type StoreRow = typeof S.$inferSelect; type Rate = typeof R.$inferSelect;
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // بلا أحرف متشابهة عند الإملاء
const newNumber = () => `WS-${Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;
const cartCount = async (tx: Tx, userId: string) => (await tx.select({ n: count() }).from(K).where(eq(K.userId, userId)))[0].n;

// ── السلة ──
const ratePrice = (r: Rate, subtotal: number) => (r.freeOverMinor !== null && subtotal >= r.freeOverMinor ? 0 : r.priceMinor);
type GuestLine = { variantId: string; qty: number };
/** from: حساب صاحب السلة، أو أصناف يرسلها جهاز بلا حساب.
 * أصناف السلة من متجر واحد بأسعارها وتوفرها الآن. lock: عند الشراء يُقفل المتجر والأصناف حتى نهاية المعاملة */
async function cartStore(tx: Tx, from: string | GuestLine[], storeId: string, lock = false) {
  await enterStore(tx, storeId);
  // قفل مشترك: لا يُوقف المتجر أو يتغير سعره أثناء الشراء، ولا تعطل عمليات الشراء بعضها
  const one = tx.select().from(S).where(eq(S.id, storeId));
  const store: StoreRow | undefined = (lock ? await one.for("share") : await one)[0];
  const cart = typeof from === "string" ? await tx.select({ variantId: K.variantId, qty: K.qty }).from(K).where(and(eq(K.userId, from), eq(K.storeId, storeId))).orderBy(asc(K.createdAt), asc(K.variantId)) : from;
  const ids = cart.map((c) => c.variantId);
  if (!store || !ids.length) return null;
  const vq = tx.select().from(V).where(inArray(V.id, ids)).orderBy(asc(V.id)); // ترتيب ثابت يمنع التعطل المتبادل
  const variants = lock ? await vq.for("update") : await vq;
  const products = await tx.select().from(P).where(inArray(P.id, variants.map((v) => v.productId)));
  const media = await tx.select().from(T.productMedia).where(inArray(T.productMedia.productId, products.map((p) => p.id))).orderBy(asc(T.productMedia.position));
  const open = store.status === "active" && store.moderation !== "suspended" && !store.planLocked;
  const lines = cart.map((c) => {
    const v = variants.find((x) => x.id === c.variantId)!, p = products.find((x) => x.id === v.productId)!;
    const live = open && v.active && p.status === "active" && p.moderation === "ok", left = v.trackStock ? v.stock : null;
    return { v, p, qty: c.qty, mediaId: media.find((m) => m.productId === p.id)?.mediaId ?? null, state: !live || left === 0 ? "gone" as const : left !== null && left < c.qty ? "short" as const : "ok" as const, left };
  });
  const rates = await tx.select().from(R).where(and(eq(R.storeId, storeId), eq(R.active, true))).orderBy(asc(R.priceMinor), asc(R.createdAt));
  return { store, lines, rates, subtotal: lines.reduce((n, l) => n + (l.state === "gone" ? 0 : l.v.priceMinor * l.qty), 0) };
}
const storeView = (c: NonNullable<Awaited<ReturnType<typeof cartStore>>>, to: ReturnType<typeof destination> | null, online: "live" | "test" | null): Cart["stores"][number] => {
  const cur = c.store.currency;
  return {
    store: { id: c.store.id, slug: c.store.slug, name: c.store.name }, subtotal: money(c.subtotal, cur), online,
    items: c.lines.map((l) => ({ variantId: l.v.id, productId: l.p.id, title: l.p.title, options: l.v.options, image: imageUrl(l.mediaId), price: money(l.v.priceMinor, cur), qty: l.qty, state: l.state, available: l.state === "short" ? l.left : null })),
    rates: to ? ratesFor(c.rates, to).map((r) => ({ id: r.id, name: r.name, kind: r.kind, price: money(ratePrice(r, c.subtotal), cur), minDays: r.minDays, maxDays: r.maxDays })) : null,
  };
};

const LOW_STOCK = 3;
type Pick = { storeId: string; rateId: string; total: number; note?: string; coupon?: string; payment: "cod" | "online" };
/** ينشئ طلباً لكل متجر داخل معاملة واحدة: إما كلها أو لا شيء */
async function placeOrders(s: Scope, who: Buyer, checkoutId: string, address: T.OrderAddress, picks: Pick[], from: (storeId: string) => string | GuestLine[]) {
  const { tx } = s, to = destination(address.country, address.commune), out: Array<{ id: string; number: string; storeName: string }> = [];
  for (const x of [...picks].sort((m, n) => (m.storeId < n.storeId ? -1 : 1))) { // ترتيب ثابت للأقفال بين عمليات الشراء
    const c = await cartStore(tx, from(x.storeId), x.storeId, true), changed = () => conflict("cart_changed", undefined, { storeId: x.storeId });
    const rate = c && ratesFor(c.rates, to).find((r) => r.id === x.rateId);
    if (!c || !rate || c.lines.some((l) => l.state !== "ok")) throw changed();
    const shipping = ratePrice(rate, c.subtotal), coupon = x.coupon ? await takeCoupon(tx, x.storeId, x.coupon, who, address.phone) : null, discount = coupon ? discountOf(couponTerms(coupon, c.store.currency), c.subtotal, c.store.currency) : 0;
    if (coupon && !discount) throw conflict("coupon_min", undefined, { storeId: x.storeId });
    const total = c.subtotal - discount + shipping;
    if (total !== x.total) throw changed(); // تغيّر سعر: يراه الزبون ويؤكد من جديد
    const online = x.payment === "online";
    if (online && (total < 100 || total % 100 || who.userId === null || !await onlineFor(tx, c.store, who.userId))) throw conflict("online_payment_off", undefined, { storeId: x.storeId });
    const number = newNumber();
    const [o] = await tx.insert(O).values({
      number, checkoutId, userId: who.userId, guestKey: who.userId === null ? who.guest : null, storeId: x.storeId, storeName: c.store.name, currency: c.store.currency, subtotalMinor: c.subtotal, shippingMinor: shipping, totalMinor: total, discountMinor: discount, couponId: coupon?.id ?? null, couponCode: coupon?.code ?? null,
      shipping: { name: rate.name, kind: rate.kind, minDays: rate.minDays, maxDays: rate.maxDays }, address, note: x.note || null, paymentMethod: x.payment, searchText: normalize([number, address.recipient, address.phone, address.city, address.region ?? ""].join(" ")),
    }).returning({ id: O.id });
    await tx.insert(L).values(c.lines.map((l, position) => ({
      storeId: x.storeId, orderId: o.id, productId: l.p.id, variantId: l.v.id, title: l.p.title, options: l.v.options, sku: l.v.sku, mediaId: l.mediaId, priceMinor: l.v.priceMinor, qty: l.qty, stockTaken: l.v.trackStock, position,
    })));
    const take = c.lines.filter((l) => l.v.trackStock).sort((m, n) => (m.v.id < n.v.id ? -1 : 1));
    if (take.length) await tx.insert(T.movements).values(take.map((l) => ({ storeId: x.storeId, variantId: l.v.id, delta: -l.qty, reason: "order" as const, note: number })));
    // مرة واحدة عند عبور الحد، لا مع كل طلب بعده
    for (const l of take) { const left = l.v.stock - l.qty; if (left <= LOW_STOCK && (left === 0 || l.v.stock > LOW_STOCK)) await notifyMembers(s, x.storeId, "inventory.write", left ? "stock_low" : "stock_out", { productId: l.p.id, title: l.p.title, left }); }
    await tx.insert(T.orderEvents).values({ storeId: x.storeId, orderId: o.id, type: "placed", by: "customer", actorId: who.userId });
    if (who.userId !== null) await tx.delete(K).where(and(eq(K.userId, who.userId), eq(K.storeId, x.storeId)));
    if (!online) await notifyTeam(s, { id: o.id, number, storeId: x.storeId }, "order_new"); // الإلكتروني يُبلَّغ به البائع بعد الدفع
    out.push({ id: o.id, number, storeName: c.store.name });
  }
  return out;
}
const newOrders = (tx: Tx, who: Buyer, checkoutId: string) => tx.select({ id: O.id, number: O.number, storeName: O.storeName }).from(O).where(and(ownedBy(who), eq(O.checkoutId, checkoutId))).orderBy(O.storeId);

/** بصمة المفتاح هي ما يُحفظ. منها يُشتق رقم الشراء، فإعادة الإرسال تجد الطلب الأول */
const guestOf = (key: string) => createHash("sha256").update(`whsto-guest:${key.toLowerCase()}`).digest("hex");
const checkoutOf = (hash: string) => `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
/** طلبات بلا حساب لم يؤكدها بائع بعد، لكل رقم هاتف في اليوم: لا يُحجز مخزون المتاجر بأرقام وهمية */
const GUEST_WAITING = 5;

export default async function orderRoutes(app: FastifyInstance) {
  // ───── الزبون ─────
  route(app, E.cart, async ({ userId, query: q }) => withUser(userId, async ({ tx }) => {
    const to = q.country ? destination(q.country, q.commune) : null;
    const ids = await tx.select({ id: K.storeId, at: sql<string>`min(${K.createdAt})` }).from(K).where(eq(K.userId, userId)).groupBy(K.storeId).orderBy(sql`min(${K.createdAt})`, K.storeId);
    const stores: Cart["stores"] = []; let n = 0;
    for (const { id } of ids) {
      const c = await cartStore(tx, userId, id);
      if (!c) continue;
      n += c.lines.length;
      stores.push(storeView(c, to, await onlineFor(tx, c.store, userId)));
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
      const done = await newOrders(tx, { userId }, body.checkoutId);
      if (done.length) return { orders: done };
      const [a] = await tx.select().from(T.addresses).where(and(eq(T.addresses.id, body.addressId), eq(T.addresses.userId, userId)));
      if (!a) throw notFound("address_not_found");
      const address: T.OrderAddress = { recipient: a.recipient, phone: a.phone, country: a.country, region: a.region, city: a.city, postalCode: a.postalCode, line1: a.line1, line2: a.line2, commune: a.commune };
      return { orders: await placeOrders(s, { userId }, body.checkoutId, address, body.stores, () => userId) };
    });
  }, { perHour: 60 });

  route(app, E.orders, async ({ userId, query: q }) => withUser(userId, async ({ tx }) => {
    const rows = await tx.select().from(O).where(and(eq(O.userId, userId), before(q.cursor, O.createdAt, O.id))).orderBy(desc(O.createdAt), desc(O.id)).limit(q.limit + 1);
    return paged(rows, q.limit, await orderHeads(tx, rows));
  }));
  route(app, E.order, async ({ userId, params }) => withUser(userId, ({ tx }) => shopperOrder(tx, { userId }, params.id)));
  /** يتحقق أن الطلب له قبل دخول سياق المتجر، ثم يقفل المتجر فالطلب بترتيب البائع نفسه */
  const act = (who: Buyer, id: string, fn: (s: Scope, o: OrderRow) => Promise<void>) => (who.userId === null ? <R>(f: (s: Scope) => Promise<R>) => withGuest(who.guest, f) : <R>(f: (s: Scope) => Promise<R>) => withUser(who.userId, f))(async (s) => {
    const [mine] = await s.tx.select({ storeId: O.storeId }).from(O).where(and(eq(O.id, id), ownedBy(who)));
    if (!mine) throw notFound("order_not_found");
    await enterStore(s.tx, mine.storeId);
    await s.tx.select({ id: S.id }).from(S).where(eq(S.id, mine.storeId)).for("share");
    await fn(s, await lockOrder(s.tx, id, mine.storeId));
    await leaveStore(s.tx);
    return shopperOrder(s.tx, who, id);
  });
  const cancel = async (s: Scope, o: OrderRow) => {
    if (o.status === "cancelled") return;
    if (!customerCanCancel(o.status) || (await s.tx.select({ id: T.parcels.orderId }).from(T.parcels).where(eq(T.parcels.orderId, o.id))).length) throw conflict("order_status_changed"); // أو سُلّم لشركة التوصيل
    await move(s, o, "cancelled", "customer");
    if (o.paymentMethod === "online" && o.paymentStatus === "unpaid") s.after.push(() => void closePayment(o.storeId, o.id, app.log).catch(() => {}));
    else await notifyTeam(s, o, "order_cancelled");
  };
  route(app, E.cancelOrder, async ({ userId, params }) => act({ userId }, params.id, cancel));
  const received = async (s: Scope, o: OrderRow) => {
    if (o.status === "delivered") return;
    if (o.status !== "shipped") throw conflict("order_status_changed");
    await move(s, o, "delivered", "customer");
    await notifyTeam(s, o, "order_received");
  };
  route(app, E.receiveOrder, async ({ userId, params }) => act({ userId }, params.id, received));

  // ───── الزبون بلا حساب ─────
  /** يوزّع الأصناف على متاجرها. ما لم يعد منشوراً لا يُعرف متجره، فيعود في missing */
  const split = async (tx: Tx, items: GuestLine[]) => {
    if (new Set(items.map((i) => i.variantId)).size !== items.length) throw badRequest("duplicate_item");
    const found = items.length ? await tx.select({ id: V.id, storeId: V.storeId }).from(V).where(inArray(V.id, items.map((i) => i.variantId))) : [], by = new Map<string, GuestLine[]>();
    for (const i of items) { const f = found.find((x) => x.id === i.variantId); if (f) by.set(f.storeId, [...(by.get(f.storeId) ?? []), i]); }
    return { by, missing: items.filter((i) => !found.some((f) => f.id === i.variantId)).map((i) => i.variantId) };
  };
  route(app, E.guestCart, async ({ body }) => withPublic(async ({ tx }) => {
    const to = body.country ? destination(body.country, body.commune) : null, { by, missing } = await split(tx, body.items), stores: Cart["stores"] = [];
    for (const [id, lines] of by) { const c = await cartStore(tx, lines, id); if (c) stores.push(storeView(c, to, null)); }
    return { cart: { count: body.items.length - missing.length, stores }, missing };
  }), { perHour: 1200 });
  route(app, E.guestCheckout, async ({ body }) => {
    if (new Set(body.stores.map((x) => x.storeId)).size !== body.stores.length) throw badRequest("duplicate_store");
    const k = body.contact; assertCountry(k.country);
    await assertClean(k.recipient, k.city, k.line1, ...body.stores.map((x) => x.note));
    const guest = guestOf(body.key), who = { userId: null, guest } as const, checkoutId = checkoutOf(guest);
    return withGuest(guest, async (s) => {
      const { tx } = s;
      // يسلسل إعادة إرسال الشراء نفسه، ثم مشتريات الرقم نفسه
      for (const lock of [`store:guest:${guest}`, `store:phone:${k.phone}`]) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`);
      const done = await newOrders(tx, who, checkoutId);
      if (done.length) return { orders: done };
      const [{ n }] = await asPlatform(tx, () => tx.select({ n: sql<number>`count(DISTINCT ${O.checkoutId})::int` }).from(O).where(and(isNotNull(O.guestKey), sql`${O.address} ->> 'phone' = ${k.phone}`, eq(O.status, "placed"), gt(O.createdAt, new Date(Date.now() - 86400_000)))));
      if (n >= GUEST_WAITING) throw conflict("guest_limit");
      const { by } = await split(tx, body.items), changed = body.stores.find((x) => !by.has(x.storeId));
      if (changed) throw conflict("cart_changed", undefined, { storeId: changed.storeId });
      const address: T.OrderAddress = { recipient: k.recipient, phone: k.phone, country: k.country, ...(k.commune ? placeNames(k.commune) : { city: k.city!, region: null }), postalCode: null, line1: k.line1 ?? "", line2: null, commune: k.commune };
      return { orders: await placeOrders(s, who, checkoutId, address, body.stores.map((x) => ({ ...x, payment: "cod" as const })), (id) => by.get(id)!) };
    });
  }, { perHour: 30 });
  route(app, E.guestOrders, async ({ body }) => withPublic(async ({ tx }) => {
    const items: Array<Awaited<ReturnType<typeof shopperOrder>>["order"] & { key: string }> = [];
    for (const key of new Set(body.keys)) {
      const guest = guestOf(key), who = { userId: null, guest } as const;
      await asGuest(tx, guest);
      for (const { id } of await tx.select({ id: O.id }).from(O).where(ownedBy(who)).orderBy(O.storeId)) { items.push({ ...(await shopperOrder(tx, who, id)).order, key }); await leaveStore(tx); }
    }
    return { items: items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)) };
  }), { perHour: 600 });
  route(app, E.guestCancel, async ({ params, body }) => act({ userId: null, guest: guestOf(body.key) }, params.id, cancel), { perHour: 60 });
  route(app, E.guestReceive, async ({ params, body }) => act({ userId: null, guest: guestOf(body.key) }, params.id, received), { perHour: 60 });
  route(app, E.claimOrders, async ({ userId, body }) => withUser(userId, async (s) => {
    await customer(s, userId); let claimed = 0;
    for (const key of new Set(body.keys)) { const guest = guestOf(key); await asGuest(s.tx, guest); claimed += (await s.tx.update(O).set({ userId, guestKey: null }).where(eq(O.guestKey, guest)).returning({ id: O.id })).length; }
    return { claimed };
  }), { perHour: 60 });

  route(app, E.report, async ({ userId, body }) => withUser(userId, async (s) => {
    const { tx } = s;
    if (body.orderId && !(await tx.select({ id: O.id }).from(O).where(and(eq(O.id, body.orderId), eq(O.userId, userId), eq(O.storeId, body.storeId)))).length) throw notFound("order_not_found");
    // متجر أُخفي بعد الطلب يبقى قابلاً للبلاغ من صاحب الطلب
    if (!body.orderId) {
      const [st] = await tx.select({ ownerId: S.ownerId }).from(S).where(eq(S.id, body.storeId));
      if (!st) throw notFound("store_not_found");
      if (st.ownerId === userId) throw forbidden("own_store");
    }
    if (body.productId && !(await tx.select({ id: P.id }).from(P).where(and(eq(P.id, body.productId), eq(P.storeId, body.storeId)))).length) throw notFound("product_not_found");
    await openCase(tx, { ...body, kind: "report", userId });
    await enterStore(tx, body.storeId);
    const [st] = await tx.select({ name: S.name }).from(S).where(eq(S.id, body.storeId));
    await notifyStaff(s, body.storeId, "store.moderate", "admin_case", { storeName: st.name });
    await leaveStore(tx);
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
    const [{ n }] = await tx.select({ n: count() }).from(O).where(and(mine, eq(O.status, "placed"), sql`NOT (${O.paymentMethod} = 'online' AND ${O.paymentStatus} = 'unpaid')`));
    const heads = await orderHeads(tx, rows);
    return { ...paged(rows, q.limit, heads.map((h, i) => ({ ...h, recipient: addressOf(rows[i])?.recipient ?? null, city: addressOf(rows[i])?.city ?? null }))), waiting: n };
  }));
  route(app, E.merchantOrder, async ({ userId, params }) => withStore(userId, params.storeId, "orders.read", async ({ tx, store }) => {
    if (!(await tx.select({ id: O.id }).from(O).where(and(eq(O.id, params.orderId), eq(O.storeId, store.id)))).length) throw notFound("order_not_found");
    return { order: await fullOrder(tx, params.orderId, true) };
  }));
  const tell = (s: StoreScope, o: OrderRow, status: string, note?: string) => notifyStoreUser(s, { userId: o.userId, storeId: s.store.id, type: "order_update", data: { orderId: o.id, number: o.number, storeName: o.storeName, status, ...(note ? { reason: note } : {}) } });
  route(app, E.moveOrder, async ({ userId, params, body }) => {
    if (body.status === "cancelled" && !body.note) throw badRequest("reason_required");
    await assertClean(body.note, body.tracking?.carrier);
    return withStore(userId, params.storeId, "orders.write", async (s) => {
      const o = await lockOrder(s.tx, params.orderId, s.store.id);
      if (!nextSteps(o).includes(body.status)) throw conflict("order_status_changed", undefined, { status: o.status });
      await move(s, o, body.status, "seller", { note: body.note, tracking: body.status === "shipped" ? body.tracking : undefined, restock: body.restock });
      await log(s, s.store.id, `order.${body.status}`, o.id, { number: o.number });
      await tell(s, o, body.status, body.note);
      if (body.status === "cancelled" && o.paymentMethod === "online" && o.paymentStatus === "unpaid") s.after.push(() => void closePayment(o.storeId, o.id, app.log).catch(() => {}));
      return { order: await fullOrder(s.tx, o.id, true) };
    });
  });
  route(app, E.recordPayment, async ({ userId, params, body }) => withStore(userId, params.storeId, "orders.write", async (s) => {
    const o = await lockOrder(s.tx, params.orderId, s.store.id);
    if (moneyStep(o) !== body.status) throw conflict("order_status_changed", undefined, { status: o.status });
    await s.tx.update(O).set({ paymentStatus: body.status, updatedAt: new Date() }).where(eq(O.id, o.id));
    await s.tx.insert(T.orderEvents).values({ storeId: s.store.id, orderId: o.id, type: body.status, by: "seller", actorId: userId });
    await log(s, s.store.id, `order.${body.status}`, o.id, { number: o.number });
    await tell(s, o, body.status);
    return { order: await fullOrder(s.tx, o.id, true) };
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
    await notifyStaff(s, s.store.id, "store.moderate", "admin_case", { storeName: s.store.name });
    return { ok: true as const };
  }), { perHour: 20 });
}
async function openCase(tx: Tx, v: typeof T.cases.$inferInsert) {
  try { await tx.insert(T.cases).values(v); } catch (e) { if (pgCode(e) === "23505") throw conflict("already_reported"); throw e; }
}
