import { timingSafeEqual } from "node:crypto";
import type Stripe from "stripe";
import { officialWebLink } from "../lib/site.js";
import { getSetting, WALLET_MOBILE_DEFAULTS } from "../lib/identity.js";
import type { FastifyInstance } from "fastify";
import { readGiftAsset } from "../lib/gift-assets.js";
import { z } from "zod";
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { canViewStorySql } from "../lib/stories.js";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { assertSiteUrls } from "../lib/redirect.js";
import { conflict, badRequest, forbidden, notFound } from "../lib/errors.js";
import { applyTx, coinsToDiamonds, creditPayment, getWallet, refundPayment } from "../lib/wallet.js";
import { isActiveCreator } from "./creator.js";
import { syncVerificationSubscription } from "../lib/verification-billing.js";
import { getStripe, verifyStripeEvent, verifyGooglePurchase, verifyAppleTransaction, verifyAppleJws } from "../lib/payments.js";
import { isBlockedEither, userCard, addXp, canViewPostSql } from "../lib/social.js";
import { notify } from "../lib/notify.js";
import { emitToRoom, emitToUser } from "../lib/realtime.js";
import { audit } from "../lib/audit.js";

const G = schema.gifts, GT = schema.giftTransactions, PK = schema.rechargePackages, PAY = schema.payments;

/** ما يحتاجه العميل لعرض الهدية سينمائياً (يُرسل في الأحداث اللحظية والرسائل) */
export const giftFx = (g: typeof G.$inferSelect) => ({
  id: g.id, slug: g.slug, name: g.name, iconUrl: g.iconUrl, animationUrl: g.animationUrl, animFormat: g.animFormat, soundUrl: g.soundUrl,
  fullscreen: g.fullscreen, durationMs: g.durationMs, rarity: g.rarity, priceCoins: g.priceCoins,
});

const webhookDone = async (id: string) => (await db.select({ id: schema.webhookEvents.id }).from(schema.webhookEvents).where(eq(schema.webhookEvents.id, id))).length > 0;
const earlyRefund = (paymentIntent: string) => `stripe-refund:${paymentIntent}`;
const markWebhookDone = (id: string, provider: string, type: string) => db.insert(schema.webhookEvents).values({ id, provider, type }).onConflictDoNothing();

