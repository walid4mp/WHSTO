import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import crypto from "node:crypto";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { assertSiteUrls } from "../lib/redirect.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { applyTx, replayRace } from "../lib/wallet.js";
import { recordAdEvent } from "../lib/ads.js";
import { getStripe } from "../lib/payments.js";
import { requirePermission } from "../lib/rbac.js";
import { adminAudit } from "../lib/audit.js";
import { notify } from "../lib/notify.js";
import { moderateText } from "../lib/moderation.js";
import type { DBOrTx } from "../db/index.js";

const CA = schema.campaigns, ADV = schema.advertisers, PAY = schema.payments;
type Campaign = typeof CA.$inferSelect;

/** أسعار افتراضية شفافة (قابلة للتعديل من إعدادات الموقع لاحقاً) */
const BOOST_CPM_COINS = 100;  // 100 عملة لكل 1000 ظهور حقيقي
const AD_MIN_CPM_CENTS = 200; // 2$ لكل 1000 ظهور كحد أدنى
const AD_MIN_BUDGET_CENTS = 1000;

/**
 * استرداد الميزانية غير المنفقة (مرة واحدة فقط):
 * - الترويج: تُعاد العملات للمحفظة
 * - الإعلانات: استرداد جزئي حقيقي عبر Stripe لما لم يُنفق
 */
export async function settleCampaign(id: string, finalStatus: "completed" | "cancelled" | "rejected", tx: DBOrTx = db) {
  const [c] = await tx.select().from(CA).where(eq(CA.id, id)).for("update");
  if (!c) return null;
  if (["completed", "cancelled", "rejected"].includes(c.status) && c.status !== "completed") return { refunded: 0, already: true };
  const unspent = Math.max(0, Number(c.budgetMinor) - Number(c.spentMinor));
  await tx.update(CA).set({ status: finalStatus, updatedAt: new Date() }).where(eq(CA.id, id));
  if (unspent <= 0) return { refunded: 0 };
  if (c.kind === "boost") {
    const r = await applyTx(tx as Parameters<typeof applyTx>[0], { userId: c.ownerId, currency: "coins", amount: unspent, type: "promotion_refund", refType: "campaign", refId: c.id, idempotencyKey: `campaign_refund:${c.id}`, allowFrozen: true });
    return { refunded: r.replay ? 0 : unspent };
  }
  const [pay] = await tx.select().from(PAY).where(and(eq(PAY.campaignId, c.id), eq(PAY.status, "succeeded")));
  if (!pay) return { refunded: 0 }; // لم تُدفع أصلاً
  const pi = (pay.raw as { paymentIntent?: string }).paymentIntent;
  if (pi) await getStripe().refunds.create({ payment_intent: pi, amount: unspent, reason: "requested_by_customer", metadata: { campaignId: c.id, kind: "unspent_budget" } }, { idempotencyKey: `campaign_refund:${c.id}` });
  await tx.update(PAY).set({ raw: { ...pay.raw, unspentRefundCents: unspent } }).where(eq(PAY.id, pay.id));
  return { refunded: unspent };
}

/** يُستدعى من Webhook Stripe عند نجاح دفع تمويل حملة */
export async function fundCampaignPayment(paymentId: string, raw: Record<string, unknown>) {
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(PAY).where(eq(PAY.id, paymentId)).for("update");
    if (!p || !p.campaignId) return { ok: false };
    if (p.status === "succeeded") return { ok: true, replay: true };
    await tx.update(PAY).set({ status: "succeeded", verifiedAt: new Date(), raw }).where(eq(PAY.id, p.id));
    const [c] = await tx.update(CA).set({ status: "pending_review", updatedAt: new Date() }).where(and(eq(CA.id, p.campaignId), eq(CA.status, "draft"))).returning();
    if (c?.advertiserId) {
      const d = new Date().toISOString().slice(0, 10);
      await tx.insert(schema.invoices).values({ advertiserId: c.advertiserId, number: `WH-${d.slice(0, 4)}-${p.id.slice(0, 8).toUpperCase()}`, amountCents: p.amountCents, currency: p.currency, status: "paid", periodStart: d, periodEnd: c.endsAt.toISOString().slice(0, 10) }).onConflictDoNothing();
    }
    return { ok: true, replay: false, campaign: c };
  });
}

