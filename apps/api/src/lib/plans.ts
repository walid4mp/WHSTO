import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../db/index.js";
import type { PlanBenefits, PlanLimits, VerificationBenefits } from "../db/schema.js";
import { applyTx, replayRace } from "./wallet.js";
import { badRequest, notFound } from "./errors.js";
import { notify } from "./notify.js";

/**
 * باقات الاشتراك (Free / Plus / Premium / Creator / باقات خاصة) منفصلة عن التوثيق.
 * - الشراء والتجديد بالعملات فقط داخل معاملة واحدة: قفل الاشتراك والمحفظة، خصم بمفتاح عدم تكرار، ثم التفعيل.
 *   العملات نفسها تُشحن عبر مزودي الدفع المعتمدين (Google Play Billing على Android)، فلا يُفعَّل اشتراك بطلب غير مؤكد.
 * - حالة واحدة فعّالة لكل حساب (active أو grace) يفرضها فهرس جزئي فريد في قاعدة البيانات.
 * - users.plan_key/plan_until نسخة مختصرة لعرض الشارة وفحص المزايا بسرعة؛ تُحدَّث في المعاملة نفسها.
 * - كل تغيير يُكتب في subscription_events.
 */
const P = schema.subscriptionPlans, S = schema.userSubscriptions, E = schema.subscriptionEvents, U = schema.users;
export type Plan = typeof P.$inferSelect;
export type Sub = typeof S.$inferSelect;

/** سقوف الخادم لحدود الاستخدام (ما يكتبه المدير لا يتجاوزها)، والقيم الافتراضية للحسابات بلا باقة */
export const LIMIT_CAPS = { storyDurationSec: 60, storyStickers: 20 } as const;
export const LIMIT_DEFAULTS = { storyDurationSec: 15, storyStickers: 10 } as const;
export const PLAN_ICONS = ["star", "crown", "diamond", "flame", "rocket", "bolt", "heart", "shield"] as const;
const DAY = 86400_000;

let cache: { at: number; rows: Plan[] } | null = null;
export async function plans(): Promise<Plan[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.rows;
  const rows = await db.select().from(P).orderBy(asc(P.sortOrder), asc(P.key));
  cache = { at: Date.now(), rows };
  return rows;
}
export const invalidatePlans = () => { cache = null; };
export async function plan(key: string | null | undefined) { return key ? (await plans()).find((p) => p.key === key) ?? null : null; }
export const purchasable = (p: Plan) => p.active && (p.priceCoins ?? 0) > 0;

export function publicPlan(p: Plan) {
  return {
    key: p.key, name: p.name, description: p.description, color: p.color, icon: p.icon, priceCoins: p.priceCoins, periodDays: p.periodDays,
    benefits: p.benefits, limits: clampLimits(p.limits), renewal: p.renewal, graceDays: p.graceDays, active: p.active, purchasable: purchasable(p),
  };
}
export function clampLimits(l: PlanLimits | null | undefined): Required<PlanLimits> {
  const c = (v: number | undefined, d: number, max: number) => Math.max(d, Math.min(max, Math.floor(v ?? d)));
  return { storyDurationSec: c(l?.storyDurationSec, LIMIT_DEFAULTS.storyDurationSec, LIMIT_CAPS.storyDurationSec), storyStickers: c(l?.storyStickers, LIMIT_DEFAULTS.storyStickers, LIMIT_CAPS.storyStickers) };
}

/** الباقة الفعّالة الآن لحساب (من النسخة المختصرة في users)؛ الباقة المعطّلة تبقى لمشتركيها حتى نهاية مدتهم */
export async function activePlanOf(userId: string): Promise<{ plan: Plan; until: Date } | null> {
  const [u] = await db.select({ k: U.planKey, until: U.planUntil }).from(U).where(eq(U.id, userId));
  if (!u?.k || !u.until || u.until <= new Date()) return null;
  const p = await plan(u.k);
  return p ? { plan: p, until: u.until } : null;
}
/**
 * صاحب المنصة (المدير الأعلى super_admin) يملك كل مزايا الاشتراك دائماً دون شراء باقة،
 * حتى يجرّب كل ميزة بنفسه. لا يُمنح هذا لأي دور إداري آخر.
 */
