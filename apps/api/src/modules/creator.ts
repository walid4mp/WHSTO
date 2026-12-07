import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { applyTx, coinsToDiamonds, getWallet } from "../lib/wallet.js";
import { notify } from "../lib/notify.js";

const CP = schema.creatorProfiles, CS = schema.creatorSubscriptions;

/** معايير الأهلية لبرنامج المبدعين — شفافة ومحسوبة من بيانات حقيقية */
export const CREATOR_CRITERIA = { minFollowers: 100, minAccountAgeDays: 30, minPosts: 5, requireVerifiedContact: true, maxOpenViolations: 0 };

async function eligibility(uid: string) {
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, uid));
  const ageDays = Math.floor((Date.now() - u.createdAt.getTime()) / 86400_000);
  const [{ n: violations }] = (await db.execute(sql`SELECT count(*)::int AS n FROM reports WHERE target_type = 'user' AND target_id = ${uid} AND status = 'actioned' AND created_at > now() - interval '90 days'`)).rows as Array<{ n: number }>;
  const checks = {
    followers: { value: u.followerCount, required: CREATOR_CRITERIA.minFollowers, ok: u.followerCount >= CREATOR_CRITERIA.minFollowers },
    accountAgeDays: { value: ageDays, required: CREATOR_CRITERIA.minAccountAgeDays, ok: ageDays >= CREATOR_CRITERIA.minAccountAgeDays },
    posts: { value: u.postCount, required: CREATOR_CRITERIA.minPosts, ok: u.postCount >= CREATOR_CRITERIA.minPosts },
    verifiedContact: { value: !!(u.emailVerifiedAt || u.phoneVerifiedAt), required: true, ok: !!(u.emailVerifiedAt || u.phoneVerifiedAt) },
    goodStanding: { value: violations, required: 0, ok: violations === 0 && u.status === "active" },
  };
  return { eligible: Object.values(checks).every((c) => c.ok), checks };
}

export default async function creatorRoutes(app: FastifyInstance) {
  app.get("/creator/eligibility", { preHandler: requireAuth }, async (req) => eligibility(me(req).id));

  app.post("/creator/apply", { preHandler: requireVerified }, async (req) => {
    const { category } = parse(z.object({ category: z.string().trim().min(2).max(40) }), req.body);
    const e = await eligibility(me(req).id);
    if (!e.eligible) throw forbidden("not_eligible", JSON.stringify(e.checks));
    // التفعيل تلقائي عند استيفاء المعايير؛ السحب يتطلب لاحقاً KYC ومراجعة الإدارة
    const [cp] = await db.insert(CP).values({ userId: me(req).id, category, status: "active" }).onConflictDoNothing().returning();
    if (!cp) throw conflict("already_creator");
    return { creator: cp };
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
