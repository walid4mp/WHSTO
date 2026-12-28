import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse } from "../lib/validate.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { requirePermission } from "../lib/rbac.js";
import { adminAudit } from "../lib/audit.js";
import { applyTx, getWallet } from "../lib/wallet.js";
import { notify } from "../lib/notify.js";
import { userCard } from "../lib/social.js";
import { notLimited } from "../lib/safety.js";
import { BG_KINDS } from "../lib/profile-perks.js";
import {
  LIMIT_CAPS, PLAN_ICONS, adminGrant, adminRevoke, invalidatePlans, plans, publicPlan, purchasePlan, restorePlan, setAutoRenew, subscriptionState, userHasPlanBenefit, planBenefitsOf,
} from "../lib/plans.js";

const P = schema.subscriptionPlans, S = schema.userSubscriptions, E = schema.subscriptionEvents, D = schema.walletDisputes, WT = schema.walletTransactions, PAY = schema.payments;
const i18n = z.object({ ar: z.string().trim().max(400).optional(), en: z.string().trim().max(400).optional(), fr: z.string().trim().max(400).optional() });
const benefitsSchema = z.object({
  badge: z.boolean().optional(), avatarFrame: z.boolean().optional(), animatedAvatar: z.boolean().optional(),
  backgroundKinds: z.array(z.enum(BG_KINDS)).max(BG_KINDS.length).optional(), searchBoost: z.boolean().optional(), reachBoost: z.boolean().optional(),
  videoLinks: z.boolean().optional(), liveExclusive: z.boolean().optional(), prioritySupport: z.boolean().optional(), advancedAnalytics: z.boolean().optional(),
  video4k: z.boolean().optional(), noWatermark: z.boolean().optional(),
  custom: z.array(i18n).max(10).optional(),
}).strict();
const limitsSchema = z.object({
  storyDurationSec: z.number().int().min(3).max(LIMIT_CAPS.storyDurationSec).optional(), storyStickers: z.number().int().min(0).max(LIMIT_CAPS.storyStickers).optional(),
}).strict();
const planBody = z.object({
  name: i18n, description: i18n.optional(), color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(), icon: z.enum(PLAN_ICONS).optional(),
  priceCoins: z.number().int().min(1).max(10_000_000).nullable().optional(), periodDays: z.number().int().min(1).max(366).optional(),
  benefits: benefitsSchema.optional(), limits: limitsSchema.optional(), renewal: z.enum(["auto", "manual"]).optional(),
  graceDays: z.number().int().min(0).max(30).optional(), notifyDaysBefore: z.number().int().min(0).max(30).optional(),
  googleProductId: z.string().trim().max(100).nullable().optional(), active: z.boolean().optional(), sortOrder: z.number().int().min(0).max(1000).optional(),
});
const DISPUTE_REASONS = ["not_received", "wrong_amount", "unauthorized", "duplicate", "gift_issue", "subscription_issue", "other"] as const;

