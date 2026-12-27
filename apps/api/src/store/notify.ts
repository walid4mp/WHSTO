import { and, eq, isNotNull, ne, sql, type SQL } from "drizzle-orm";
import { schema } from "../db/index.js";
import { hasPermission, type Permission } from "../lib/rbac.js";
import { notifyStoreUser, withSystem, type Scope } from "./context.js";
import { notifyTeam } from "./orders.js";
import * as T from "./schema.js";

const O = T.orders, S = T.stores, C = T.customers, U = schema.users, K = T.cartItems, P = T.products, F = T.favorites;
const HOUR = 3600_000, DAY = 24 * HOUR, BATCH = 100, MAX_FANS = 500;

/** داخل سياق المنصة. true: أول مرة لهذا المفتاح */
export const once = async (s: Scope, key: string) => (await s.tx.insert(T.nudges).values({ key }).onConflictDoNothing().returning()).length > 0;

/** ما ينتظر قرار الإدارة. بحسب الدور لا الصلاحيات المؤقتة. يُستدعى داخل سياق المتجر المعني */
export async function notifyStaff(s: Scope, storeId: string, perm: Permission, type: "admin_store" | "admin_case" | "admin_plan", data: Record<string, unknown>) {
  const staff = await s.tx.select({ id: U.id, role: U.adminRole }).from(U).where(and(isNotNull(U.adminRole), eq(U.status, "active")));
  for (const u of staff) if (hasPermission(u.role, perm)) await notifyStoreUser(s, { userId: u.id, storeId, type, data });
}

/** بعد حفظ التعديل: من حفظ المنتج في مفضلته يعرف بتخفيضه أو عودته. مرة كل أسبوع للمنتج مهما تكرر التغيير */
export async function tellFans(productId: string, type: "fav_price" | "fav_stock", now = Date.now()) {
  await withSystem(async (s) => {
    const [p] = await s.tx.select({ title: P.title, storeId: P.storeId, storeName: S.name }).from(P).innerJoin(S, eq(S.id, P.storeId))
      .where(and(eq(P.id, productId), eq(P.status, "active"), eq(P.moderation, "ok"), eq(S.status, "active"), ne(S.moderation, "suspended"), eq(S.planLocked, false)));
    if (!p) return;
    const fans = await s.tx.select({ id: F.userId }).from(F).innerJoin(C, eq(C.userId, F.userId)).where(and(eq(F.productId, productId), eq(C.favAlerts, true))).limit(MAX_FANS);
    if (!fans.length || !await once(s, `${type}:${productId}:${Math.floor(now / (7 * DAY))}`)) return;
    for (const f of fans) await notifyStoreUser(s, { userId: f.id, storeId: p.storeId, type, data: { productId, title: p.title, storeName: p.storeName } });
  });
}

const iso = (t: number) => sql`${new Date(t).toISOString()}::timestamptz`;
const fresh = (kind: string) => sql`NOT EXISTS (SELECT 1 FROM ${T.nudges} WHERE ${T.nudges.key} = ${`${kind}:`} || ${O.id})`;
/** وقت دخول الطلب حالته الحالية */
const since = sql`(SELECT max(e.created_at) FROM store.order_events e WHERE e.order_id = ${O.id} AND e.type = ${O.status})`;
const between = (from: number, to: number) => sql`${since} > ${iso(from)} AND ${since} <= ${iso(to)}`;

