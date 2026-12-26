import { webUrl } from "../lib/site.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { getSetting } from "../lib/identity.js";
import { audit } from "../lib/audit.js";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { applyTx, coinsToDiamonds, getWallet } from "../lib/wallet.js";
import { notify } from "../lib/notify.js";

const CP = schema.creatorProfiles, CS = schema.creatorSubscriptions;

/** شروط الأهلية الافتراضية — تعدّلها الإدارة من لوحة التحكم (site_settings: creator.rules) دون تعديل الكود */
export const CREATOR_RULE_DEFAULTS = {
  autoApprove: false,
  minFollowers: { enabled: true, value: 100 },
  minViews: { enabled: false, value: 1000 },
  minMonthlyViews: { enabled: true, value: 1000 }, // مشاهدون فريدون لمنشوراته خلال آخر 30 يوماً
  minAccountAgeDays: { enabled: true, value: 30 },
  minPosts: { enabled: true, value: 5 },
  minRecentPosts: { enabled: false, value: 3 }, // نشاط الحساب: منشورات آخر 30 يوماً
  verifiedContact: { enabled: true },
  goodStanding: { enabled: true }, // الالتزام بسياسات WHSTO: لا مخالفات مثبتة خلال 90 يوماً
  countries: { enabled: false, value: [] as string[] },
  extra: { enabled: false, text: "" }, // شرط إضافي نصي يُعرض للمتقدم ويُراجع يدوياً
};
export type CreatorRules = typeof CREATOR_RULE_DEFAULTS;
export const creatorRules = () => getSetting<CreatorRules>("creator.rules", CREATOR_RULE_DEFAULTS);
/** للتوافق مع الشيفرة القديمة */
export const CREATOR_CRITERIA = { minFollowers: 100, minAccountAgeDays: 30, minPosts: 5, requireVerifiedContact: true, maxOpenViolations: 0 };

export async function eligibility(uid: string, rules?: CreatorRules) {
  const r = rules ?? await creatorRules();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, uid));
  const ageDays = Math.floor((Date.now() - u.createdAt.getTime()) / 86400_000);
  const [st] = (await db.execute(sql`SELECT
      (SELECT count(*)::int FROM reports WHERE target_type = 'user' AND target_id = ${uid} AND status = 'actioned' AND created_at > now() - interval '90 days') AS violations,
      (SELECT COALESCE(sum(view_count), 0)::bigint FROM posts WHERE author_id = ${uid} AND status = 'published' AND deleted_at IS NULL) AS views,
      (SELECT count(*)::int FROM posts WHERE author_id = ${uid} AND status = 'published' AND deleted_at IS NULL AND created_at > now() - interval '30 days') AS recent,
      (SELECT count(*)::int FROM post_views v JOIN posts p ON p.id = v.post_id WHERE p.author_id = ${uid} AND v.user_id <> ${uid} AND p.status = 'published' AND p.deleted_at IS NULL AND v.created_at > now() - interval '30 days') AS monthly`)).rows as Array<{ violations: number; views: string; recent: number; monthly: number }>;
  const views = Number(st.views);
  const checks: Record<string, { value: unknown; required: unknown; ok: boolean }> = {};
  if (r.minFollowers.enabled) checks.followers = { value: u.followerCount, required: r.minFollowers.value, ok: u.followerCount >= r.minFollowers.value };
  if (r.minViews.enabled) checks.views = { value: views, required: r.minViews.value, ok: views >= r.minViews.value };
  if (r.minMonthlyViews.enabled) checks.monthlyViews = { value: st.monthly, required: r.minMonthlyViews.value, ok: st.monthly >= r.minMonthlyViews.value };
  if (r.minAccountAgeDays.enabled) checks.accountAgeDays = { value: ageDays, required: r.minAccountAgeDays.value, ok: ageDays >= r.minAccountAgeDays.value };
  if (r.minPosts.enabled) checks.posts = { value: u.postCount, required: r.minPosts.value, ok: u.postCount >= r.minPosts.value };
  if (r.minRecentPosts.enabled) checks.recentPosts = { value: st.recent, required: r.minRecentPosts.value, ok: st.recent >= r.minRecentPosts.value };
  if (r.verifiedContact.enabled) checks.verifiedContact = { value: !!(u.emailVerifiedAt || u.phoneVerifiedAt), required: true, ok: !!(u.emailVerifiedAt || u.phoneVerifiedAt) };
  if (r.goodStanding.enabled) checks.goodStanding = { value: st.violations, required: 0, ok: st.violations === 0 && u.status === "active" };
  if (r.countries.enabled && r.countries.value.length) checks.country = { value: u.country, required: r.countries.value, ok: !!u.country && r.countries.value.includes(u.country) };
  return {
    eligible: Object.values(checks).every((c) => c.ok), checks,
    stats: { followers: u.followerCount, views, monthlyViews: st.monthly, posts: u.postCount, accountAgeDays: ageDays, country: u.country },
    autoApprove: r.autoApprove, extra: r.extra.enabled ? r.extra.text : null,
  };
}