export default async function subscriptionRoutes(app: FastifyInstance) {
  // ── عامة ──
  /** الباقات المعروضة للشراء + شارات كل الباقات (ليبقى عرض شارة مشترك في باقة أُوقفت لاحقاً) */
  app.get("/subscriptions/plans", async () => {
    const all = await plans();
    return {
      items: all.filter((p) => p.active).map(publicPlan),
      badges: all.map((p) => ({ key: p.key, name: p.name, color: p.color, icon: p.icon, badge: !!p.benefits?.badge })),
    };
  });

  // ── المشترك ──
  app.get("/me/subscription", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const [st, w] = await Promise.all([subscriptionState(uid), getWallet(uid)]);
    return { ...st, coins: w.coins };
  });
  app.post("/subscriptions/purchase", { preHandler: [requireVerified, notLimited], config: { rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ planKey: z.string().min(1).max(32), idempotencyKey: z.string().trim().min(8).max(80).regex(/^[A-Za-z0-9_:-]+$/) }), req.body);
    const uid = me(req).id;
    const [u] = await db.select({ status: schema.users.status }).from(schema.users).where(eq(schema.users.id, uid));
    if (u?.status !== "active") throw forbidden("account_not_active");
    const r = await purchasePlan(uid, b.planKey, b.idempotencyKey);
    return { action: r.action, replay: r.replay, ...(await subscriptionState(uid)) };
  });
  app.post("/subscriptions/renewal", { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (req) => {
    const { autoRenew } = parse(z.object({ autoRenew: z.boolean() }), req.body);
    await setAutoRenew(me(req).id, autoRenew);
    return subscriptionState(me(req).id);
  });
  app.post("/subscriptions/restore", { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => {
    await restorePlan(me(req).id);
    return subscriptionState(me(req).id);
  });

  /** مزايا الفيديو للحساب الحالي: رفع 4K/60 والتنزيل بلا علامة مائية (من الباقة، والمالك يملكها دائماً) */
  app.get("/me/video-perks", { preHandler: requireAuth }, async (req) => {
    const b = (await planBenefitsOf(me(req).id))?.benefits ?? {};
    return { video4k: !!b.video4k, noWatermark: !!b.noWatermark };
  });

  /** إحصائيات متقدمة للحساب (ميزة باقة أو توثيق) — لمنشورات الحساب نفسه فقط */
  app.get("/me/analytics", { preHandler: requireAuth }, async (req) => {
    const { days } = parse(z.object({ days: z.coerce.number().int().refine((d) => d === 7 || d === 30 || d === 90).default(30) }), req.query);
    const uid = me(req).id;
    if (!(await userHasPlanBenefit(uid, "advancedAnalytics"))) throw forbidden("plan_required");
    const since = sql`now() - make_interval(days => ${days})`;
    const [tot] = (await db.execute(sql`SELECT count(*)::int AS posts, coalesce(sum(view_count), 0)::int AS views, coalesce(sum(like_count), 0)::int AS likes,
      coalesce(sum(comment_count), 0)::int AS comments, coalesce(sum(share_count), 0)::int AS shares, coalesce(sum(save_count), 0)::int AS saves, coalesce(sum(repost_count), 0)::int AS reposts
      FROM posts WHERE author_id = ${uid} AND deleted_at IS NULL AND created_at > ${since}`)).rows as Array<Record<string, number>>;
    const [fol] = (await db.execute(sql`SELECT count(*)::int AS gained FROM follows WHERE followee_id = ${uid} AND status = 'accepted' AND created_at > ${since}`)).rows as Array<{ gained: number }>;
    const viewers = (await db.execute(sql`SELECT date_trunc('day', v.created_at)::date AS day, count(*)::int AS views, count(*) FILTER (WHERE v.completed)::int AS completed
      FROM post_views v JOIN posts p ON p.id = v.post_id WHERE p.author_id = ${uid} AND v.created_at > ${since} GROUP BY 1 ORDER BY 1`)).rows;
    const top = (await db.execute(sql`SELECT id, type, left(coalesce(body, ''), 80) AS body, view_count AS views, like_count AS likes, comment_count AS comments, share_count AS shares, created_at AS "createdAt"
      FROM posts WHERE author_id = ${uid} AND deleted_at IS NULL AND created_at > ${since} ORDER BY view_count DESC, like_count DESC LIMIT 5`)).rows;
    const engagement = tot.views > 0 ? Math.round(((tot.likes + tot.comments + tot.shares + tot.saves) / tot.views) * 1000) / 10 : 0;
    return { days, totals: { ...tot, followersGained: fol.gained, engagementRate: engagement }, daily: viewers, top };
  });

  // ── اعتراضات المحفظة (المستخدم) ──
  app.post("/wallet/disputes", { preHandler: [requireVerified, notLimited], config: { rateLimit: { max: 10, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({ paymentId: z.string().uuid().optional(), walletTxId: z.string().uuid().optional(), reason: z.enum(DISPUTE_REASONS), details: z.string().trim().min(10).max(2000) })
      .refine((x) => !!x.paymentId !== !!x.walletTxId, { message: "exactly_one_target" }), req.body);
    const uid = me(req).id;
    if (b.paymentId) { const [p] = await db.select({ id: PAY.id }).from(PAY).where(and(eq(PAY.id, b.paymentId), eq(PAY.userId, uid))); if (!p) throw notFound(); }
    if (b.walletTxId) { const [t] = await db.select({ id: WT.id }).from(WT).where(and(eq(WT.id, b.walletTxId), eq(WT.userId, uid))); if (!t) throw notFound(); }
    const [open] = await db.select({ n: sql<number>`count(*)::int` }).from(D).where(and(eq(D.userId, uid), inArray(D.status, ["open", "reviewing"])));
    if (open.n >= 5) throw badRequest("too_many_open_disputes");
    const [d] = await db.insert(D).values({ userId: uid, paymentId: b.paymentId ?? null, walletTxId: b.walletTxId ?? null, reason: b.reason, details: b.details }).onConflictDoNothing().returning();
    if (!d) throw badRequest("dispute_already_open");
    return { dispute: d };
  });
  app.get("/wallet/disputes", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({ id: D.id, paymentId: D.paymentId, walletTxId: D.walletTxId, reason: D.reason, details: D.details, status: D.status, resolution: D.resolution, adjustCoins: D.adjustCoins, resolvedAt: D.resolvedAt, createdAt: D.createdAt })
      .from(D).where(eq(D.userId, me(req).id)).orderBy(desc(D.createdAt)).limit(100);
    return { items: rows };
  });
  /** تفاصيل حركة واحدة: الحالة والمرجع وما ترتبط به (دفعة، هدية، اشتراك)، واعتراض مفتوح إن وُجد */
  app.get("/wallet/transactions/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const uid = me(req).id;
    const [t] = await db.select().from(WT).where(and(eq(WT.id, id), eq(WT.userId, uid)));
    if (!t) throw notFound();
    let related: Record<string, unknown> | null = null;
    if (t.refType === "payment" && t.refId) {
      const [p] = await db.select({ id: PAY.id, provider: PAY.provider, status: PAY.status, amountCents: PAY.amountCents, currency: PAY.currency, verifiedAt: PAY.verifiedAt, refundedAt: PAY.refundedAt }).from(PAY).where(and(eq(PAY.id, t.refId), eq(PAY.userId, uid)));
      related = p ? { kind: "payment", ...p } : null;
    } else if (t.refType === "plan_subscription" && t.refId) {
      const [s] = await db.select({ id: S.id, planKey: S.planKey, status: S.status, currentPeriodEnd: S.currentPeriodEnd }).from(S).where(and(eq(S.id, t.refId), eq(S.userId, uid)));
      related = s ? { kind: "subscription", ...s } : null;
    } else if ((t.type === "gift_sent" || t.type === "gift_received") && t.refId) {
      const [g] = await db.select({ id: schema.giftTransactions.id, quantity: schema.giftTransactions.quantity, coins: schema.giftTransactions.coinsSpent, gift: schema.gifts.name, icon: schema.gifts.iconUrl, senderId: schema.giftTransactions.senderId, receiverId: schema.giftTransactions.receiverId })
        .from(schema.giftTransactions).innerJoin(schema.gifts, eq(schema.gifts.id, schema.giftTransactions.giftId)).where(eq(schema.giftTransactions.id, t.refId));
      related = g && (g.senderId === uid || g.receiverId === uid) ? { kind: "gift", ...g } : null;
    }
    const [disp] = await db.select({ id: D.id, status: D.status }).from(D).where(and(eq(D.walletTxId, t.id), inArray(D.status, ["open", "reviewing"])));
    const { idempotencyKey, ...rest } = t;
    return { transaction: { ...rest, reference: `TX-${t.id.slice(0, 8).toUpperCase()}`, status: "completed" }, related, openDispute: disp ?? null };
  });

  // ── الإدارة: الباقات ──
  const manage = { preHandler: requirePermission("subscriptions.manage") };
  app.get("/admin/subscriptions/plans", manage, async () => {
    const counts = (await db.execute(sql`SELECT plan_key AS "key", count(*)::int AS n FROM user_subscriptions WHERE status IN ('active', 'grace') GROUP BY 1`)).rows as Array<{ key: string; n: number }>;
    const m = new Map(counts.map((c) => [c.key, c.n]));
    return { items: (await db.select().from(P).orderBy(P.sortOrder, P.key)).map((p) => ({ ...p, subscribers: m.get(p.key) ?? 0 })), caps: LIMIT_CAPS };
  });
  app.post("/admin/subscriptions/plans", manage, async (req) => {
    const b = parse(planBody.extend({ key: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/) }), req.body);
    if (!b.name.ar && !b.name.en && !b.name.fr) throw badRequest("name_required");
    const [p] = await db.insert(P).values({ ...b, description: b.description ?? {} }).onConflictDoNothing().returning();
    if (!p) throw badRequest("plan_exists");
    invalidatePlans();
    await adminAudit(req, "plan.create", "plan", p.key, p);
    return { plan: p };
  });
  app.patch("/admin/subscriptions/plans/:key", manage, async (req) => {
    const { key } = parse(z.object({ key: z.string().max(32) }), req.params);
    const b = parse(planBody.partial(), req.body);
    const [before] = await db.select().from(P).where(eq(P.key, key));
    if (!before) throw notFound("plan_not_found");
    if (key === "free" && b.priceCoins) throw badRequest("free_plan_not_purchasable");
    const [p] = await db.update(P).set({ ...b, updatedAt: new Date() }).where(eq(P.key, key)).returning();
    invalidatePlans();
    await adminAudit(req, "plan.update", "plan", key, b, Object.fromEntries(Object.keys(b).map((k) => [k, (before as Record<string, unknown>)[k]])));
    return { plan: p };
  });
  app.get("/admin/subscriptions", manage, async (req) => {
    const q = parse(z.object({ status: z.enum(["active", "grace", "expired", "canceled"]).optional(), plan: z.string().max(32).optional(), userId: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
    const rows = await db.select({ id: S.id, planKey: S.planKey, provider: S.provider, status: S.status, autoRenew: S.autoRenew, startedAt: S.startedAt, currentPeriodEnd: S.currentPeriodEnd, lastChargeCoins: S.lastChargeCoins, endedAt: S.endedAt, user: userCard })
      .from(S).innerJoin(schema.users, eq(schema.users.id, S.userId))
      .where(and(q.status ? eq(S.status, q.status) : undefined, q.plan ? eq(S.planKey, q.plan) : undefined, q.userId ? eq(S.userId, q.userId) : undefined))
      .orderBy(desc(S.createdAt)).limit(q.limit);
    return { items: rows };
  });
  app.get("/admin/subscriptions/stats", manage, async () => {
    const [r] = (await db.execute(sql`SELECT
      (SELECT count(*)::int FROM user_subscriptions WHERE status = 'active') AS active,
      (SELECT count(*)::int FROM user_subscriptions WHERE status = 'grace') AS grace,
      (SELECT count(*)::int FROM subscription_events WHERE action = 'expire' AND created_at > now() - interval '30 days') AS "expired30",
      (SELECT count(*)::int FROM subscription_events WHERE action IN ('purchase', 'change') AND created_at > now() - interval '30 days') AS "new30",
      (SELECT count(*)::int FROM subscription_events WHERE action = 'renew' AND created_at > now() - interval '30 days') AS "renewed30",
      (SELECT coalesce(sum(coins), 0)::int FROM subscription_events WHERE coins > 0 AND created_at > now() - interval '30 days') AS "coins30"`)).rows as Array<Record<string, number>>;
    return { stats: r };
  });
  app.get("/admin/users/:id/subscription", manage, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const st = await subscriptionState(id);
    const events = await db.select().from(E).where(eq(E.userId, id)).orderBy(desc(E.createdAt)).limit(100);
    return { ...st, history: events };
  });
  app.post("/admin/subscriptions/grant", manage, async (req) => {
    const b = parse(z.object({ userId: z.string().uuid(), planKey: z.string().max(32), days: z.number().int().min(1).max(3650), reason: z.string().trim().min(5).max(500) }), req.body);
    if (b.planKey === "free") throw badRequest("free_plan_not_grantable");
    const [u] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, b.userId));
    if (!u) throw notFound("user_not_found");
    const r = await adminGrant(b.userId, b.planKey, b.days, me(req).id, b.reason);
    await adminAudit(req, `subscription.${r.action}`, "user", b.userId, { plan: b.planKey, days: b.days, reason: b.reason, until: r.sub.currentPeriodEnd });
    return { subscription: r.sub };
  });
  app.post("/admin/subscriptions/revoke", manage, async (req) => {
    const b = parse(z.object({ userId: z.string().uuid(), reason: z.string().trim().min(5).max(500) }), req.body);
    const s = await adminRevoke(b.userId, me(req).id, b.reason);
    await adminAudit(req, "subscription.admin_revoke", "user", b.userId, { plan: s.planKey, reason: b.reason }, { status: s.status, until: s.currentPeriodEnd });
    return { ok: true };
  });

  // ── الإدارة: مراجعة المعاملات وتسوية الاعتراضات ──
  app.get("/admin/finance/transactions", { preHandler: requirePermission("finance.view") }, async (req) => {
    const q = parse(z.object({ userId: z.string().uuid().optional(), type: z.enum(schema.txType.enumValues).optional(), currency: z.enum(["coins", "promo_coins", "diamonds"]).optional(),
      minAbs: z.coerce.number().int().min(1).optional(), days: z.coerce.number().int().min(1).max(365).default(30), limit: z.coerce.number().int().min(1).max(200).default(100) }), req.query);
    const rows = await db.select({ id: WT.id, type: WT.type, currency: WT.currency, amount: WT.amount, balanceAfter: WT.balanceAfter, refType: WT.refType, refId: WT.refId, note: WT.note, createdAt: WT.createdAt, user: userCard })
      .from(WT).innerJoin(schema.users, eq(schema.users.id, WT.userId))
      .where(and(q.userId ? eq(WT.userId, q.userId) : undefined, q.type ? eq(WT.type, q.type) : undefined, q.currency ? eq(WT.currency, q.currency) : undefined,
        q.minAbs ? sql`abs(${WT.amount}) >= ${q.minAbs}` : undefined, gte(WT.createdAt, sql`now() - make_interval(days => ${q.days})`)))
      .orderBy(desc(WT.createdAt)).limit(q.limit);
    return { items: rows };
  });
  app.get("/admin/finance/disputes", { preHandler: requirePermission("finance.view") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["open", "reviewing", "resolved", "rejected"]).optional() }), req.query);
    const rows = await db.select({ dispute: D, user: userCard }).from(D).innerJoin(schema.users, eq(schema.users.id, D.userId))
      .where(q.status ? eq(D.status, q.status) : inArray(D.status, ["open", "reviewing"])).orderBy(D.createdAt).limit(200);
    const txIds = rows.map((r) => r.dispute.walletTxId).filter(Boolean) as string[];
    const payIds = rows.map((r) => r.dispute.paymentId).filter(Boolean) as string[];
    const [txs, pays] = await Promise.all([
      txIds.length ? db.select({ id: WT.id, type: WT.type, currency: WT.currency, amount: WT.amount, createdAt: WT.createdAt, refType: WT.refType }).from(WT).where(inArray(WT.id, txIds)) : [],
      payIds.length ? db.select({ id: PAY.id, provider: PAY.provider, status: PAY.status, amountCents: PAY.amountCents, currency: PAY.currency, coinsCredited: PAY.coinsCredited, createdAt: PAY.createdAt }).from(PAY).where(inArray(PAY.id, payIds)) : [],
    ]);
    const tm = new Map(txs.map((t) => [t.id, t])), pm = new Map(pays.map((p) => [p.id, p]));
    return { items: rows.map((r) => ({ ...r.dispute, user: r.user, transaction: r.dispute.walletTxId ? tm.get(r.dispute.walletTxId) ?? null : null, payment: r.dispute.paymentId ? pm.get(r.dispute.paymentId) ?? null : null })) };
  });
  /** تسوية: قبول (مع تعديل اختياري للرصيد بمفتاح عدم تكرار) أو رفض أو قيد المراجعة — كله في معاملة واحدة ومسجّل */
  app.post("/admin/finance/disputes/:id/resolve", { preHandler: requirePermission("finance.manage") }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const b = parse(z.object({ status: z.enum(["reviewing", "resolved", "rejected"]), resolution: z.string().trim().min(5).max(2000),
      adjustCoins: z.number().int().refine((v) => v !== 0).refine((v) => Math.abs(v) <= 10_000_000).optional() }), req.body);
    if (b.adjustCoins && b.status !== "resolved") throw badRequest("adjust_requires_resolved");
    const out = await db.transaction(async (tx) => {
      const [d] = await tx.select().from(D).where(eq(D.id, id)).for("update");
      if (!d) throw notFound();
      if (d.status === "resolved" || d.status === "rejected") throw badRequest("dispute_closed");
      let adjustTxId: string | null = null;
      if (b.adjustCoins) {
        const r = await applyTx(tx, { userId: d.userId, currency: "coins", amount: b.adjustCoins, type: "admin_adjust", refType: "dispute", refId: d.id, idempotencyKey: `dispute:${d.id}`, note: b.resolution.slice(0, 200), allowFrozen: true });
        adjustTxId = r.tx.id;
      }
      const closed = b.status !== "reviewing";
      const [u] = await tx.update(D).set({ status: b.status, resolution: b.resolution, adjustCoins: b.adjustCoins ?? null, adjustTxId, resolvedBy: closed ? me(req).id : null, resolvedAt: closed ? new Date() : null, updatedAt: new Date() }).where(eq(D.id, id)).returning();
      await adminAudit(req, `dispute.${b.status}`, "user", d.userId, { disputeId: d.id, resolution: b.resolution, adjustCoins: b.adjustCoins ?? null, adjustTxId }, { status: d.status }, tx);
      return u;
    });
    await notify({ userId: out.userId, type: "wallet_dispute", entityType: "dispute", entityId: out.id, data: { status: out.status, adjustCoins: out.adjustCoins } }).catch(() => {});
    return { dispute: out };
  });
}
