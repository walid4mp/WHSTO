import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { can, type Order, type OrderStatus } from "@whsto/store-api";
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
    testPayment: last?.live === false, parcel: k ? { provider: k.provider, status: k.status, label: k.label, state: k.state, checkedAt: k.checkedAt.toISOString() } : null,
    ...(await orderHeads(tx, [o]))[0], subtotal: money(o.subtotalMinor, o.currency), shippingPrice: money(o.shippingMinor, o.currency), shipping: { ...o.shipping, kind: o.shipping.kind ?? "home" }, address: addressOf(o), note: o.note, tracking: o.tracking,
    events: events.map((e) => ({ id: e.id, type: e.type, by: e.by, note: e.note, createdAt: e.createdAt.toISOString() })),
  };
}
/** طلب الزبون نفسه، مع تواصل البائع. يدخل سياق المتجر لأن المتجر قد يكون مخفياً عن العموم */
export async function shopperOrder(tx: Tx, userId: string, id: string) {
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
export async function move(s: Scope, o: OrderRow, to: OrderStatus, by: "customer" | "seller" | "system", x: { note?: string; tracking?: OrderRow["tracking"]; restock?: boolean } = {}) {
  await s.tx.update(O).set({ status: to, updatedAt: new Date(), ...(x.tracking ? { tracking: x.tracking } : {}) }).where(eq(O.id, o.id));
  await s.tx.insert(T.orderEvents).values({ storeId: o.storeId, orderId: o.id, type: to, by, actorId: s.userId, note: x.note || null });
  if (to === "cancelled") await restock(s, o, "cancel");
  if (to === "returned" && x.restock) await restock(s, o, "return");
}
/** من يتابع الطلبات في المتجر */
export async function notifyTeam(s: Scope, o: { id: string; number: string; storeId: string }, type: string) {
  for (const m of await s.tx.select().from(T.members).where(and(eq(T.members.storeId, o.storeId), eq(T.members.status, "active"))))
    if (can(m.role, "orders.write")) await notifyStoreUser(s, { userId: m.userId, storeId: o.storeId, type, data: { orderId: o.id, number: o.number } });
}
export async function lockOrder(tx: Tx, id: string, storeId: string) {
  const [o] = await tx.select().from(O).where(and(eq(O.id, id), eq(O.storeId, storeId))).for("update");
  if (!o) throw notFound("order_not_found");
  return o;
}
