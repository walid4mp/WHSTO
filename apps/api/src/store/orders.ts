import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { can, type Order, type OrderStatus, type StorePermission } from "@whsto/store-api";
import type { Tx } from "../db/index.js";
import { notFound } from "../lib/errors.js";
import { enterStore, notifyStoreUser, type Scope } from "./context.js";
import { imageUrl } from "./lib.js";
import * as T from "./schema.js";

const S = T.stores, O = T.orders, L = T.orderItems;
export type OrderRow = typeof O.$inferSelect;
export const money = (amount: number, currency: string) => ({ amount, currency });

// ── عرض الطلب ──
export async function orderHeads(tx: Tx, rows: OrderRow[]) {
  const items = rows.length ? await tx.select().from(L).where(inArray(L.orderId, rows.map((r) => r.id))).orderBy(asc(L.position)) : [];
  return rows.map((o) => {
    const mine = items.filter((i) => i.orderId === o.id);
    return {
      id: o.id, number: o.number, status: o.status, paymentMethod: o.paymentMethod, paymentStatus: o.paymentStatus, total: money(o.totalMinor, o.currency), count: mine.reduce((n, i) => n + i.qty, 0),
      createdAt: o.createdAt.toISOString(), updatedAt: o.updatedAt.toISOString(), store: { id: o.storeId, name: o.storeName },
      items: mine.map((i) => ({ id: i.id, productId: i.productId, title: i.title, options: i.options, image: imageUrl(i.mediaId), price: money(i.priceMinor, o.currency), qty: i.qty })),
    };
  });
}
export const addressOf = (o: OrderRow) => { if (!("recipient" in o.address)) return null; const a = o.address as T.OrderAddress; return { ...a, commune: a.commune ?? null }; };
export async function fullOrder(tx: Tx, id: string, seller = false): Promise<Order> {
  const [o] = await tx.select().from(O).where(eq(O.id, id)), EV = T.orderEvents;
  const events = await tx.select().from(EV).where(eq(EV.orderId, id)).orderBy(asc(EV.createdAt), asc(EV.id));
  const [last] = o.paymentMethod === "online" ? await tx.select({ live: T.payments.live }).from(T.payments).where(eq(T.payments.orderId, id)).orderBy(desc(T.payments.status), desc(T.payments.createdAt)).limit(1) : [];
  const [k] = seller ? await tx.select().from(T.parcels).where(eq(T.parcels.orderId, id)) : [];
  return {
    guest: o.userId === null, testPayment: last?.live === false, parcel: k ? { provider: k.provider, status: k.status, label: k.label, state: k.state, checkedAt: k.checkedAt.toISOString() } : null,
    ...(await orderHeads(tx, [o]))[0], subtotal: money(o.subtotalMinor, o.currency), discount: money(o.discountMinor, o.currency), coupon: o.couponCode, shippingPrice: money(o.shippingMinor, o.currency), shipping: { ...o.shipping, kind: o.shipping.kind ?? "home" }, address: addressOf(o), note: o.note, tracking: o.tracking,
    events: events.map((e) => ({ id: e.id, type: e.type, by: e.by, note: e.note, createdAt: e.createdAt.toISOString() })),
  };
}
/** صاحب الطلب: حساب، أو بصمة مفتاح من اشترى بلا حساب */
export type Buyer = { userId: string } | { userId: null; guest: string };
/** طلب الزبون نفسه، مع تواصل البائع. يدخل سياق المتجر لأن المتجر قد يكون مخفياً عن العموم */
export const ownedBy = (who: Buyer) => (who.userId === null ? eq(O.guestKey, who.guest) : eq(O.userId, who.userId));
export async function shopperOrder(tx: Tx, who: Buyer, id: string) {
  const [o] = await tx.select({ storeId: O.storeId }).from(O).where(and(eq(O.id, id), ownedBy(who)));
  if (!o) throw notFound("order_not_found");
  await enterStore(tx, o.storeId);
  const [s] = await tx.select().from(S).where(eq(S.id, o.storeId));
  // رأيه في المتجر قد يكون كُتب بعد طلب سابق: واحد لكل متجر
  const ids = who.userId === null ? [] : (await tx.select({ id: L.productId }).from(L).where(eq(L.orderId, id))).map((x) => x.id);
  const reviews = who.userId === null ? [] : await tx.select().from(T.reviews).where(and(eq(T.reviews.userId, who.userId), eq(T.reviews.storeId, o.storeId), or(isNull(T.reviews.productId), inArray(T.reviews.productId, ids))));
  return { order: { ...(await fullOrder(tx, id)), reviews: reviews.map((r) => ({ id: r.id, productId: r.productId, rating: r.rating, body: r.body, reply: r.reply })), contact: { email: s.contactEmail, phone: s.contactPhone }, slug: s.status === "active" && s.moderation !== "suspended" ? s.slug : null } };
}

