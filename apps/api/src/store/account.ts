import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { Tx } from "../db/index.js";
import { conflict } from "../lib/errors.js";
import { enterRole, enterStore, leaveRole } from "./context.js";
import { refreshRating } from "./reviews.js";
import * as T from "./schema.js";

const asUser = (tx: Tx, id: string) => tx.execute(sql`SELECT set_config('store.user_id', ${id}, true), set_config('store.store_id', '', true), set_config('store.platform', '', true)`);

/** والمتجر يعمل: يغلق المالك متاجره أولاً، فلا يبقى متجر منشور بلا صاحب */
export async function checkStoreAccount(tx: Tx, userId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`store:create:${userId}`}, 0))`);
  await enterRole(tx);
  await asUser(tx, userId);
  const open = await tx.select({ slug: T.stores.slug }).from(T.members).innerJoin(T.stores, eq(T.stores.id, T.members.storeId))
    .where(and(eq(T.members.userId, userId), eq(T.members.role, "owner"), ne(T.stores.status, "closed")));
  if (open.length) throw conflict("close_stores_first", undefined, { stores: open.map((s) => s.slug) });
  // طلب قائم يحتاج عنوانه: يلغيه الزبون قبل الشحن أو يؤكد استلامه بعده
  if ((await tx.select({ id: T.orders.id }).from(T.orders).where(and(eq(T.orders.userId, userId), inArray(T.orders.status, ["placed", "confirmed", "shipped"]))).limit(1)).length) throw conflict("finish_orders_first");
  await leaveRole(tx);
}

/** يعمل حتى والمتجر معطّل: صاحب الحساب لا يستطيع حينها إغلاق متجره أو إنهاء طلبه، فنغلق المتجر عنه ولا نمنع الحذف */
export async function eraseStoreAccount(tx: Tx, userId: string) {
  await enterRole(tx);
  await asUser(tx, userId);
  await tx.delete(T.customers).where(eq(T.customers.userId, userId)); // والعناوين والسلة معها
  // الطلبات تبقى للبائع سجلاً بلا اسم ولا عنوان
  await tx.update(T.orders).set({ address: {}, note: null, searchText: sql`lower(${T.orders.number})` }).where(eq(T.orders.userId, userId));
  await tx.delete(T.chats).where(eq(T.chats.userId, userId)); // ورسائلها معها
  const said = await tx.delete(T.reviews).where(eq(T.reviews.userId, userId)).returning({ storeId: T.reviews.storeId, productId: T.reviews.productId });
  for (const r of said) { await enterStore(tx, r.storeId); await refreshRating(tx, r.storeId, r.productId); } // المتوسط بلا رأي من غادر
  if (said.length) await asUser(tx, userId);
  await tx.delete(T.favorites).where(eq(T.favorites.userId, userId));
  await tx.delete(T.pushTokens).where(eq(T.pushTokens.userId, userId));
  await tx.delete(T.cases).where(eq(T.cases.userId, userId));
  await tx.delete(T.notifications).where(eq(T.notifications.userId, userId));
  await tx.delete(T.members).where(and(eq(T.members.userId, userId), ne(T.members.role, "owner")));
  // متاجره تبقى مغلقة للسجل بلا بيانات تواصل شخصية
  for (const o of await tx.select({ id: T.members.storeId }).from(T.members).where(eq(T.members.userId, userId))) {
    await enterStore(tx, o.id);
    await tx.update(T.stores).set({ status: "closed", contactEmail: null, contactPhone: null, commune: null, lat: null, lng: null, pinned: false, placeNote: null }).where(eq(T.stores.id, o.id));
    await tx.delete(T.connections).where(eq(T.connections.storeId, o.id)); // ومفاتيح حساباته لدى المزودين
    await asUser(tx, userId);
  }
  await leaveRole(tx);
}