const ALL_BENEFITS: PlanBenefits = {
  badge: true, avatarFrame: true, animatedAvatar: true, backgroundKinds: ["gradient", "light", "seasonal", "tier", "video", "animated_image"],
  searchBoost: true, reachBoost: true, videoLinks: true, liveExclusive: true, prioritySupport: true, advancedAnalytics: true, video4k: true, noWatermark: true,
};
const FOREVER = new Date("2999-12-31T00:00:00Z");
export async function isOwner(userId: string) {
  const [u] = await db.select({ r: U.adminRole }).from(U).where(eq(U.id, userId));
  return u?.r === "super_admin";
}
export async function planBenefitsOf(userId: string): Promise<{ benefits: PlanBenefits; until: Date } | null> {
  if (await isOwner(userId)) return { benefits: ALL_BENEFITS, until: FOREVER };
  const a = await activePlanOf(userId);
  return a ? { benefits: a.plan.benefits ?? {}, until: a.until } : null;
}
export async function userHasPlanBenefit(userId: string, b: keyof PlanBenefits) { return Boolean((await planBenefitsOf(userId))?.benefits[b]); }
export async function limitsFor(userId: string) { return (await isOwner(userId)) ? { ...LIMIT_CAPS } : clampLimits((await activePlanOf(userId))?.plan.limits); }
/** شرط SQL: الحساب يملك ميزة من باقته الفعّالة الآن */
export const planBenefitSql = (userIdCol: unknown, benefit: keyof VerificationBenefits) => sql`(EXISTS (SELECT 1 FROM users pu JOIN subscription_plans sp ON sp.key = pu.plan_key
  WHERE pu.id = ${userIdCol} AND pu.plan_until > now() AND (sp.benefits->>${benefit})::boolean IS TRUE)
  OR EXISTS (SELECT 1 FROM users ou WHERE ou.id = ${userIdCol} AND ou.admin_role = 'super_admin'))`;

async function liveSub(tx: Tx, userId: string) {
  const [s] = await tx.select().from(S).where(and(eq(S.userId, userId), inArray(S.status, ["active", "grace"]))).for("update");
  return s ?? null;
}
async function mirror(tx: Tx, userId: string, planKey: string | null, until: Date | null) {
  await tx.update(U).set({ planKey, planUntil: until }).where(eq(U.id, userId));
}
async function log(tx: Tx, e: typeof E.$inferInsert) { await tx.insert(E).values(e); }

/**
 * شراء باقة أو تجديدها مبكراً أو الانتقال إلى باقة أخرى بالعملات.
 * - الباقة نفسها: تمتد المدة من نهاية المدة الحالية (لا تضيع أيام).
 * - باقة أخرى: قيمة الأيام المتبقية تُحوَّل إلى أيام في الباقة الجديدة بنسبة السعر اليومي.
 * - إعادة الطلب بالمفتاح نفسه لا تخصم مرة ثانية.
 */