/** هل الحساب مبدع معتمد وفعّال الآن */
export async function isActiveCreator(uid: string) {
  const [c] = await db.select({ s: CP.status }).from(CP).where(eq(CP.userId, uid));
  return c?.s === "active";
}

const CA = schema.creatorApplications;
const OPEN = ["new", "in_review", "needs_info"];

export default async function creatorRoutes(app: FastifyInstance) {
  app.get("/creator/eligibility", { preHandler: requireAuth }, async (req) => eligibility(me(req).id));

  /** حالتي في الاستوديو: آخر طلب والعضوية إن وجدت */
  app.get("/creator/application", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const [application] = await db.select().from(CA).where(eq(CA.userId, uid)).orderBy(desc(CA.createdAt)).limit(1);
    const [membership] = await db.select().from(CP).where(eq(CP.userId, uid));
    return { application: application ?? null, membership: membership ?? null };
  });

  app.post("/creator/apply", { preHandler: requireVerified, config: { rateLimit: { max: 10, timeWindow: "1 day" } } }, async (req) => {
    const uid = me(req).id;
    const b = parse(z.object({
      category: z.string().trim().min(2).max(40),
      displayName: z.string().trim().min(1).max(64).optional(),
      profileUrl: z.string().trim().url().max(300).optional(),
      activity: z.string().trim().min(10).max(1000).optional(),
      description: z.string().trim().min(10).max(600).optional(),
      acceptTerms: z.literal(true).optional(),
    }), req.body);
    const legacy = !b.activity; // إصدار تطبيق قديم يرسل الفئة فقط
    if (!legacy && !b.acceptTerms) throw badRequest("terms_required");
    const [cp] = await db.select().from(CP).where(eq(CP.userId, uid));
    if (cp?.status === "active") throw conflict("already_creator");
    if (cp?.status === "suspended" || cp?.status === "revoked") throw forbidden("creator_membership_" + cp.status);
    const [open] = await db.select({ id: CA.id }).from(CA).where(and(eq(CA.userId, uid), inArray(CA.status, OPEN)));
    if (open) throw conflict("application_pending");
    const rules = await creatorRules();
    const e = await eligibility(uid, rules);
    if (!e.eligible) throw forbidden("not_eligible", JSON.stringify(e.checks));
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, uid));
    const auto = rules.autoApprove;
    const result = await db.transaction(async (tx) => {
      const [a] = await tx.insert(CA).values({
        userId: uid, displayName: b.displayName ?? u.displayName, country: u.country, category: b.category,
        profileUrl: b.profileUrl ?? webUrl(`/u/${u.username}`), activity: b.activity ?? b.category, description: b.description ?? "",
        followerCount: u.followerCount, viewCount: e.stats.views, acceptedTerms: !!b.acceptTerms || legacy,
        eligibility: e as unknown as Record<string, unknown>, status: auto ? "approved" : "new", autoDecided: auto, decidedAt: auto ? new Date() : null,
      }).returning();
      let creator = null;
      if (auto) {
        // قرار القبول يُسجَّل أولاً في الطلب ثم تُمنح العضوية في نفس المعاملة
        [creator] = await tx.insert(CP).values({ userId: uid, category: b.category, status: "active", applicationId: a.id, decidedAt: new Date() })
          .onConflictDoUpdate({ target: CP.userId, set: { status: "active", category: b.category, applicationId: a.id, decidedAt: new Date(), decidedBy: null } }).returning();
        await audit({ actorId: null, action: "creator.auto_approve", targetType: "user", targetId: uid, after: { applicationId: a.id, checks: e.checks } }, tx);
      }
      return { application: a, creator };
    });
    if (auto) await notify({ userId: uid, type: "creator_application", entityType: "creator_application", entityId: result.application.id, data: { status: "approved" } });
    return result;
  });

  /** الرد على طلب معلومات إضافية من الإدارة */
  app.post("/creator/application/:id/respond", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { response } = parse(z.object({ response: z.string().trim().min(3).max(2000) }), req.body);
    const [a] = await db.update(CA).set({ infoResponse: response, status: "in_review", updatedAt: new Date() })
      .where(and(eq(CA.id, id), eq(CA.userId, me(req).id), eq(CA.status, "needs_info"))).returning();
    if (!a) throw notFound();
    return { application: a };
  });
  app.post("/creator/application/:id/withdraw", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [a] = await db.update(CA).set({ status: "withdrawn", updatedAt: new Date() }).where(and(eq(CA.id, id), eq(CA.userId, me(req).id), inArray(CA.status, OPEN))).returning();
    if (!a) throw notFound();
    return { application: a };
  });

  app.patch("/creator/settings", { preHandler: requireVerified }, async (req) => {
    const b = parse(z.object({ category: z.string().trim().min(2).max(40), subscriptionPriceCoins: z.number().int().min(50).max(100_000).nullable() }).partial(), req.body);
    const [cp] = await db.update(CP).set(b).where(and(eq(CP.userId, me(req).id), eq(CP.status, "active"))).returning();
    if (!cp) throw forbidden("not_a_creator");
    return { creator: cp };
  });

  /** لوحة المبدع: كل الأرقام من قاعدة البيانات، لا أرقام تقديرية */
  app.get("/creator/dashboard", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const { days } = parse(z.object({ days: z.coerce.number().int().min(7).max(90).default(28) }), req.query);
    const [cp] = await db.select().from(CP).where(eq(CP.userId, uid));
    const since = sql`now() - make_interval(days => ${days})`;
    const q = async (s: ReturnType<typeof sql>) => (await db.execute(s)).rows;
    const [followers, content, gifts, subs, topPosts, wallet, payouts] = await Promise.all([
      q(sql`SELECT created_at::date::text AS day, count(*)::int AS n FROM follows WHERE followee_id = ${uid} AND status = 'accepted' AND created_at > ${since} GROUP BY 1 ORDER BY 1`),
      q(sql`SELECT count(*)::int AS posts, COALESCE(sum(view_count),0)::bigint AS views, COALESCE(sum(like_count),0)::bigint AS likes, COALESCE(sum(comment_count),0)::bigint AS comments, COALESCE(sum(share_count),0)::bigint AS shares, COALESCE(sum(watch_time_ms),0)::bigint AS "watchTimeMs" FROM posts WHERE author_id = ${uid} AND status = 'published' AND created_at > ${since}`),
      q(sql`SELECT created_at::date::text AS day, sum(diamonds_credited)::bigint AS diamonds, count(*)::int AS n FROM gift_transactions WHERE receiver_id = ${uid} AND created_at > ${since} GROUP BY 1 ORDER BY 1`),
      q(sql`SELECT count(*) FILTER (WHERE current_period_end > now() AND NOT cancelled)::int AS active, count(*)::int AS total FROM creator_subscriptions WHERE creator_id = ${uid}`),
      q(sql`SELECT id, type, left(body, 120) AS body, view_count AS views, like_count AS likes, comment_count AS comments FROM posts WHERE author_id = ${uid} AND status = 'published' AND created_at > ${since} ORDER BY view_count DESC LIMIT 10`),
      getWallet(uid),
      db.select().from(schema.payoutRequests).where(eq(schema.payoutRequests.userId, uid)).orderBy(desc(schema.payoutRequests.createdAt)).limit(10),
    ]);
    return {
      creator: cp ?? null, periodDays: days, followersGained: followers, content: content[0], gifts, subscriptions: subs[0], topPosts,
      earnings: { diamonds: wallet.diamonds, estimatedUsd: (wallet.diamonds * config.DIAMOND_VALUE_MICROS_USD) / 1_000_000, payoutMinimumDiamonds: config.PAYOUT_MIN_DIAMONDS, payoutEligible: !!cp?.payoutEligible && cp.kycStatus === "verified" },
      payouts,
    };
  });

  // اشتراكات المعجبين بالعملات (شهري)
  app.post("/creators/:id/subscribe", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { idempotencyKey } = parse(z.object({ idempotencyKey: z.string().min(8).max(100) }), req.body);
    const uid = me(req).id;
    if (id === uid) throw badRequest("cannot_subscribe_self");
    const r = await db.transaction(async (tx) => {
      const [cp] = await tx.select().from(CP).where(and(eq(CP.userId, id), eq(CP.status, "active")));
      if (!cp?.subscriptionPriceCoins) throw notFound("subscriptions_not_offered");
      const [prev] = await tx.select({ id: schema.walletTransactions.id }).from(schema.walletTransactions).where(and(eq(schema.walletTransactions.userId, uid), eq(schema.walletTransactions.type, "subscription_spend"), eq(schema.walletTransactions.idempotencyKey, idempotencyKey)));
      if (prev) return { replay: true };
      const [cur] = await tx.select().from(CS).where(and(eq(CS.creatorId, id), eq(CS.subscriberId, uid))).for("update");
      if (cur && cur.currentPeriodEnd > new Date() && !cur.cancelled) throw conflict("already_subscribed");
      const price = cp.subscriptionPriceCoins;
      const spend = await applyTx(tx, { userId: uid, currency: "coins", amount: -price, type: "subscription_spend", refType: "creator", refId: id, idempotencyKey });
      if (spend.replay) return { replay: true };
      await applyTx(tx, { userId: id, currency: "diamonds", amount: coinsToDiamonds(price, config.DIAMONDS_PER_COIN_PERCENT), type: "subscription_earn", refType: "subscription", refId: uid, idempotencyKey: `sub:${spend.tx.id}`, allowFrozen: true });
      const end = new Date(Math.max(Date.now(), cur?.currentPeriodEnd.getTime() ?? 0) + 30 * 86400_000);
      await tx.insert(CS).values({ creatorId: id, subscriberId: uid, priceCoins: price, currentPeriodEnd: end }).onConflictDoUpdate({ target: [CS.creatorId, CS.subscriberId], set: { priceCoins: price, currentPeriodEnd: end, cancelled: false } });
      return { replay: false, currentPeriodEnd: end };
    });
    if (!r.replay) await notify({ userId: id, type: "subscription", actorId: uid, entityType: "user", entityId: uid });
    return r;
  });
  /** الإلغاء يوقف التجديد فقط؛ تبقى الفترة المدفوعة سارية (لا تجديد تلقائي دون موافقة) */
  app.post("/creators/:id/unsubscribe", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.update(CS).set({ cancelled: true }).where(and(eq(CS.creatorId, id), eq(CS.subscriberId, me(req).id)));
    return { ok: true };
  });
  app.get("/me/subscriptions", { preHandler: requireAuth }, async (req) => ({
    items: await db.select().from(CS).where(and(eq(CS.subscriberId, me(req).id), gt(CS.currentPeriodEnd, new Date()))),
  }));
}