// ── تغيير الطلب (داخل سياق المتجر) ──
async function restock(s: Scope, o: OrderRow, reason: "cancel" | "return") {
  const items = (await s.tx.select().from(L).where(and(eq(L.orderId, o.id), eq(L.stockTaken, true)))).sort((a, b) => (a.variantId < b.variantId ? -1 : 1));
  if (items.length) await s.tx.insert(T.movements).values(items.map((i) => ({ storeId: o.storeId, variantId: i.variantId, delta: i.qty, reason, note: o.number, actorId: s.userId })));
}
export async function move(s: Scope, o: OrderRow, to: OrderStatus, by: "customer" | "seller" | "system", x: { note?: string; tracking?: OrderRow["tracking"]; restock?: boolean } = {}) {
  await s.tx.update(O).set({ status: to, updatedAt: new Date(), ...(x.tracking ? { tracking: x.tracking } : {}) }).where(eq(O.id, o.id));
  await s.tx.insert(T.orderEvents).values({ storeId: o.storeId, orderId: o.id, type: to, by, actorId: s.userId, note: x.note || null });
  // المبيعات: ما وصل ولم يُرجع
  const n = to === "delivered" ? 1 : to === "returned" && o.status === "delivered" ? -1 : 0;
  if (n) await s.tx.update(T.products).set({ sold: sql`greatest(0, ${T.products.sold} + ${n} * (SELECT sum(i.qty)::int FROM store.order_items i WHERE i.order_id = ${o.id} AND i.product_id = "products"."id"))` })
    .where(inArray(T.products.id, s.tx.select({ id: L.productId }).from(L).where(eq(L.orderId, o.id))));
  if (to === "cancelled") await restock(s, o, "cancel");
  // طلب لم يتم لا يستهلك القسيمة
  if (to === "cancelled" && o.couponId) await s.tx.update(T.coupons).set({ used: sql`greatest(0, ${T.coupons.used} - 1)` }).where(eq(T.coupons.id, o.couponId));
  if (to === "returned" && x.restock) await restock(s, o, "return");
}
export async function notifyMembers(s: Scope, storeId: string, perm: StorePermission, type: string, data: Record<string, unknown>) {
  for (const m of await s.tx.select().from(T.members).where(and(eq(T.members.storeId, storeId), eq(T.members.status, "active")))) if (can(m.role, perm)) await notifyStoreUser(s, { userId: m.userId, storeId, type, data });
}
/** من يتابع الطلبات في المتجر */
export async function notifyTeam(s: Scope, o: { id: string; number: string; storeId: string }, type: string) {
  await notifyMembers(s, o.storeId, "orders.write", type, { orderId: o.id, number: o.number });
}
export async function lockOrder(tx: Tx, id: string, storeId: string) {
  const [o] = await tx.select().from(O).where(and(eq(O.id, id), eq(O.storeId, storeId))).for("update");
  if (!o) throw notFound("order_not_found");
  return o;
}