function metrics(c: Campaign) {
  const imp = Number(c.impressions), clicks = Number(c.clicks);
  return { impressions: imp, reach: Number(c.reach), clicks, videoViews: Number(c.videoViews), engagements: Number(c.engagements), profileVisits: Number(c.profileVisits), ctr: imp ? clicks / imp : 0, spent: Number(c.spentMinor), budget: Number(c.budgetMinor), remaining: Number(c.budgetMinor) - Number(c.spentMinor) };
}

export default async function adsRoutes(app: FastifyInstance) {
  // ── المعلنون ──
  app.post("/advertisers", { preHandler: requireVerified }, async (req) => {
    const b = parse(z.object({ businessName: z.string().trim().min(2).max(120), website: z.string().url().max(200).optional(), country: z.string().length(2).toUpperCase(), billingEmail: z.string().email(), taxId: z.string().max(64).optional() }), req.body);
    const [a] = await db.insert(ADV).values({ ...b, ownerId: me(req).id }).onConflictDoNothing().returning();
    if (!a) throw conflict("advertiser_exists");
    return { advertiser: a };
  });
  app.get("/advertisers/me", { preHandler: requireAuth }, async (req) => {
    const [a] = await db.select().from(ADV).where(eq(ADV.ownerId, me(req).id));
    const invoices = a ? await db.select().from(schema.invoices).where(eq(schema.invoices.advertiserId, a.id)).orderBy(desc(schema.invoices.createdAt)) : [];
    return { advertiser: a ?? null, invoices };
  });

  // ── الحملات (ترويج منشور + إعلان) ──
  const zTarget = z.object({ countries: z.array(z.string().length(2)).max(50).optional(), ageMin: z.number().int().min(13).max(100).optional(), ageMax: z.number().int().min(13).max(100).optional(), interests: z.array(z.string().max(32)).max(20).optional(), languages: z.array(z.enum(["ar", "en", "fr"])).optional() }).default({});
  app.post("/campaigns", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({
      kind: z.enum(["boost", "ad"]), name: z.string().trim().min(2).max(120),
      objective: z.enum(["reach", "video_views", "profile_visits", "engagement", "traffic"]),
      postId: z.string().uuid().optional(), format: z.enum(["sponsored_post", "image", "video"]).default("sponsored_post"),
      creative: z.object({ headline: z.string().max(80).optional(), body: z.string().max(500).optional(), mediaId: z.string().uuid().optional(), ctaUrl: z.string().url().startsWith("https://").optional(), ctaLabel: z.enum(["learn_more", "shop_now", "sign_up", "download", "watch_more", "contact_us"]).optional() }).default({}),
      targeting: zTarget, placements: z.array(z.enum(["feed", "reels", "stories", "explore"])).min(1).default(["feed"]),
      budget: z.number().int().positive(), durationDays: z.number().int().min(1).max(60), startsAt: z.string().datetime().optional(),
      cpm: z.number().int().positive().optional(), cpc: z.number().int().min(0).optional(), frequencyCap: z.number().int().min(1).max(10).default(3),
      idempotencyKey: z.string().min(8).max(100),
    }), req.body);
    const uid = me(req).id;
    if (b.targeting.ageMin && b.targeting.ageMax && b.targeting.ageMin > b.targeting.ageMax) throw badRequest("invalid_age_range");
    for (const t of [b.name, b.creative.headline, b.creative.body]) if (t && (await moderateText(t)).blocked) throw badRequest("content_policy_violation");
    if (b.creative.mediaId) { const [m] = await db.select().from(schema.media).where(and(eq(schema.media.id, b.creative.mediaId), eq(schema.media.ownerId, uid), eq(schema.media.status, "ready"))); if (!m) throw badRequest("invalid_media"); }
    let advertiserId: string | null = null;
    if (b.postId) {
      const [p] = await db.select().from(schema.posts).where(and(eq(schema.posts.id, b.postId), eq(schema.posts.authorId, uid), eq(schema.posts.status, "published"), eq(schema.posts.visibility, "public")));
      if (!p) throw badRequest("post_not_promotable");
    }
    if (b.kind === "boost" && !b.postId) throw badRequest("post_required");
    if (b.kind === "ad") {
      const [a] = await db.select().from(ADV).where(eq(ADV.ownerId, uid));
      if (!a || a.status !== "approved") throw forbidden("advertiser_not_approved");
      advertiserId = a.id;
      if (!b.postId && !b.creative.headline) throw badRequest("creative_required");
      if (b.budget < AD_MIN_BUDGET_CENTS) throw badRequest("budget_too_low");
      if ((b.cpm ?? AD_MIN_CPM_CENTS) < AD_MIN_CPM_CENTS) throw badRequest("cpm_too_low");
    }
    const startsAt = b.startsAt ? new Date(b.startsAt) : new Date();
    const values = { kind: b.kind, ownerId: uid, advertiserId, postId: b.postId ?? null, name: b.name, objective: b.objective, format: b.format, creative: b.creative, targeting: b.targeting, placements: b.placements, budgetMinor: b.budget, cpmMinor: b.kind === "boost" ? BOOST_CPM_COINS : b.cpm ?? AD_MIN_CPM_CENTS, cpcMinor: b.kind === "boost" ? 0 : b.cpc ?? 0, frequencyCap: b.frequencyCap, startsAt, endsAt: new Date(startsAt.getTime() + b.durationDays * 86400_000) };
    if (b.kind === "boost") {
      // الترويج يُدفع بالعملات المدفوعة فوراً (مقيد بمفتاح عدم التكرار)
      return db.transaction(async (tx) => {
        const [prev] = await tx.select({ refId: schema.walletTransactions.refId }).from(schema.walletTransactions).where(and(eq(schema.walletTransactions.userId, uid), eq(schema.walletTransactions.type, "promotion_spend"), eq(schema.walletTransactions.idempotencyKey, b.idempotencyKey)));
        if (prev?.refId) { const [c] = await tx.select().from(CA).where(eq(CA.id, prev.refId)); return { campaign: c, replay: true }; }
        const [c] = await tx.insert(CA).values({ ...values, status: "pending_review" }).returning();
        const pay = await applyTx(tx, { userId: uid, currency: "coins", amount: -b.budget, type: "promotion_spend", refType: "campaign", refId: c.id, idempotencyKey: b.idempotencyKey });
        if (pay.replay) throw replayRace();
        return { campaign: c, replay: false };
      }).catch(async (e) => {
        // طلبان متزامنان بالمفتاح نفسه: الثاني يُلغى كاملاً (لا حملة ثانية بلا خصم) ويُعاد كإعادة إرسال
        // (أو رفض الرصيد لأن الأول خصم المبلغ قبله): إن وُجدت حركة بالمفتاح فهو تكرار، وإلا فالخطأ حقيقي
        const [prev] = await db.select({ refId: schema.walletTransactions.refId }).from(schema.walletTransactions).where(and(eq(schema.walletTransactions.userId, uid), eq(schema.walletTransactions.type, "promotion_spend"), eq(schema.walletTransactions.idempotencyKey, b.idempotencyKey)));
        if (!prev?.refId) throw e;
        const [c] = await db.select().from(CA).where(eq(CA.id, prev.refId));
        return { campaign: c, replay: true };
      });
    }
    const [c] = await db.insert(CA).values({ ...values, status: "draft" }).returning();
    return { campaign: c, nextStep: "pay" };
  });
  app.post("/campaigns/:id/pay", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ successUrl: z.string().url(), cancelUrl: z.string().url() }), req.body);
    assertSiteUrls(b.successUrl, b.cancelUrl);
    const [c] = await db.select().from(CA).where(and(eq(CA.id, id), eq(CA.ownerId, me(req).id)));
    if (!c || c.kind !== "ad") throw notFound();
    if (c.status !== "draft") throw conflict("already_paid");
    const stripe = getStripe();
    const [pay] = await db.insert(PAY).values({ userId: me(req).id, campaignId: c.id, provider: "stripe", providerRef: `pending:${crypto.randomUUID()}`, amountCents: Number(c.budgetMinor), currency: "USD" }).returning();
    const session = await stripe.checkout.sessions.create({
      mode: "payment", client_reference_id: pay.id,
      line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: Number(c.budgetMinor), product_data: { name: `WHSTO Ads budget — ${c.name}` } } }],
      metadata: { paymentId: pay.id, campaignId: c.id, userId: me(req).id },
      success_url: `${b.successUrl}${b.successUrl.includes("?") ? "&" : "?"}campaign=${c.id}`, cancel_url: b.cancelUrl,
    }, { idempotencyKey: `campaign_checkout:${pay.id}` });
    await db.update(PAY).set({ providerRef: session.id }).where(eq(PAY.id, pay.id));
    return { paymentId: pay.id, checkoutUrl: session.url };
  });
  app.get("/campaigns", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select().from(CA).where(eq(CA.ownerId, me(req).id)).orderBy(desc(CA.createdAt)).limit(200);
    return { items: rows.map((c) => ({ ...c, metrics: metrics(c) })) };
  });
  app.get("/campaigns/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [c] = await db.select().from(CA).where(eq(CA.id, id));
    if (!c || (c.ownerId !== me(req).id && !req.user?.adminRole)) throw notFound();
    // تحليل يومي من الأحداث الصالحة فقط
    const daily = await db.execute(sql`SELECT day::text AS day, type, count(*)::int AS n, sum(cost_micros)::bigint AS cost FROM ad_events WHERE campaign_id = ${id} AND valid GROUP BY day, type ORDER BY day`);
    const byPlacement = await db.execute(sql`SELECT placement, count(*)::int AS impressions FROM ad_events WHERE campaign_id = ${id} AND valid AND type = 'impression' GROUP BY placement`);
    return { campaign: c, metrics: metrics(c), daily: daily.rows, byPlacement: byPlacement.rows };
  });
  app.post("/campaigns/:id/:action", { preHandler: requireVerified }, async (req) => {
    const { id, action } = parse(z.object({ id: z.string().uuid(), action: z.enum(["pause", "resume", "cancel"]) }), req.params);
    const [c] = await db.select().from(CA).where(and(eq(CA.id, id), eq(CA.ownerId, me(req).id)));
    if (!c) throw notFound();
    if (action === "pause") { if (c.status !== "active") throw conflict("not_active"); await db.update(CA).set({ status: "paused" }).where(eq(CA.id, id)); return { ok: true }; }
    if (action === "resume") { if (c.status !== "paused") throw conflict("not_paused"); await db.update(CA).set({ status: "active" }).where(eq(CA.id, id)); return { ok: true }; }
    if (!["draft", "pending_review", "active", "paused"].includes(c.status)) throw conflict("cannot_cancel");
    const r = await db.transaction((tx) => settleCampaign(id, "cancelled", tx));
    return { ok: true, refunded: r?.refunded ?? 0 };
  });

  // ── أحداث الإعلانات من العميل (موقعة ومكررة الحماية) ──
  app.post("/ads/events", { preHandler: requireAuth, config: { rateLimit: { max: 300, timeWindow: "1 minute" } } }, async (req) => {
    const b = parse(z.object({ campaignId: z.string().uuid(), token: z.string().max(64), placement: z.enum(["feed", "reels", "stories", "explore"]), type: z.enum(["impression", "click", "video_view", "profile_visit", "engagement"]) }), req.body);
    const r = await recordAdEvent({ ...b, userId: me(req).id });
    if (r.ok && "completed" in r && r.completed) await db.transaction((tx) => settleCampaign(b.campaignId, "completed", tx));
    return { recorded: r.ok };
  });
  app.post("/ads/:id/feedback", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { reason } = parse(z.object({ reason: z.enum(["irrelevant", "repetitive", "offensive", "misleading"]) }), req.body);
    await db.insert(schema.adFeedback).values({ userId: me(req).id, campaignId: id, reason }).onConflictDoNothing();
    if (reason === "offensive" || reason === "misleading") await db.insert(schema.reports).values({ reporterId: me(req).id, targetType: "campaign", targetId: id, reason, details: "ad feedback" });
    return { ok: true, hidden: true };
  });
  /** "لماذا أرى هذا الإعلان؟" — شفافية الاستهداف */
  app.get("/ads/:id/why", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [c] = await db.select().from(CA).where(eq(CA.id, id));
    if (!c) throw notFound();
    const [adv] = c.advertiserId ? await db.select({ name: ADV.businessName }).from(ADV).where(eq(ADV.id, c.advertiserId)) : [];
    const [owner] = await db.select({ username: schema.users.username }).from(schema.users).where(eq(schema.users.id, c.ownerId));
    const t = c.targeting ?? {};
    const reasons: string[] = [];
    if (t.ageMin || t.ageMax) reasons.push("age_range");
    if (t.languages?.length) reasons.push("language");
    if (t.countries?.length) reasons.push("country");
    if (t.interests?.length) reasons.push("interests_with_your_consent");
    if (!reasons.length) reasons.push("broad_audience");
    return { sponsor: adv?.name ?? `@${owner?.username}`, kind: c.kind, reasons, controls: { adPersonalizationSetting: "/settings/ads", hideAd: `/ads/${id}/feedback` } };
  });

  // ── المراجعة الإدارية ──
  app.get("/admin/advertisers", { preHandler: requirePermission("ads.view") }, async (req) => {
    const { status } = parse(z.object({ status: z.enum(["pending", "approved", "suspended"]).optional() }), req.query);
    return { items: await db.select().from(ADV).where(status ? eq(ADV.status, status) : undefined).orderBy(desc(ADV.createdAt)).limit(200) };
  });
  app.post("/admin/advertisers/:id/:action", { preHandler: requirePermission("ads.manage") }, async (req) => {
    const { id, action } = parse(z.object({ id: z.string().uuid(), action: z.enum(["approve", "suspend"]) }), req.params);
    const [before] = await db.select().from(ADV).where(eq(ADV.id, id));
    if (!before) throw notFound();
    const [a] = await db.update(ADV).set({ status: action === "approve" ? "approved" : "suspended" }).where(eq(ADV.id, id)).returning();
    if (action === "suspend") await db.update(CA).set({ status: "paused" }).where(and(eq(CA.advertiserId, id), eq(CA.status, "active")));
    await adminAudit(req, `advertiser.${action}`, "advertiser", id, { status: a.status }, { status: before.status });
    return { advertiser: a };
  });
  app.get("/admin/campaigns", { preHandler: requirePermission("ads.view") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["draft", "pending_review", "active", "paused", "rejected", "completed", "cancelled"]).optional(), kind: z.enum(["boost", "ad"]).optional() }), req.query);
    const rows = await db.select({ c: CA, owner: schema.users.username }).from(CA).innerJoin(schema.users, eq(schema.users.id, CA.ownerId))
      .where(and(q.status ? eq(CA.status, q.status) : undefined, q.kind ? eq(CA.kind, q.kind) : undefined)).orderBy(desc(CA.createdAt)).limit(200);
    return { items: rows.map((r) => ({ ...r.c, owner: r.owner, metrics: metrics(r.c) })) };
  });
  app.post("/admin/campaigns/:id/:action", { preHandler: requirePermission("ads.review") }, async (req) => {
    const { id, action } = parse(z.object({ id: z.string().uuid(), action: z.enum(["approve", "reject", "pause"]) }), req.params);
    const { reason } = parse(z.object({ reason: z.string().max(1000).optional() }), req.body ?? {});
    const [c] = await db.select().from(CA).where(eq(CA.id, id));
    if (!c) throw notFound();
    if (action === "approve") {
      if (c.status !== "pending_review") throw conflict("not_pending");
      await db.update(CA).set({ status: "active", reviewerId: me(req).id, reviewReason: reason ?? null }).where(eq(CA.id, id));
    } else if (action === "reject") {
      if (!reason) throw badRequest("reason_required");
      if (!["pending_review", "active", "paused"].includes(c.status)) throw conflict("cannot_reject");
      await db.transaction(async (tx) => {
        await settleCampaign(id, "rejected", tx);
        await tx.update(CA).set({ reviewerId: me(req).id, reviewReason: reason }).where(eq(CA.id, id));
      });
    } else await db.update(CA).set({ status: "paused", reviewerId: me(req).id, reviewReason: reason ?? null }).where(and(eq(CA.id, id), eq(CA.status, "active")));
    await adminAudit(req, `campaign.${action}`, "campaign", id, { reason }, { status: c.status });
    await notify({ userId: c.ownerId, type: "campaign", entityType: "campaign", entityId: id, data: { action, reason } });
    return { ok: true };
  });
}
