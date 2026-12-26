import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireVerified, requireAuth, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, notFound, forbidden, unavailable } from "../lib/errors.js";
import { PURCHASE_MONTHS, applyAfter, publicType, setVerification, verificationType, verificationTypes } from "../lib/verification.js";
import { applyTx } from "../lib/wallet.js";
import { config } from "../config.js";
import { webUrl } from "../lib/site.js";
import { getStripe } from "../lib/payments.js";
import { currentSubscription, hadSubscription, syncVerificationSubscription, yearlyCents } from "../lib/verification-billing.js";

const VR = schema.verificationRequests, VD = schema.verificationDocuments;
const docSchema = z.array(z.object({ mediaId: z.string().uuid(), kind: z.enum(["id_card", "passport", "driver_license", "business_registration", "tax_document", "official_letter", "other"]) })).min(1).max(6);

async function checkDocs(uid: string, docs: z.infer<typeof docSchema>) {
  const ms = await db.select().from(schema.media).where(and(inArray(schema.media.id, docs.map((d) => d.mediaId)), eq(schema.media.ownerId, uid)));
  if (ms.length !== docs.length || ms.some((m) => !m.isPrivate)) throw badRequest("documents_must_be_private_uploads");
}
async function attachDocs(requestId: string, uid: string, docs: z.infer<typeof docSchema>) {
  await checkDocs(uid, docs);
  await db.insert(VD).values(docs.map((d) => ({ requestId, mediaId: d.mediaId, kind: d.kind })));
}

/**
 * نوعان من التوثيق:
 *  - بالمراجعة (رسمي، شخصية عامة...): طلب ووثائق وقرار مراجع بشري بصلاحية verification.decide، ولا يُشترى.
 *  - مدفوع (نوع له priceCents): اشتراك بالدولار يتجدد تلقائياً عبر Stripe مع تجربة مجانية. الشراء بالعملات يبقى متاحاً فقط لنوع تضع له الإدارة priceCoins.
 */