export default async function economyRoutes(app: FastifyInstance) {
  // ── المحفظة ──
  app.get("/wallet", { preHandler: requireAuth }, async (req) => {
    const w = await getWallet(me(req).id);
    return {
      wallet: {
        coins: w.coins, promoCoins: w.promoCoins, diamonds: w.diamonds, frozen: w.frozen,
        // توضيح صريح: العملات افتراضية وغير قابلة للسحب؛ الماسات أرباح افتراضية تُصرف فقط عبر مسار الصانع المعتمد
        diamondsEstimatedValueUsd: Math.floor((w.diamonds * config.DIAMOND_VALUE_MICROS_USD) / 10_000) / 100,
        notes: { coins: "virtual_non_withdrawable", promoCoins: "virtual_promotion_only", diamonds: "creator_earnings_payout_subject_to_eligibility" },
      },
    };
  });
  app.get("/wallet/transactions", { preHandler: requireAuth }, async (req) => {
    const q = parse(z.object({ type: z.string().max(24).optional(), category: z.enum(["recharge", "gifts", "rewards", "subscriptions", "adjustments"]).optional(),
      limit: z.coerce.number().min(1).max(100).default(50), before: z.string().datetime().optional() }), req.query);
    // فئات سجل المحفظة: الشحن، الهدايا، المكافآت، الاشتراكات، التعديلات والاستردادات
    const CATS: Record<string, Array<(typeof schema.txType.enumValues)[number]>> = {
      recharge: ["recharge", "refund"], gifts: ["gift_sent", "gift_received", "sticker_purchase"], rewards: ["reward", "promo_credit", "promotion_spend", "promotion_refund"],
      subscriptions: ["subscription_spend", "subscription_earn"], adjustments: ["admin_adjust", "payout", "refund"],
    };
    const rows = await db.select().from(schema.walletTransactions).where(and(eq(schema.walletTransactions.userId, me(req).id),
      q.type ? eq(schema.walletTransactions.type, q.type as never) : undefined, q.category ? inArray(schema.walletTransactions.type, CATS[q.category]) : undefined, q.before ? sql`${schema.walletTransactions.createdAt} < ${new Date(q.before)}` : undefined))
      .orderBy(desc(schema.walletTransactions.createdAt)).limit(q.limit);
    return { items: rows.map(({ idempotencyKey, ...r }) => r) };
  });
  app.get("/wallet/payments", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({ id: PAY.id, provider: PAY.provider, status: PAY.status, amountCents: PAY.amountCents, currency: PAY.currency, coinsCredited: PAY.coinsCredited, createdAt: PAY.createdAt, verifiedAt: PAY.verifiedAt, refundedAt: PAY.refundedAt })
      .from(PAY).where(eq(PAY.userId, me(req).id)).orderBy(desc(PAY.createdAt)).limit(100);
    return { items: rows };
  });
  app.get("/wallet/payments/:id/receipt", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [p] = await db.select().from(PAY).where(and(eq(PAY.id, id), eq(PAY.userId, me(req).id)));
    if (!p || p.status === "pending") throw notFound();
    const [pkg] = p.packageId ? await db.select().from(PK).where(eq(PK.id, p.packageId)) : [];
    return { receipt: { number: `WH-${p.createdAt.getUTCFullYear()}-${p.id.slice(0, 8).toUpperCase()}`, issuer: "WHSTO", issuerEmail: "whstoofficial@gmail.com", date: p.verifiedAt, provider: p.provider, status: p.status, item: pkg ? `${pkg.coins + pkg.bonusCoins} WHSTO Coins` : "Coins", amount: p.amountCents / 100, currency: p.currency } };
  });

  app.get("/wallet/packages", async () => ({
    items: await db.select({ id: PK.id, sku: PK.sku, coins: PK.coins, bonusCoins: PK.bonusCoins, priceCents: PK.priceCents, currency: PK.currency, googleProductId: PK.googleProductId, appleProductId: PK.appleProductId })
      .from(PK).where(eq(PK.active, true)).orderBy(PK.sort),
    providers: { stripe: !!config.STRIPE_SECRET_KEY, googlePlay: !!config.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON, apple: !!config.APPLE_PRIVATE_KEY },
  }));

  /** طريقة الشحن في تطبيق الهاتف: رابط للموقع الرسمي، أو متجر التطبيقات، أو عرض الرصيد فقط (يحددها المدير حسب سياسة المتجر) */
  app.get("/wallet/config", async () => {
    const m = await getSetting("wallet.mobile", WALLET_MOBILE_DEFAULTS);
    return { mobileMode: m.mode, webRechargeUrl: m.mode === "web_link" ? officialWebLink(m.webUrl) : null, providers: { stripe: !!config.STRIPE_SECRET_KEY } };
  });

  // ── الشحن عبر الويب (Stripe Checkout) ──
  app.post("/wallet/recharge/stripe", { preHandler: requireVerified, config: { rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ packageId: z.string().uuid(), successUrl: z.string().url(), cancelUrl: z.string().url() }), req.body);
    assertSiteUrls(b.successUrl, b.cancelUrl);
    const [pkg] = await db.select().from(PK).where(and(eq(PK.id, b.packageId), eq(PK.active, true)));
    if (!pkg) throw notFound("package_not_found");
    const stripe = getStripe();
    const [pay] = await db.insert(PAY).values({ userId: me(req).id, packageId: pkg.id, provider: "stripe", providerRef: `pending:${crypto.randomUUID()}`, amountCents: pkg.priceCents, currency: pkg.currency }).returning();
    const session = await stripe.checkout.sessions.create({
      mode: "payment", client_reference_id: pay.id,
      line_items: [{ quantity: 1, price_data: { currency: pkg.currency.toLowerCase(), unit_amount: pkg.priceCents, product_data: { name: `${pkg.coins + pkg.bonusCoins} WHSTO Coins` } } }],
      metadata: { paymentId: pay.id, userId: me(req).id, packageId: pkg.id },
      success_url: `${b.successUrl}${b.successUrl.includes("?") ? "&" : "?"}payment=${pay.id}`, cancel_url: b.cancelUrl,
    }, { idempotencyKey: `checkout:${pay.id}` });
    await db.update(PAY).set({ providerRef: session.id }).where(eq(PAY.id, pay.id));
    return { paymentId: pay.id, checkoutUrl: session.url };
  });

  app.post("/webhooks/stripe", { config: { rateLimit: { max: 1000, timeWindow: "1 minute" } } }, async (req) => {
    const raw = (req as unknown as { rawBody: Buffer }).rawBody;
    const event = verifyStripeEvent(raw, req.headers["stripe-signature"] as string | undefined);
    // يُسجَّل الحدث بعد نجاح معالجته فقط: لو فشلت (500) يعيد Stripe الإرسال فتُعالج من جديد.
    // التكرار والتزامن آمنان لأن كل معالجة أدناه تقفل صف الدفعة وتفحص حالته.
    const eventId = `stripe:${event.id}`;
    if (await webhookDone(eventId)) return { received: true, duplicate: true };
    if (event.type.startsWith("customer.subscription.")) {
      await syncVerificationSubscription(event.data.object as Stripe.Subscription, new Date(event.created * 1000));
    } else if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const s = event.data.object as { id: string; payment_status: string; metadata?: Record<string, string>; amount_total: number | null; currency: string | null; payment_intent: string | null };
      if (s.payment_status === "paid" && s.metadata?.paymentId) {
        const [p] = await db.select().from(PAY).where(and(eq(PAY.id, s.metadata.paymentId), eq(PAY.providerRef, s.id)));
        if (p && p.campaignId && s.amount_total === p.amountCents && s.currency?.toUpperCase() === p.currency) {
          const { fundCampaignPayment } = await import("./ads.js");
          if (s.payment_intent && await webhookDone(earlyRefund(s.payment_intent))) {
            req.log.error({ paymentId: p.id, event: event.id }, "stripe: campaign payment already refunded — not funded, manual review");
          } else await fundCampaignPayment(p.id, { sessionId: s.id, paymentIntent: s.payment_intent });
        } else if (p && s.amount_total === p.amountCents && s.currency?.toUpperCase() === p.currency) {
          // الاسترداد قد يسبق حدث الدفع (تأخر أو إعادة إرسال): نضيف ثم نسترد فوراً، فلا يبقى رصيد لدفعة أُعيدت
          const r = await creditPayment(p.id, { sessionId: s.id, paymentIntent: s.payment_intent }).catch((e) => {
            // دفعة أُغلقت سابقاً (failed/refunded): إعادة الإرسال لن تغيّر شيئاً، فتُسجَّل للمراجعة اليدوية بدل تكرارها أياماً
            if ((e as { code?: string }).code !== "payment_not_pending") throw e;
            req.log.error({ paymentId: p.id, event: event.id }, "stripe: paid event for a closed payment — manual review");
            return null;
          });
          if (s.payment_intent && await webhookDone(earlyRefund(s.payment_intent))) {
            await refundPayment("stripe", p.providerRef, "stripe_refund");
            await markWebhookDone(eventId, "stripe", event.type);
            return { received: true };
          }
          if (r && !r.replay) await notify({ userId: p.userId, type: "recharge", entityType: "payment", entityId: p.id, data: { coins: r.payment.coinsCredited } });
        }
      }
    } else if (event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.expired") {
      const s = event.data.object as { id: string };
      await db.update(PAY).set({ status: "failed", failureReason: event.type }).where(and(eq(PAY.provider, "stripe"), eq(PAY.providerRef, s.id), eq(PAY.status, "pending")));
    } else if (event.type === "charge.refunded") {
      const ch = event.data.object as { payment_intent: string };
      const find = async () => (await db.select().from(PAY).where(and(eq(PAY.provider, "stripe"), sql`${PAY.raw}->>'paymentIntent' = ${ch.payment_intent}`)))[0];
      let p = await find();
      // لم تُسجَّل الدفعة بعد: نترك علامة ثم نعيد البحث، فأي ترتيب متزامن للحدثين ينتهي بالاسترداد
      if (!p && ch.payment_intent) { await markWebhookDone(earlyRefund(ch.payment_intent), "stripe", "early_refund"); p = await find(); }
      if (p?.campaignId) {
        // استرداد كامل خارجي لحملة: تُلغى الحملة. الاسترداد الجزئي للميزانية غير المنفقة يصدر منا ولا يُعاد معالجته.
        const full = (event.data.object as { amount_refunded?: number }).amount_refunded === p.amountCents;
        if (full) { await db.update(schema.campaigns).set({ status: "cancelled" }).where(eq(schema.campaigns.id, p.campaignId)); await db.update(PAY).set({ status: "refunded", refundedAt: new Date() }).where(eq(PAY.id, p.id)); }
      } else if (p) await refundPayment("stripe", p.providerRef, "stripe_refund");
    }
    await markWebhookDone(eventId, "stripe", event.type);
    return { received: true };
  });

  // ── Google Play Billing: التحقق من الخادم قبل أي إضافة ──
  app.post("/wallet/recharge/google", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ productId: z.string().max(100), purchaseToken: z.string().min(10).max(4096) }), req.body);
    const [pkg] = await db.select().from(PK).where(and(eq(PK.googleProductId, b.productId), eq(PK.active, true)));
    if (!pkg) throw notFound("package_not_found");
    const [existing] = await db.select().from(PAY).where(and(eq(PAY.provider, "google_play"), eq(PAY.providerRef, b.purchaseToken)));
    if (existing) {
      if (existing.userId !== me(req).id) throw forbidden("purchase_belongs_to_another_account");
      if (existing.status === "succeeded") return { payment: existing, replay: true };
    }
    const v = await verifyGooglePurchase(b.productId, b.purchaseToken);
    const pay = existing ?? (await db.insert(PAY).values({ userId: me(req).id, packageId: pkg.id, provider: "google_play", providerRef: b.purchaseToken, amountCents: pkg.priceCents, currency: pkg.currency }).returning())[0];
    const r = await creditPayment(pay.id, { ...v.data, sandbox: v.isTest });
    await v.consume().catch(() => {}); // الاستهلاك يسمح بإعادة الشراء؛ الإضافة محمية بمفتاح فريد
    await notify({ userId: pay.userId, type: "recharge", entityType: "payment", entityId: pay.id, data: { coins: r.payment.coinsCredited } });
    return { payment: r.payment };
  });

  // ── Apple In-App Purchase ──
  app.post("/wallet/recharge/apple", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ transactionId: z.string().regex(/^\d{1,30}$/) }), req.body);
    const [existing] = await db.select().from(PAY).where(and(eq(PAY.provider, "apple"), eq(PAY.providerRef, b.transactionId)));
    if (existing) {
      if (existing.userId !== me(req).id) throw forbidden("purchase_belongs_to_another_account");
      if (existing.status === "succeeded") return { payment: existing, replay: true };
    }
    const tx = await verifyAppleTransaction(b.transactionId);
    if (tx.type !== "Consumable") throw badRequest("unexpected_product_type");
    const [pkg] = await db.select().from(PK).where(and(eq(PK.appleProductId, tx.productId), eq(PK.active, true)));
    if (!pkg) throw notFound("package_not_found");
    const pay = existing ?? (await db.insert(PAY).values({ userId: me(req).id, packageId: pkg.id, provider: "apple", providerRef: b.transactionId, amountCents: pkg.priceCents, currency: pkg.currency }).returning())[0];
    const r = await creditPayment(pay.id, tx);
    await notify({ userId: pay.userId, type: "recharge", entityType: "payment", entityId: pay.id, data: { coins: r.payment.coinsCredited } });
    return { payment: r.payment };
  });

  // إشعارات خادم Apple v2 (الاسترداد)
  app.post("/webhooks/apple", async (req) => {
    const { signedPayload } = parse(z.object({ signedPayload: z.string() }), req.body);
    const n = await verifyAppleJws(signedPayload);
    const uuid = String(n.notificationUUID ?? "");
    if (await webhookDone(`apple:${uuid}`)) return { ok: true };
    if (n.notificationType === "REFUND") {
      const data = n.data as { signedTransactionInfo?: string };
      if (data?.signedTransactionInfo) {
        const t = await verifyAppleJws(data.signedTransactionInfo);
        await refundPayment("apple", String(t.transactionId), "apple_refund");
      }
    }
    await markWebhookDone(`apple:${uuid}`, "apple", String(n.notificationType));
    return { ok: true };
  });
  // إشعارات Google Play في الوقت الحقيقي (Pub/Sub push) — المشتريات الملغاة
  app.post("/webhooks/google-play", async (req) => {
    const expected = process.env.GOOGLE_RTDN_TOKEN, got = (req.query as { token?: string }).token;
    // مقارنة بزمن ثابت حتى لا يُستنتج الرمز من زمن الاستجابة
    const tokenOk = !!expected && typeof got === "string" && got.length === expected.length && timingSafeEqual(Buffer.from(got), Buffer.from(expected));
    if (!tokenOk) throw forbidden();
    const b = req.body as { message?: { data?: string; messageId?: string } };
    if (!b.message?.data) return { ok: true };
    if (await webhookDone(`gplay:${b.message.messageId}`)) return { ok: true };
    const d = JSON.parse(Buffer.from(b.message.data, "base64").toString()) as { voidedPurchaseNotification?: { purchaseToken: string } };
    if (d.voidedPurchaseNotification) await refundPayment("google_play", d.voidedPurchaseNotification.purchaseToken, "google_voided");
    await markWebhookDone(`gplay:${b.message.messageId}`, "google_play", "rtdn");
    return { ok: true };
  });

  // ── الهدايا ──
  /** أصول الهدايا المرفوعة من الإدارة — عامة لأن الهدية تُعرض لكل المشاهدين، وأسماؤها عشوائية ثابتة */
  app.get("/gift-assets/:name", async (req, reply) => {
    const { name } = req.params as { name: string };
    const a = await readGiftAsset(name);
    reply.header("cache-control", "public, max-age=31536000, immutable").type(a.type);
    return reply.send(a.body);
  });
  app.get("/gifts", async (req) => {
    const { category } = parse(z.object({ category: z.string().max(24).optional() }), req.query);
    const now = new Date();
    const rows = await db.select().from(G).where(and(eq(G.active, true), isNull(G.archivedAt), category ? eq(G.category, category) : undefined,
      or(isNull(G.availableFrom), lte(G.availableFrom, now)), or(isNull(G.availableUntil), gte(G.availableUntil, now)))).orderBy(G.sort, G.priceCoins);
    return { items: rows.map(({ diamondsValue, licenseNote, source, archivedAt, createdAt, updatedAt, ...g }) => g) };
  });

  app.post("/gifts/send", { preHandler: requireVerified, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => {
    const b = parse(z.object({
      giftId: z.string().uuid(), receiverId: z.string().uuid(), quantity: z.number().int().min(1).max(999).default(1),
      liveId: z.string().uuid().optional(), postId: z.string().uuid().optional(), storyId: z.string().uuid().optional(), conversationId: z.string().uuid().optional(),
      voiceRoomId: z.string().uuid().optional(), gameRoomId: z.string().uuid().optional(),
      idempotencyKey: z.string().min(8).max(100),
    }), req.body);
    const uid = me(req).id;
    if (b.receiverId === uid) throw badRequest("cannot_gift_self");
    if (await isBlockedEither(uid, b.receiverId)) throw forbidden("blocked");
    const now = new Date();
    const [gift] = await db.select().from(G).where(and(eq(G.id, b.giftId), eq(G.active, true), isNull(G.archivedAt)));
    if (!gift || (gift.availableFrom && gift.availableFrom > now) || (gift.availableUntil && gift.availableUntil < now)) throw notFound("gift_unavailable");
    const [recv] = await db.select({ status: schema.users.status }).from(schema.users).where(eq(schema.users.id, b.receiverId));
    if (!recv || recv.status !== "active") throw notFound("receiver_not_found");
    if (b.storyId) {
      // هدية على قصة: المرسل يراها الآن، والمستلم صاحبها
      const [st] = await db.select({ authorId: schema.stories.authorId }).from(schema.stories)
        .where(and(eq(schema.stories.id, b.storyId), isNull(schema.stories.deletedAt), gt(schema.stories.expiresAt, now), canViewStorySql(uid)));
      if (!st || st.authorId !== b.receiverId) throw badRequest("invalid_story");
    }
    if (b.conversationId) {
      // هدية داخل محادثة خاصة أو جماعية: الطرفان عضوان نشطان فيها
      const CM = schema.conversationMembers;
      const active = async (userId: string) => (await db.select({ x: sql`1` }).from(CM).where(and(eq(CM.conversationId, b.conversationId!), eq(CM.userId, userId), isNull(CM.leftAt))))[0];
      if (!(await active(uid))) throw forbidden("not_a_member");
      if (!(await active(b.receiverId))) throw badRequest("receiver_not_in_conversation");
    }
    if (b.postId) {
      // هدية على منشور: المرسل يرى المنشور، والمستلم صاحبه
      const P = schema.posts;
      const [post] = await db.select({ authorId: P.authorId }).from(P).where(and(eq(P.id, b.postId), eq(P.status, "published"), isNull(P.deletedAt), canViewPostSql(uid)));
      if (!post || post.authorId !== b.receiverId) throw badRequest("invalid_post");
      // هدايا المنشورات والريلز لحسابات المبدعين المعتمدين فقط
      if (!(await isActiveCreator(b.receiverId))) throw forbidden("receiver_not_creator");
    }
    if (b.liveId) {
      const [l] = await db.select().from(schema.liveStreams).where(eq(schema.liveStreams.id, b.liveId));
      if (!l || l.status !== "live" || !l.allowGifts) throw badRequest("live_not_accepting_gifts");
      const isGuest = l.hostId === b.receiverId || (await db.select().from(schema.liveMembers).where(and(eq(schema.liveMembers.liveId, l.id), eq(schema.liveMembers.userId, b.receiverId), eq(schema.liveMembers.role, "guest")))).length;
      if (!isGuest) throw badRequest("receiver_not_in_live");
    }
    if (b.voiceRoomId) {
      // في الغرفة الصوتية: المرسل حاضر، والمستلم متحدث على المنصة (أو المضيف)
      const VM = schema.voiceRoomMembers;
      const [room] = await db.select().from(schema.voiceRooms).where(eq(schema.voiceRooms.id, b.voiceRoomId));
      if (!room || room.status !== "open") throw badRequest("room_not_accepting_gifts");
      const presentIn = async (userId: string) => (await db.select().from(VM).where(and(eq(VM.roomId, room.id), eq(VM.userId, userId), isNotNull(VM.joinedAt), isNull(VM.leftAt), ne(VM.role, "banned"))))[0];
      if (!(await presentIn(uid))) throw badRequest("not_in_room");
      const r = await presentIn(b.receiverId);
      if (!r || (r.seat === null && room.hostId !== b.receiverId)) throw badRequest("receiver_not_on_stage");
    }
    if (b.gameRoomId) {
      // في غرفة اللعب: الهدايا مسموحة في الإعدادات، والمرسل حاضر، والمستلم عضو في الغرفة أو لاعب في مباراتها
      const { loadRoom, isPresent, memberOf, settingsOf, isMember } = await import("../lib/game-rooms.js");
      const room = await loadRoom(b.gameRoomId).catch(() => null);
      if (!room || room.status === "closed" || !settingsOf(room).gifts) throw badRequest("room_not_accepting_gifts");
      const [gm] = await db.select({ settings: schema.games.settings }).from(schema.games).where(eq(schema.games.id, room.gameId));
      if ((gm?.settings as { gifts?: boolean } | undefined)?.gifts === false) throw badRequest("room_not_accepting_gifts");
      if (!isPresent(room.id, uid)) throw badRequest("not_in_room");
      const rm = await memberOf(room.id, b.receiverId);
      if (!isMember(rm)) throw badRequest("receiver_not_in_room");
    }
    const coins = gift.priceCoins * b.quantity;
    const diamonds = coinsToDiamonds(coins, config.DIAMONDS_PER_COIN_PERCENT);
    const result = await db.transaction(async (tx) => {
      const [prev] = await tx.select().from(GT).where(and(eq(GT.senderId, uid), eq(GT.idempotencyKey, b.idempotencyKey)));
      if (prev) return { gtx: prev, replay: true };
      const [gtx] = await tx.insert(GT).values({ giftId: gift.id, senderId: uid, receiverId: b.receiverId, liveId: b.liveId, postId: b.postId, storyId: b.storyId, conversationId: b.conversationId, voiceRoomId: b.voiceRoomId, gameRoomId: b.gameRoomId ?? null, quantity: b.quantity, coinsSpent: coins, diamondsCredited: diamonds, idempotencyKey: b.idempotencyKey }).returning();
      // الهدايا تُدفع بالعملات المشحونة فقط (لا بالعملات الترويجية)
      await applyTx(tx, { userId: uid, currency: "coins", amount: -coins, type: "gift_sent", refType: "gift_tx", refId: gtx.id, idempotencyKey: `gift:${gtx.id}` });
      if (diamonds > 0) await applyTx(tx, { userId: b.receiverId, currency: "diamonds", amount: diamonds, type: "gift_received", refType: "gift_tx", refId: gtx.id, idempotencyKey: `gift:${gtx.id}`, allowFrozen: true });
      if (b.liveId) await tx.update(schema.liveStreams).set({ giftCoins: sql`${schema.liveStreams.giftCoins} + ${coins}` }).where(eq(schema.liveStreams.id, b.liveId));
      if (b.voiceRoomId) await tx.update(schema.voiceRooms).set({ giftCoins: sql`${schema.voiceRooms.giftCoins} + ${coins}` }).where(eq(schema.voiceRooms.id, b.voiceRoomId));
      await addXp(uid, Math.min(Math.floor(coins / 10), 500), "gift_sent", gtx.id, tx);
      // المستلم يكسب نقاط خبرة أيضاً (نظام المستويات موحّد للطرفين)
      if (coins >= 20) await addXp(b.receiverId, Math.min(Math.floor(coins / 20), 250), "gift_received", gtx.id, tx);
      return { gtx, replay: false };
    }).catch(async (e) => {
      // طلبان متزامنان بالمفتاح نفسه: الثاني يصطدم بالقيد الفريد بعد التزام الأول، فنعيده كإعادة إرسال بلا خصم
      if ((e as { code?: string; cause?: { code?: string } }).code !== "23505" && (e as { cause?: { code?: string } }).cause?.code !== "23505") throw e;
      const [prev] = await db.select().from(GT).where(and(eq(GT.senderId, uid), eq(GT.idempotencyKey, b.idempotencyKey)));
      if (!prev) throw e;
      return { gtx: prev, replay: true };
    });
    if (!result.replay) {
      const [[sender], [receiver]] = await Promise.all([db.select(userCard).from(schema.users).where(eq(schema.users.id, uid)), db.select(userCard).from(schema.users).where(eq(schema.users.id, b.receiverId))]);
      const payload = { id: result.gtx.id, gift: giftFx(gift), quantity: b.quantity, coins, sender, receiver, receiverId: b.receiverId, createdAt: result.gtx.createdAt };
      if (b.liveId) emitToRoom(`live:${b.liveId}`, "live:gift", payload);
      if (b.voiceRoomId) emitToRoom(`voice:${b.voiceRoomId}`, "voice:gift", payload);
      if (b.gameRoomId) {
        // تظهر الهدية لكل الحاضرين وتُحفظ في دردشة الغرفة
        const [m] = await db.insert(schema.gameRoomMessages).values({ roomId: b.gameRoomId, userId: uid, kind: "gift", body: gift.slug, data: { giftId: gift.id, quantity: b.quantity, receiverId: b.receiverId, coins } }).returning();
        emitToRoom(`groom:${b.gameRoomId}`, "groom:gift", { ...payload, messageId: m.id });
        emitToRoom(`groom:${b.gameRoomId}`, "groom:message", { ...m, user: sender });
      }
      if (b.conversationId) {
        // تُحفظ الهدية رسالةً في المحادثة فتظهر للطرفين وتُزامَن عبر الأجهزة (مفتاح العميل يمنع تكرارها)
        const { sendMessage } = await import("./messages.js");
        await sendMessage(b.conversationId, uid, { kind: "gift", clientId: `gift:${result.gtx.id}`, meta: { giftTxId: result.gtx.id, gift: giftFx(gift), quantity: b.quantity, coins, receiverId: b.receiverId } })
          .catch((e) => {
            // الخصم تمّ بالفعل؛ إن تعذّر حفظ الرسالة يصل التأثير للمستلم مباشرة على الأقل
            req.log.warn({ err: (e as Error).message, gtx: result.gtx.id }, "gift_message_failed");
            emitToUser(b.receiverId, "gift:received", { ...payload, conversationId: b.conversationId });
          });
      }
      // خارج البث والغرف: يصل التأثير للمستلم أينما كان داخل التطبيق
      if (!b.liveId && !b.voiceRoomId && !b.gameRoomId && !b.conversationId) emitToUser(b.receiverId, "gift:received", { ...payload, postId: b.postId ?? null, storyId: b.storyId ?? null });
      await notify({ userId: b.receiverId, type: "gift_received", actorId: uid, entityType: b.liveId ? "live" : b.voiceRoomId ? "voice_room" : b.gameRoomId ? "game_room" : b.postId ? "post" : b.storyId ? "story" : "user", entityId: b.liveId ?? b.voiceRoomId ?? b.gameRoomId ?? b.postId ?? b.storyId ?? uid, data: { giftSlug: gift.slug, quantity: b.quantity, diamonds } });
    }
    const w = await getWallet(uid);
    return { transaction: { id: result.gtx.id, coinsSpent: result.gtx.coinsSpent, quantity: result.gtx.quantity }, replay: result.replay, balance: w.coins };
  });

  app.get("/gifts/history", { preHandler: requireAuth }, async (req) => {
    const { direction } = parse(z.object({ direction: z.enum(["sent", "received"]).default("received") }), req.query);
    const uid = me(req).id;
    const other = direction === "sent" ? GT.receiverId : GT.senderId;
    const rows = await db.select({ id: GT.id, quantity: GT.quantity, coins: GT.coinsSpent, diamonds: GT.diamondsCredited, liveId: GT.liveId, createdAt: GT.createdAt, gift: { id: G.id, slug: G.slug, name: G.name, iconUrl: G.iconUrl, animationUrl: G.animationUrl, animFormat: G.animFormat, rarity: G.rarity }, user: userCard,
      voiceRoomId: GT.voiceRoomId, gameRoomId: GT.gameRoomId, conversationId: GT.conversationId, postId: GT.postId, storyId: GT.storyId })
      .from(GT).innerJoin(G, eq(G.id, GT.giftId)).innerJoin(schema.users, eq(schema.users.id, other))
      .where(eq(direction === "sent" ? GT.senderId : GT.receiverId, uid)).orderBy(desc(GT.createdAt)).limit(100);
    return { items: rows.map((r) => direction === "sent" ? { ...r, diamonds: undefined } : r) };
  });
  app.get("/users/:id/top-supporters", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const rows = await db.select({ ...userCard, coins: sql<number>`sum(${GT.coinsSpent})::int` }).from(GT).innerJoin(schema.users, eq(schema.users.id, GT.senderId))
      .where(and(eq(GT.receiverId, id), sql`${GT.createdAt} > now() - interval '30 days'`)).groupBy(schema.users.id).orderBy(desc(sql`sum(${GT.coinsSpent})`)).limit(20);
    return { items: rows };
  });

  // ── سحب أرباح الصانع (مسار منفصل ومراجَع) ──
  app.post("/creator/payouts", { preHandler: requireVerified, config: { rateLimit: { max: 5, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({ diamonds: z.number().int().min(1), method: z.object({ type: z.enum(["bank_transfer", "paypal", "stripe_connect"]), details: z.record(z.string(), z.string().max(200)) }) }), req.body);
    const uid = me(req).id;
    const [cp] = await db.select().from(schema.creatorProfiles).where(eq(schema.creatorProfiles.userId, uid));
    if (!cp || cp.status !== "active" || !cp.payoutEligible || cp.kycStatus !== "verified") throw forbidden("payout_not_eligible");
    if (b.diamonds < config.PAYOUT_MIN_DIAMONDS) throw badRequest("below_minimum", String(config.PAYOUT_MIN_DIAMONDS));
    const amountCents = Math.floor((b.diamonds * config.DIAMOND_VALUE_MICROS_USD) / 10_000);
    const pr = await db.transaction(async (tx) => {
      const [pending] = await tx.select().from(schema.payoutRequests).where(and(eq(schema.payoutRequests.userId, uid), inArray(schema.payoutRequests.status, ["requested", "approved"])));
      if (pending) throw badRequest("payout_already_pending");
      const [pr] = await tx.insert(schema.payoutRequests).values({ userId: uid, diamonds: b.diamonds, amountCents, method: b.method }).returning();
      await applyTx(tx, { userId: uid, currency: "diamonds", amount: -b.diamonds, type: "payout", refType: "payout", refId: pr.id, idempotencyKey: `payout:${pr.id}` });
      return pr;
    });
    await audit({ actorId: uid, action: "payout_requested", targetType: "payout", targetId: pr.id, after: { diamonds: b.diamonds, amountCents } });
    return { payout: pr };
  });
  /** إلغاء طلب ما زال قيد المراجعة: يعود الماس المحجوز كاملاً */
  app.post("/creator/payouts/:id/cancel", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    await db.transaction(async (tx) => {
      const [p] = await tx.select().from(schema.payoutRequests).where(and(eq(schema.payoutRequests.id, id), eq(schema.payoutRequests.userId, uid))).for("update");
      if (!p) throw notFound();
      if (p.status !== "requested") throw conflict("invalid_state");
      await applyTx(tx, { userId: uid, currency: "diamonds", amount: Number(p.diamonds), type: "refund", refType: "payout", refId: p.id, idempotencyKey: `payout_cancel:${p.id}`, allowFrozen: true });
      await tx.update(schema.payoutRequests).set({ status: "canceled", decidedAt: new Date() }).where(eq(schema.payoutRequests.id, id));
    });
    await audit({ actorId: uid, action: "payout_canceled", targetType: "payout", targetId: id });
    return { ok: true };
  });
  app.get("/creator/payouts", { preHandler: requireAuth }, async (req) => ({
    items: await db.select().from(schema.payoutRequests).where(eq(schema.payoutRequests.userId, me(req).id)).orderBy(desc(schema.payoutRequests.createdAt)),
  }));
}
