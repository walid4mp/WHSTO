import { and, count, eq, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { planDays, type Plan, type PlanFeature } from "@whsto/store-api";
import type { Tx } from "../db/index.js";
import { conflict } from "../lib/errors.js";
import { log, notifyStoreUser, withSystem, type Scope } from "./context.js";
import { getSettings } from "./lib.js";
import { once } from "./notify.js";
import * as T from "./schema.js";

const S = T.stores, L = T.plans, Q = T.planRequests, DAY = 86400_000;
/** من أبلغ عن تحويله قبل النهاية لا يختفي متجره وهو ينتظر رد الإدارة */
const GRACE_DAYS = 3, SOON_DAYS = 3;
export type PlanRow = typeof L.$inferSelect; type StoreRow = typeof S.$inferSelect;
export const planView = (p: PlanRow): Plan => ({ id: p.id, name: p.name, trial: p.trial, days: p.days, price: p.priceMinor === null ? null : { amount: p.priceMinor, currency: p.currency }, maxProducts: p.maxProducts, maxMembers: p.maxMembers, coupons: p.coupons, onlinePay: p.onlinePay, carriers: p.carriers, stats: p.stats });

/** باقة المتجر الآن. null: لم تبدأ الاشتراكات، فلا حد إلا حدود الإدارة العامة */
export async function planOf(tx: Tx, storeId: string): Promise<PlanRow | null> {
  if (!(await getSettings(tx)).subscriptions) return null;
  return (await tx.select({ l: L }).from(S).innerJoin(L, eq(L.id, S.planId)).where(eq(S.id, storeId)))[0]?.l ?? null;
}
export async function hasFeature(tx: Tx, storeId: string, f: PlanFeature) { const p = await planOf(tx, storeId); return !p || p[f]; }
export async function requireFeature(tx: Tx, storeId: string, f: PlanFeature) { if (!await hasFeature(tx, storeId, f)) throw conflict("plan_feature", undefined, { feature: f }); }
/** المؤرشف لا يُحسب، لذا تُفحص إعادته أيضاً */
export const liveProducts = async (tx: Tx, storeId: string) => (await tx.select({ n: count() }).from(T.products).where(and(eq(T.products.storeId, storeId), ne(T.products.status, "archived"))))[0].n;
export async function assertProductRoom(tx: Tx, storeId: string) {
  const p = await planOf(tx, storeId);
  if (p && await liveProducts(tx, storeId) >= p.maxProducts) throw conflict("plan_products", undefined, { max: p.maxProducts });
}

/** لا تبدأ الاشتراكات بلا باقة لها ثمن وطريقة تحويل، وإلا أُغلقت المتاجر بلا سبيل للتجديد */
export async function assertReady(tx: Tx, payInfo: string) {
  if (!payInfo || !(await tx.select({ id: L.id }).from(L).where(and(eq(L.active, true), isNotNull(L.priceMinor))).limit(1)).length) throw conflict("plans_not_ready");
}
const trialPlan = async (tx: Tx) => (await tx.select().from(L).where(eq(L.trial, true)))[0];
/** داخل سياق المنصة: لكل متجر قائم تجربة كاملة تبدأ الآن */
export async function startPlans(s: Scope) {
  const p = await trialPlan(s.tx), until = new Date(Date.now() + p.days * DAY);
  // من اشترك قبل إيقاف سابق لا يُغلق متجره فجأة
  await s.tx.update(S).set({ planUntil: sql`greatest(${S.planUntil}, ${until.toISOString()}::timestamptz)` }).where(and(isNotNull(S.planId), ne(S.status, "closed")));
  for (const x of await s.tx.update(S).set({ planId: p.id, planUntil: until }).where(and(isNull(S.planId), ne(S.status, "closed"))).returning()) await notifyStoreUser(s, { userId: x.ownerId, storeId: x.id, type: "plan_trial", data: { storeName: x.name, until: until.toISOString() } });
}
/** الاشتراك المدفوع يبقى مسجلاً، والتجربة تُمحى فتبدأ من جديد إن أُعيد التشغيل */
export async function stopPlans(s: Scope) {
  await s.tx.update(S).set({ planLocked: false }).where(eq(S.planLocked, true));
  await s.tx.update(S).set({ planId: null, planUntil: null }).where(eq(S.planId, (await trialPlan(s.tx)).id));
}
/** التجربة لأول متجر لصاحبه. ما بعده يُجهَّز كاملاً ولا يظهر للزبائن حتى يشترك */
export async function firstPlan(tx: Tx, storeId: string, first: boolean) {
  const p = await trialPlan(tx);
  await tx.update(S).set({ planId: p.id, planUntil: new Date(Date.now() + (first ? p.days * DAY : 0)), planLocked: !first }).where(eq(S.id, storeId));
}
/** داخل سياق المنصة، والمتجر مقفل. ما بقي من المدة لا يضيع: أيام التجربة تُضاف، والباقة الأخرى تُحوَّل أيامها بقيمتها */
export async function activate(s: Scope, store: StoreRow, plan: PlanRow, months: number) {
  const now = Date.now(), old = store.planId ? (await s.tx.select().from(L).where(eq(L.id, store.planId)))[0] : null;
  const left = store.planUntil && !store.planLocked ? Math.max(0, store.planUntil.getTime() - now) : 0;
  const rate = old && !old.trial && old.id !== plan.id && old.priceMinor && plan.priceMinor ? old.priceMinor / plan.priceMinor : 1;
  const until = new Date(now + Math.floor(left * rate) + planDays(months) * DAY);
  const [row] = await s.tx.update(S).set({ planId: plan.id, planUntil: until, planLocked: false }).where(eq(S.id, store.id)).returning();
  await log(s, store.id, "platform.plan", store.id, { plan: plan.name, until: until.toISOString() });
  await notifyStoreUser(s, { userId: store.ownerId, storeId: store.id, type: "plan_active", data: { storeName: store.name, plan: plan.name, until: until.toISOString() } });
  return row;
}

/** ينبّه قبل النهاية، ثم يخفي المتجر عندها. بياناته وطلباته القائمة تبقى للبائع */
export async function sweepPlans(now = Date.now()) {
  return withSystem(async (s) => {
    if (!(await getSettings(s.tx)).subscriptions) return 0;
    const open = and(eq(S.planLocked, false), ne(S.status, "closed"));
    for (const x of await s.tx.select().from(S).where(and(open, lte(S.planUntil, new Date(now + SOON_DAYS * DAY)), sql`${S.planUntil} > ${new Date(now).toISOString()}::timestamptz`)))
      if (await once(s, `plan_soon:${x.id}:${x.planUntil!.toISOString()}`)) await notifyStoreUser(s, { userId: x.ownerId, storeId: x.id, type: "plan_soon", data: { storeName: x.name, until: x.planUntil!.toISOString() } });
    const waits = sql`(${S.planUntil} > ${new Date(now - GRACE_DAYS * DAY).toISOString()}::timestamptz AND EXISTS (SELECT 1 FROM ${Q} WHERE ${Q.storeId} = ${S.id} AND ${Q.status} = 'pending' AND ${Q.createdAt} < ${S.planUntil}))`;
    const ended = await s.tx.update(S).set({ planLocked: true }).where(and(open, lte(S.planUntil, new Date(now)), sql`NOT ${waits}`)).returning();
    for (const x of ended) await notifyStoreUser(s, { userId: x.ownerId, storeId: x.id, type: "plan_ended", data: { storeName: x.name } });
    return ended.length;
  });
}