export async function purchasePlan(userId: string, planKey: string, idempotencyKey: string) {
  const p = await plan(planKey);
  if (!p || !purchasable(p)) throw badRequest("plan_not_purchasable");
  const price = p.priceCoins!;
  // طلبان متزامنان بالمفتاح نفسه: أحدهما يصطدم بالفهرس الفريد، فيُعاد مرة ليجد الحركة الأولى ويعيدها دون خصم
  const run = () => db.transaction(async (tx) => {
    const key = `plan:${idempotencyKey}`;
    const [prev] = await tx.select({ id: schema.walletTransactions.id, refId: schema.walletTransactions.refId }).from(schema.walletTransactions)
      .where(and(eq(schema.walletTransactions.userId, userId), eq(schema.walletTransactions.type, "subscription_spend"), eq(schema.walletTransactions.idempotencyKey, key)));
    if (prev) { const [s] = await tx.select().from(S).where(eq(S.id, prev.refId!)); return { sub: s, replay: true, action: "replay" as const }; }
    const cur = await liveSub(tx, userId);
    const now = new Date();
    let sub: Sub; let action: "purchase" | "renew" | "change";
    if (cur && cur.planKey === p.key) {
      action = "renew";
      const base = cur.status === "active" && cur.currentPeriodEnd > now ? cur.currentPeriodEnd : now;
      const end = new Date(base.getTime() + p.periodDays * DAY);
      const { tx: wt, replay: raced } = await applyTx(tx, { userId, currency: "coins", amount: -price, type: "subscription_spend", refType: "plan_subscription", refId: cur.id, idempotencyKey: key, note: p.key });
      if (raced) throw replayRace();
      [sub] = await tx.update(S).set({ status: "active", currentPeriodEnd: end, lastChargeCoins: price, notifiedAt: null, autoRenew: p.renewal === "auto" ? cur.autoRenew : false, updatedAt: now }).where(eq(S.id, cur.id)).returning();
      await log(tx, { subscriptionId: sub.id, userId, planKey: p.key, action, coins: price, walletTxId: wt.id, periodEnd: end });
    } else {
      action = cur ? "change" : "purchase";
      let creditMs = 0;
      if (cur && cur.status === "active" && cur.currentPeriodEnd > now) {
        const old = await plan(cur.planKey);
        const oldDaily = cur.lastChargeCoins > 0 && old ? cur.lastChargeCoins / old.periodDays : 0;
        const newDaily = price / p.periodDays;
        if (oldDaily > 0) creditMs = Math.floor((cur.currentPeriodEnd.getTime() - now.getTime()) * (oldDaily / newDaily));
      }
      if (cur) {
        await tx.update(S).set({ status: "canceled", endedAt: now, updatedAt: now }).where(eq(S.id, cur.id));
        await log(tx, { subscriptionId: cur.id, userId, planKey: cur.planKey, action: "change", reason: `to:${p.key}` });
      }
      const id = crypto.randomUUID();
      const end = new Date(now.getTime() + p.periodDays * DAY + creditMs);
      const { tx: wt, replay: raced } = await applyTx(tx, { userId, currency: "coins", amount: -price, type: "subscription_spend", refType: "plan_subscription", refId: id, idempotencyKey: key, note: p.key });
      if (raced) throw replayRace();
      [sub] = await tx.insert(S).values({ id, userId, planKey: p.key, provider: "coins", status: "active", autoRenew: p.renewal === "auto", currentPeriodEnd: end, lastChargeCoins: price }).returning();
      await log(tx, { subscriptionId: id, userId, planKey: p.key, action, coins: price, walletTxId: wt.id, periodEnd: end, reason: creditMs ? `credit_days:${Math.round(creditMs / DAY)}` : null });
    }
    await mirror(tx, userId, sub.planKey, sub.currentPeriodEnd);
    return { sub, replay: false, action };
  });
  const isUnique = (e: unknown) => ((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) === "23505";
  // ورفض الرصيد في الطلب المكرر (الأول خصم قبله) يُعامل كتكرار ما دامت حركة المفتاح موجودة
  const settled = async () => (await db.select({ id: schema.walletTransactions.id }).from(schema.walletTransactions)
    .where(and(eq(schema.walletTransactions.userId, userId), eq(schema.walletTransactions.type, "subscription_spend"), eq(schema.walletTransactions.idempotencyKey, `plan:${idempotencyKey}`)))).length > 0;
  const out = await run().catch(async (e) => (isUnique(e) || (await settled()) ? run() : Promise.reject(e)));
  if (!out.replay) {
    await notify({ userId, type: "plan_sub", entityType: "subscription", entityId: out.sub.id, data: { action: out.action, plan: p.key, until: out.sub.currentPeriodEnd } }).catch(() => {});
    if (out.action === "change") await enforceAfter(userId);
  }
  return out;
}

/** إيقاف التجديد التلقائي (تبقى المزايا حتى نهاية المدة) أو استئنافه */
export async function setAutoRenew(userId: string, autoRenew: boolean) {
  return db.transaction(async (tx) => {
    const cur = await liveSub(tx, userId);
    if (!cur) throw notFound("subscription_not_found");
    const p = await plan(cur.planKey);
    if (autoRenew && (cur.provider !== "coins" || !p || p.renewal !== "auto" || !purchasable(p))) throw badRequest("renewal_not_available");
    if (cur.autoRenew === autoRenew) return cur;
    const [s] = await tx.update(S).set({ autoRenew, updatedAt: new Date() }).where(eq(S.id, cur.id)).returning();
    await log(tx, { subscriptionId: cur.id, userId, planKey: cur.planKey, action: autoRenew ? "resume" : "cancel_renewal", periodEnd: cur.currentPeriodEnd });
    return s;
  });
}

/** استعادة الاشتراك: يعيد بناء الحالة المعروضة من سجلات الخادم (بعد إعادة التثبيت أو تعارض الحالة) */
export async function restorePlan(userId: string) {
  return db.transaction(async (tx) => {
    const cur = await liveSub(tx, userId);
    const now = new Date();
    if (!cur) { await mirror(tx, userId, null, null); return null; }
    const p = await plan(cur.planKey);
    const until = cur.status === "grace" ? new Date(cur.currentPeriodEnd.getTime() + (p?.graceDays ?? 0) * DAY) : cur.currentPeriodEnd;
    await mirror(tx, userId, until > now ? cur.planKey : null, until > now ? until : null);
    await log(tx, { subscriptionId: cur.id, userId, planKey: cur.planKey, action: "restore", periodEnd: until });
    return cur;
  });
}

/** منح من الإدارة (بلا خصم) أو تمديد: الأيام تُضاف إلى نهاية المدة إن كانت الباقة نفسها */
export async function adminGrant(userId: string, planKey: string, days: number, actorId: string, reason: string) {
  const p = await plan(planKey);
  if (!p) throw notFound("plan_not_found");
  const out = await db.transaction(async (tx) => {
    const cur = await liveSub(tx, userId);
    const now = new Date();
    if (cur && cur.planKey === p.key) {
      const base = cur.currentPeriodEnd > now ? cur.currentPeriodEnd : now;
      const end = new Date(base.getTime() + days * DAY);
      const [s] = await tx.update(S).set({ status: "active", currentPeriodEnd: end, notifiedAt: null, updatedAt: now }).where(eq(S.id, cur.id)).returning();
      await log(tx, { subscriptionId: s.id, userId, planKey: p.key, action: "admin_extend", periodEnd: end, actorId, reason });
      await mirror(tx, userId, p.key, end);
      return { sub: s, action: "admin_extend" };
    }
    if (cur) {
      await tx.update(S).set({ status: "canceled", endedAt: now, updatedAt: now }).where(eq(S.id, cur.id));
      await log(tx, { subscriptionId: cur.id, userId, planKey: cur.planKey, action: "admin_revoke", actorId, reason: `replaced:${p.key}` });
    }
    const end = new Date(now.getTime() + days * DAY);
    const [s] = await tx.insert(S).values({ userId, planKey: p.key, provider: "admin", status: "active", autoRenew: false, currentPeriodEnd: end }).returning();
    await log(tx, { subscriptionId: s.id, userId, planKey: p.key, action: "admin_grant", periodEnd: end, actorId, reason });
    await mirror(tx, userId, p.key, end);
    return { sub: s, action: "admin_grant" };
  });
  await notify({ userId, type: "plan_sub", entityType: "subscription", entityId: out.sub.id, data: { action: out.action, plan: p.key, until: out.sub.currentPeriodEnd } }).catch(() => {});
  await enforceAfter(userId);
  return out;
}

/** سحب من الإدارة: ينتهي فوراً بلا استرداد تلقائي (الاسترداد قرار منفصل عبر تسوية المحفظة) */
export async function adminRevoke(userId: string, actorId: string, reason: string) {
  const out = await db.transaction(async (tx) => {
    const cur = await liveSub(tx, userId);
    if (!cur) throw notFound("subscription_not_found");
    await tx.update(S).set({ status: "canceled", endedAt: new Date(), autoRenew: false, updatedAt: new Date() }).where(eq(S.id, cur.id));
    await log(tx, { subscriptionId: cur.id, userId, planKey: cur.planKey, action: "admin_revoke", actorId, reason });
    await mirror(tx, userId, null, null);
    return cur;
  });
  await notify({ userId, type: "plan_sub", entityType: "subscription", entityId: out.id, data: { action: "admin_revoke", plan: out.planKey } }).catch(() => {});
  await enforceAfter(userId);
  return out;
}

async function enforceAfter(userId: string) {
  const { enforceDecor } = await import("./profile-perks.js");
  await enforceDecor(userId).catch(() => {});
}

/** محاولة تجديد واحدة بالعملات داخل معاملة؛ المفتاح مرتبط بنهاية المدة فلا يتكرر الخصم للمدة نفسها */
async function tryRenew(tx: Tx, s: Sub, p: Plan) {
  const now = new Date();
  const key = `plan-renew:${s.id}:${s.currentPeriodEnd.toISOString()}`;
  try {
    await tx.execute(sql`SAVEPOINT renew`);
    const { tx: wt } = await applyTx(tx, { userId: s.userId, currency: "coins", amount: -p.priceCoins!, type: "subscription_spend", refType: "plan_subscription", refId: s.id, idempotencyKey: key, note: p.key });
    await tx.execute(sql`RELEASE SAVEPOINT renew`);
    // من نهاية المدة السابقة إن جُدِّد في وقته، ومن الآن إن جُدِّد في فترة السماح
    const base = s.status === "active" && s.currentPeriodEnd > new Date(now.getTime() - DAY) ? s.currentPeriodEnd : now;
    const end = new Date(base.getTime() + p.periodDays * DAY);
    await tx.update(S).set({ status: "active", currentPeriodEnd: end, lastChargeCoins: p.priceCoins!, notifiedAt: null, updatedAt: now }).where(eq(S.id, s.id));
    await log(tx, { subscriptionId: s.id, userId: s.userId, planKey: p.key, action: "renew", coins: p.priceCoins!, walletTxId: wt.id, periodEnd: end });
    await mirror(tx, s.userId, p.key, end);
    return { ok: true as const, end };
  } catch (e) {
    await tx.execute(sql`ROLLBACK TO SAVEPOINT renew`);
    const code = (e as { code?: string }).code;
    if (code === "insufficient_funds" || code === "wallet_frozen") return { ok: false as const, reason: code };
    throw e;
  }
}

/**
 * المهمة الدورية: إشعار قبل الانتهاء، التجديد التلقائي، فترة السماح عند نقص الرصيد، ثم الانتهاء.
 * كل اشتراك يُعالَج في معاملته مع قفل صفه، فتشغيل المهمة مرتين معاً لا يخصم مرتين.
 */
export async function sweepSubscriptions() {
  const now = new Date();
  let n = 0;
  // 1) إشعار قبل الانتهاء (مرة واحدة لكل مدة)
  const soon = (await db.execute(sql`SELECT s.id, s.user_id AS "userId", s.plan_key AS "planKey", s.current_period_end AS "end", s.auto_renew AS "autoRenew"
    FROM user_subscriptions s JOIN subscription_plans p ON p.key = s.plan_key
    WHERE s.status = 'active' AND s.notified_at IS NULL AND s.current_period_end > now()
      AND s.current_period_end <= now() + make_interval(days => p.notify_days_before) LIMIT 500`)).rows as Array<{ id: string; userId: string; planKey: string; end: string; autoRenew: boolean }>;
  for (const r of soon) {
    const [u] = await db.update(S).set({ notifiedAt: now }).where(and(eq(S.id, r.id), isNull(S.notifiedAt))).returning({ id: S.id });
    if (u) { n++; await notify({ userId: r.userId, type: "plan_sub", entityType: "subscription", entityId: r.id, data: { action: "expiring", plan: r.planKey, until: r.end, autoRenew: r.autoRenew } }).catch(() => {}); }
  }
  // 2) المستحقة: تجديد أو سماح أو انتهاء
  const due = await db.select({ id: S.id }).from(S).where(and(inArray(S.status, ["active", "grace"]), lte(S.currentPeriodEnd, now))).orderBy(asc(S.currentPeriodEnd)).limit(500);
  for (const { id } of due) {
    const res = await db.transaction(async (tx) => {
      const [s] = await tx.select().from(S).where(eq(S.id, id)).for("update");
      if (!s || !["active", "grace"].includes(s.status) || s.currentPeriodEnd > new Date()) return null;
      const p = await plan(s.planKey);
      const canRenew = s.autoRenew && s.provider === "coins" && !!p && purchasable(p) && p.renewal === "auto";
      if (canRenew) {
        const r = await tryRenew(tx, s, p!);
        if (r.ok) return { kind: "renew" as const, s, until: r.end };
      }
      const graceEnd = new Date(s.currentPeriodEnd.getTime() + (p?.graceDays ?? 0) * DAY);
      if (canRenew && graceEnd > new Date()) {
        if (s.status === "grace") return null; // ما زال في فترة السماح؛ تُعاد المحاولة في الدورة التالية
        await tx.update(S).set({ status: "grace", updatedAt: new Date() }).where(eq(S.id, s.id));
        await log(tx, { subscriptionId: s.id, userId: s.userId, planKey: s.planKey, action: "renew_failed", periodEnd: graceEnd, reason: "insufficient_funds" });
        await mirror(tx, s.userId, s.planKey, graceEnd);
        return { kind: "grace" as const, s, until: graceEnd };
      }
      await tx.update(S).set({ status: "expired", endedAt: new Date(), updatedAt: new Date() }).where(eq(S.id, s.id));
      await log(tx, { subscriptionId: s.id, userId: s.userId, planKey: s.planKey, action: "expire", periodEnd: s.currentPeriodEnd });
      await tx.update(U).set({ planKey: null, planUntil: null }).where(and(eq(U.id, s.userId), eq(U.planKey, s.planKey)));
      return { kind: "expire" as const, s, until: null };
    });
    if (!res) continue;
    n++;
    await notify({ userId: res.s.userId, type: "plan_sub", entityType: "subscription", entityId: res.s.id, data: { action: res.kind === "renew" ? "renewed" : res.kind === "grace" ? "renew_failed" : "expired", plan: res.s.planKey, until: res.until } }).catch(() => {});
    if (res.kind === "expire") await enforceAfter(res.s.userId);
  }
  // 3) نسخة مختصرة متأخرة (أمان إضافي): من انتهت مدته في users ولا اشتراك فعّال له
  await db.execute(sql`UPDATE users SET plan_key = NULL, plan_until = NULL WHERE plan_key IS NOT NULL AND plan_until <= now()
    AND NOT EXISTS (SELECT 1 FROM user_subscriptions s WHERE s.user_id = users.id AND s.status IN ('active', 'grace') AND s.current_period_end > now())`);
  return n;
}

export async function subscriptionState(userId: string) {
  const [[cur], events] = await Promise.all([
    db.select().from(S).where(and(eq(S.userId, userId), inArray(S.status, ["active", "grace"]))),
    db.select().from(E).where(eq(E.userId, userId)).orderBy(desc(E.createdAt)).limit(50),
  ]);
  const p = cur ? await plan(cur.planKey) : null;
  return {
    subscription: cur ? { id: cur.id, planKey: cur.planKey, provider: cur.provider, status: cur.status, autoRenew: cur.autoRenew, startedAt: cur.startedAt, currentPeriodEnd: cur.currentPeriodEnd,
      graceUntil: cur.status === "grace" ? new Date(cur.currentPeriodEnd.getTime() + (p?.graceDays ?? 0) * DAY) : null, plan: p ? publicPlan(p) : null } : null,
    limits: clampLimits(cur && p ? p.limits : null),
    history: events.map(({ actorId, walletTxId, ...e }) => ({ ...e, reason: e.action.startsWith("admin") ? null : e.reason, walletTxId })),
  };
}

/** الباقات الافتراضية تُنشأ معطّلة: الأسعار والتفعيل قرار المدير، ولا تُعدَّل إن كانت موجودة */
export async function seedPlans() {
  const rows: Array<typeof P.$inferInsert> = [
    { key: "free", sortOrder: 0, color: "#64748B", icon: "star", active: true, priceCoins: null,
      name: { ar: "مجاني", en: "Free", fr: "Gratuit" }, description: { ar: "كل ميزات WHSTO الأساسية.", en: "All core WHSTO features.", fr: "Toutes les fonctions essentielles de WHSTO." } },
    { key: "plus", sortOrder: 1, color: "#7C3AED", icon: "star", priceCoins: 300, periodDays: 30,
      name: { ar: "WHSTO Plus", en: "WHSTO Plus", fr: "WHSTO Plus" }, description: { ar: "شارة الاشتراك وإطار للصورة وقصص أطول.", en: "Subscriber badge, avatar frame and longer stories.", fr: "Badge d’abonné, cadre de photo et stories plus longues." },
      benefits: { badge: true, avatarFrame: true, video4k: true, noWatermark: true }, limits: { storyDurationSec: 30, storyStickers: 15 } },
    { key: "premium", sortOrder: 2, color: "#F5B301", icon: "crown", priceCoins: 800, periodDays: 30,
      name: { ar: "WHSTO Premium", en: "WHSTO Premium", fr: "WHSTO Premium" }, description: { ar: "كل مزايا Plus مع صورة متحركة وخلفيات حصرية وإحصائيات متقدمة.", en: "Everything in Plus, plus an animated avatar, exclusive backgrounds and advanced stats.", fr: "Tout Plus, avec photo animée, fonds exclusifs et statistiques avancées." },
      benefits: { badge: true, avatarFrame: true, animatedAvatar: true, backgroundKinds: ["gradient", "light", "animated_image"], advancedAnalytics: true, searchBoost: true, video4k: true, noWatermark: true }, limits: { storyDurationSec: 60, storyStickers: 20 } },
    { key: "creator", sortOrder: 3, color: "#EC4899", icon: "flame", priceCoins: 1200, periodDays: 30,
      name: { ar: "WHSTO Creator", en: "WHSTO Creator", fr: "WHSTO Creator" }, description: { ar: "لصنّاع المحتوى: انتشار أوسع، روابط في الفيديو، إحصائيات متقدمة ودعم بأولوية.", en: "For creators: wider reach, video links, advanced stats and priority support.", fr: "Pour les créateurs : portée élargie, liens vidéo, statistiques avancées et support prioritaire." },
      benefits: { badge: true, avatarFrame: true, animatedAvatar: true, backgroundKinds: ["gradient", "light", "animated_image"], advancedAnalytics: true, reachBoost: true, videoLinks: true, prioritySupport: true, liveExclusive: true, video4k: true, noWatermark: true }, limits: { storyDurationSec: 60, storyStickers: 20 } },
  ];
  await db.insert(P).values(rows).onConflictDoNothing();
  // ميزتا 4K والتنزيل بلا علامة مائية تُضافان مرة واحدة للباقات المدفوعة الموجودة؛ إن غيّرها المدير بعدها يبقى قراره
  await db.update(P).set({ benefits: sql`${P.benefits} || '{"video4k": true, "noWatermark": true}'::jsonb` })
    .where(and(sql`${P.key} <> 'free'`, sql`${P.benefits} -> 'noWatermark' IS NULL`, sql`${P.benefits} -> 'video4k' IS NULL`));
  invalidatePlans();
}