/** التذكيرات: مرة واحدة لكل حدث، في ساعات النهار بتوقيت الجزائر، ولا تعود إلى ما مضى عليه زمن طويل */
export async function sweepReminders(now = Date.now()) {
  const hour = (new Date(now).getUTCHours() + 1) % 24;
  if (hour < 9 || hour >= 21) return 0;
  let n = 0;
  const cols = { id: O.id, number: O.number, storeId: O.storeId, userId: O.userId, storeName: O.storeName };
  const run = (kind: string, where: SQL | undefined, to: "customer" | "team") => withSystem(async (s) => {
    const q = s.tx.select(cols).from(O);
    const rows = to === "team" ? await q.where(and(where, fresh(kind))).limit(BATCH)
      : await q.innerJoin(U, and(eq(U.id, O.userId), eq(U.status, "active"))).leftJoin(C, eq(C.userId, O.userId)).where(and(where, fresh(kind), sql`coalesce(${C.reminders}, true)`)).limit(BATCH);
    for (const o of rows) {
      if (!await once(s, `${kind}:${o.id}`)) continue;
      if (to === "team") await notifyTeam(s, o, kind); else await notifyStoreUser(s, { userId: o.userId, storeId: o.storeId, type: kind, data: { orderId: o.id, number: o.number, storeName: o.storeName } });
      n++;
    }
  });
  const online = sql`(${O.paymentMethod} = 'online' AND ${O.paymentStatus} = 'unpaid')`;
  // الزبون: أكمل الدفع قبل أن يُلغى الطلب (بعد 3 ساعات من الشراء)
  await run("pay_ask", and(eq(O.status, "placed"), online, between(now - 2.5 * HOUR, now - 0.75 * HOUR)), "customer");
  // هل وصلك طلبك؟ بعد أقصى مدة أعلنها البائع
  await run("order_ask", and(eq(O.status, "shipped"), sql`${since} > ${iso(now - 60 * DAY)} AND ${since} + make_interval(days => greatest(2, coalesce((${O.shipping} ->> 'maxDays')::int, 4))) <= ${iso(now)}`), "customer");
  // قيّم البائع: بعد يوم من الوصول، ولمن لم يقيّم هذا الطلب
  await run("rate_ask", and(eq(O.status, "delivered"), between(now - 30 * DAY, now - DAY), sql`NOT EXISTS (SELECT 1 FROM store.reviews r WHERE r.user_id = ${O.userId} AND (r.order_id = ${O.id} OR (r.store_id = ${O.storeId} AND r.product_id IS NULL)))`, sql`NOT EXISTS (SELECT 1 FROM store.members m WHERE m.store_id = ${O.storeId} AND m.user_id = ${O.userId})`), "customer");
  // البائع: طلب بلا تأكيد، ثم طلب مؤكد لم يخرج
  await run("order_waiting", and(eq(O.status, "placed"), sql`NOT ${online}`, between(now - 14 * DAY, now - 12 * HOUR)), "team");
  await run("order_to_ship", and(eq(O.status, "confirmed"), between(now - 21 * DAY, now - 2 * DAY)), "team");
  // سلة متروكة: لمن قبل العروض فقط، مرة في الأسبوع
  await withSystem(async (s) => {
    await s.tx.delete(T.nudges).where(sql`${T.nudges.createdAt} < ${iso(Date.now() - 90 * DAY)}`); // أطول من كل المهل أعلاه
    const week = Math.floor(now / (7 * DAY));
    const rows = await s.tx.select({ userId: K.userId, storeId: sql<string>`(array_agg(${K.storeId} ORDER BY ${K.createdAt} DESC))[1]` }).from(K).innerJoin(C, and(eq(C.userId, K.userId), eq(C.marketingOptIn, true))).innerJoin(U, and(eq(U.id, K.userId), eq(U.status, "active")))
      .where(sql`NOT EXISTS (SELECT 1 FROM ${T.nudges} WHERE ${T.nudges.key} = 'cart_left:' || ${K.userId} || ${`:${week}`})`).groupBy(K.userId).having(sql`max(${K.createdAt}) <= ${iso(now - DAY)} AND max(${K.createdAt}) > ${iso(now - 7 * DAY)}`).limit(BATCH);
    for (const r of rows) if (await once(s, `cart_left:${r.userId}:${week}`)) { await notifyStoreUser(s, { userId: r.userId, storeId: r.storeId, type: "cart_left" }); n++; }
  });
  return n;
}