export default async function verificationRoutes(app: FastifyInstance) {
  app.post("/verification", { preHandler: requireVerified, config: { rateLimit: { max: 5, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({
      category: z.string().max(32),
      legalName: z.string().trim().min(2).max(140), country: z.string().regex(/^[A-Z]{2}$/),
      links: z.array(z.string().url().max(300)).max(10).default([]), notes: z.string().max(2000).default(""), documents: docSchema,
    }), req.body);
    const uid = me(req).id;
    // النوع يجب أن يكون مفعّلاً ومتاحاً للطلب (بعض الأنواع تمنحها الإدارة فقط)
    const t = await verificationType(b.category);
    if (!t || !t.active || !t.requestable) throw badRequest("invalid_verification_type");
    const [open] = await db.select().from(VR).where(and(eq(VR.userId, uid), inArray(VR.status, ["pending", "needs_info"])));
    if (open) throw conflict("request_already_open");
    const [u] = await db.select({ v: schema.users.verifiedType, created: schema.users.createdAt, totp: schema.users.totpEnabled }).from(schema.users).where(eq(schema.users.id, uid));
    if (u.v) throw conflict("already_verified");
    // شروط أهلية لمكافحة الاحتيال
    if (Date.now() - u.created.getTime() < 7 * 86400_000 && process.env.NODE_ENV === "production") throw forbidden("account_too_new");
    await checkDocs(uid, b.documents);
    const r = await db.transaction(async (tx) => {
      const [r] = await tx.insert(VR).values({ userId: uid, category: b.category, legalName: b.legalName, country: b.country, links: b.links, notes: b.notes }).returning();
      await tx.insert(VD).values(b.documents.map((d) => ({ requestId: r.id, mediaId: d.mediaId, kind: d.kind })));
      return r;
    });
    return { request: r };
  });
  // أنواع التوثيق كما تعرضها الواجهات: الاسم واللون والرمز والوصف والشروط والمزايا
  app.get("/verification/types", async (_req, reply) => {
    reply.header("cache-control", "public, max-age=60");
    return { items: (await verificationTypes()).filter((t) => t.active).map(publicType) };
  });
  app.get("/verification/me", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const [rows, [u]] = await Promise.all([
      db.select().from(VR).where(eq(VR.userId, uid)).orderBy(desc(VR.createdAt)),
      db.select({ type: schema.users.verifiedType, since: schema.users.verifiedAt, until: schema.users.verifiedUntil }).from(schema.users).where(eq(schema.users.id, uid)),
    ]);
    // قرار الرفض يظهر لصاحبه؛ اسم المراجع لا يظهر
    return { items: rows.map(({ reviewerId: _r, ...r }) => r), current: u?.type ? u : null };
  });
  // شراء التوثيق المدفوع أو تمديده: خصم العملات وتفعيل الشارة في معاملة واحدة، ومفتاح عدم تكرار يمنع الخصم مرتين
  app.post("/verification/purchase", { preHandler: requireVerified, config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ type: z.string().max(32), months: z.number().int().refine((m) => (PURCHASE_MONTHS as readonly number[]).includes(m), "invalid_months"), idempotencyKey: z.string().min(8).max(80) }), req.body);
    const uid = me(req).id;
    const t = await verificationType(b.type);
    if (!t || !t.active || !(t.priceCoins && t.priceCoins > 0)) throw badRequest("not_purchasable");
    const [u] = await db.select({ created: schema.users.createdAt, status: schema.users.status }).from(schema.users).where(eq(schema.users.id, uid));
    if (u.status !== "active") throw forbidden("account_not_active");
    if (Date.now() - u.created.getTime() < 7 * 86400_000 && process.env.NODE_ENV === "production") throw forbidden("account_too_new");
    const cost = t.priceCoins * b.months;
    const out = await db.transaction(async (tx) => {
      const [cur] = await tx.select({ t: schema.users.verifiedType, until: schema.users.verifiedUntil }).from(schema.users).where(eq(schema.users.id, uid)).for("update");
      const active = cur.t && (!cur.until || cur.until > new Date());
      // لا نستبدل توثيقاً بالمراجعة (رسمي/شخصية عامة) بتوثيق مدفوع
      if (active && cur.t !== t.key) throw conflict("already_verified");
      if (active && !cur.until) throw conflict("already_verified"); // توثيق دائم من الإدارة لا يحتاج شراء
      const pay = await applyTx(tx, { userId: uid, currency: "coins", amount: -cost, type: "subscription_spend", refType: "verification", refId: undefined, idempotencyKey: `verif:${b.idempotencyKey}`, note: `${t.key}:${b.months}m` });
      if (pay.replay) return { replay: true as const, action: "noop", until: cur.until, balance: pay.tx.balanceAfter };
      const from = active && cur.until ? cur.until : new Date();
      const until = new Date(from.getTime() + b.months * 30 * 86400_000);
      const r = await setVerification(tx, { userId: uid, typeKey: t.key, until, source: "purchase", reason: `purchase:${b.months}m:${cost}`, actorId: uid });
      return { replay: false as const, action: r?.action ?? "grant", until, balance: pay.tx.balanceAfter };
    });
    if (!out.replay) await applyAfter(uid, out.action, t.key, out.until);
    return { ok: true, replay: out.replay, current: { type: t.key, until: out.until }, cost: out.replay ? 0 : cost, balance: out.balance };
  });
  // ── الاشتراك بالدولار عبر البطاقة (Stripe Checkout) ──
  app.get("/verification/subscription", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const [sub, used] = await Promise.all([currentSubscription(uid), hadSubscription(uid)]);
    return {
      paymentsReady: !!config.STRIPE_SECRET_KEY && !!config.STRIPE_WEBHOOK_SECRET, trialAvailable: !used,
      subscription: sub && { type: sub.typeKey, status: sub.status, interval: sub.interval, amountCents: sub.amountCents, currentPeriodEnd: sub.currentPeriodEnd, trialEnd: sub.trialEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd },
    };
  });
  app.post("/verification/subscribe", { preHandler: requireVerified, config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ type: z.string().max(32), interval: z.enum(["month", "year"]).default("month") }), req.body);
    const uid = me(req).id;
    const t = await verificationType(b.type);
    if (!t || !t.active || !t.priceCents) throw badRequest("not_purchasable");
    const [u] = await db.select({ v: schema.users.verifiedType, until: schema.users.verifiedUntil, status: schema.users.status, email: schema.users.email }).from(schema.users).where(eq(schema.users.id, uid));
    if (u.status !== "active") throw forbidden("account_not_active");
    if (await currentSubscription(uid)) throw conflict("already_subscribed");
    if (u.v && (!u.until || u.until > new Date())) throw conflict("already_verified");
    if (!config.STRIPE_WEBHOOK_SECRET) throw unavailable("stripe_not_configured");
    const stripe = getStripe();
    // التجربة المجانية مرة واحدة لكل حساب
    const trial = t.trialDays > 0 && !(await hadSubscription(uid)) ? t.trialDays : 0;
    const meta = { userId: uid, verificationType: t.key };
    const session = await stripe.checkout.sessions.create({
      mode: "subscription", client_reference_id: uid, payment_method_collection: "always",
      ...(u.email ? { customer_email: u.email } : {}),
      line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: b.interval === "year" ? yearlyCents(t.priceCents) : t.priceCents, recurring: { interval: b.interval }, product_data: { name: `WHSTO ${t.name.en ?? t.key}` } } }],
      metadata: meta, subscription_data: { metadata: meta, ...(trial ? { trial_period_days: trial } : {}) },
      success_url: webUrl("/settings/verification?subscribed=1"), cancel_url: webUrl("/settings/verification"),
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    });
    return { checkoutUrl: session.url, trialDays: trial };
  });
  /** إيقاف التجديد (تبقى المزايا حتى نهاية المدة) أو التراجع عن الإيقاف */
  app.post("/verification/subscription/renewal", { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (req) => {
    const { autoRenew } = parse(z.object({ autoRenew: z.boolean() }), req.body);
    const sub = await currentSubscription(me(req).id);
    if (!sub) throw notFound("subscription_not_found");
    const s = await getStripe().subscriptions.update(sub.providerRef, { cancel_at_period_end: !autoRenew });
    await syncVerificationSubscription(s, new Date());
    return { ok: true, cancelAtPeriodEnd: !autoRenew };
  });
  app.post("/verification/:id/respond", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ notes: z.string().max(2000), documents: docSchema.optional() }), req.body);
    const [r] = await db.select().from(VR).where(and(eq(VR.id, id), eq(VR.userId, me(req).id)));
    if (!r) throw notFound();
    if (r.status !== "needs_info") throw badRequest("not_awaiting_info");
    if (b.documents) await attachDocs(id, me(req).id, b.documents);
    await db.update(VR).set({ status: "pending", notes: `${r.notes}\n---\n${b.notes}`.slice(0, 2000) }).where(eq(VR.id, id));
    return { ok: true };
  });
}
