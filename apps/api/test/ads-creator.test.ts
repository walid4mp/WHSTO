import { describe, it, expect } from "vitest";
import Stripe from "stripe";
import { eq } from "drizzle-orm";
import { api, makeUser, uniq, getApp } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { applyTx } from "../src/lib/wallet.js";
import { adToken } from "../src/lib/ads.js";

const coins = (userId: string, amount: number) => db.transaction((tx) => applyTx(tx, { userId, currency: "coins", amount, type: "admin_adjust", idempotencyKey: `t-${uniq()}` }));
async function adminUser(role: string) {
  const u = await makeUser();
  await db.update(schema.users).set({ adminRole: role as "ads_manager" }).where(eq(schema.users.id, u.id));
  return u;
}

describe("الترويج والإعلانات", () => {
  it("ترويج منشور: خصم ذري، مراجعة، أحداث موثقة بلا تكرار، استرداد غير المنفق عند الإلغاء", async () => {
    const owner = await makeUser(), viewer = await makeUser(), mod = await adminUser("ads_manager");
    const post = await api("POST", "/posts", { token: owner.token, body: { type: "text", body: "منشور للترويج" } });
    const postId = post.body.post.id;
    const body = { kind: "boost", name: "Boost 1", objective: "reach", postId, budget: 500, durationDays: 3, idempotencyKey: `b-${uniq()}` };
    expect((await api("POST", "/campaigns", { token: owner.token, body })).body.error.code).toBe("insufficient_funds");
    await coins(owner.id, 1000);
    const c = await api("POST", "/campaigns", { token: owner.token, body });
    expect(c.status).toBe(200);
    const again = await api("POST", "/campaigns", { token: owner.token, body });
    expect(again.body.replay).toBe(true);
    expect((await api("GET", "/wallet", { token: owner.token })).body.wallet.coins).toBe(500);
    const cid = c.body.campaign.id;
    // طلبات متزامنة بمفتاح جديد: حملة واحدة وخصم واحد
    const raceBody = { ...body, name: "Boost race", idempotencyKey: `br-${uniq()}` };
    const race = await Promise.all(Array.from({ length: 8 }, () => api("POST", "/campaigns", { token: owner.token, body: raceBody })));
    expect(race.map((r) => r.status + ":" + (r.body.error?.code ?? ""))).toEqual(Array(8).fill("200:"));
    expect(new Set(race.map((r) => r.body.campaign.id)).size).toBe(1);
    expect((await db.select().from(schema.campaigns).where(eq(schema.campaigns.name, "Boost race"))).filter((x) => x.ownerId === owner.id)).toHaveLength(1);
    expect((await api("GET", "/wallet", { token: owner.token })).body.wallet.coins).toBe(0);
    await coins(owner.id, 500);
    // حدث قبل الموافقة يُرفض
    const t0 = adToken(cid, viewer.id, "feed");
    expect((await api("POST", "/ads/events", { token: viewer.token, body: { campaignId: cid, token: t0, placement: "feed", type: "impression" } })).body.recorded).toBe(false);
    expect((await api("POST", `/admin/campaigns/${cid}/approve`, { token: owner.token })).status).toBe(403);
    expect((await api("POST", `/admin/campaigns/${cid}/approve`, { token: mod.token })).status).toBe(200);
    const t1 = adToken(cid, viewer.id, "feed");
    const ev = { campaignId: cid, token: t1, placement: "feed", type: "impression" };
    expect((await api("POST", "/ads/events", { token: viewer.token, body: ev })).body.recorded).toBe(true);
    expect((await api("POST", "/ads/events", { token: viewer.token, body: ev })).body.recorded).toBe(false); // مكرر
    expect((await api("POST", "/ads/events", { token: viewer.token, body: { ...ev, token: "x.y.forged" } })).body.recorded).toBe(false);
    expect((await api("POST", "/ads/events", { token: owner.token, body: { ...ev, token: adToken(cid, owner.id, "feed") } })).body.recorded).toBe(false); // ظهور ذاتي
    expect((await api("POST", "/ads/events", { token: viewer.token, body: { ...ev, type: "click" } })).body.recorded).toBe(true);
    const d = await api("GET", `/campaigns/${cid}`, { token: owner.token });
    expect(d.body.metrics.impressions).toBe(1);
    expect(d.body.metrics.clicks).toBe(1);
    expect(d.body.metrics.spent).toBe(1); // 100 عملة/1000 ظهور → 0.1 عملة تُقرَّب للأعلى
    const why = await api("GET", `/ads/${cid}/why`, { token: viewer.token });
    expect(why.body.reasons).toContain("broad_audience");
    const cancel = await api("POST", `/campaigns/${cid}/cancel`, { token: owner.token });
    expect(cancel.body.refunded).toBe(499);
    expect((await api("GET", "/wallet", { token: owner.token })).body.wallet.coins).toBe(999);
    expect((await api("POST", `/campaigns/${cid}/cancel`, { token: owner.token })).status).toBe(409);
    const [log] = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.targetId, cid));
    expect(log.action).toBe("campaign.approve");
  });

  it("إعلان معلن: يتطلب معلناً معتمداً وتمويلاً موثقاً عبر Stripe Webhook وفاتورة", async () => {
    const adv = await makeUser(), mod = await adminUser("ads_manager");
    const ad = { kind: "ad", name: "Launch", objective: "traffic", creative: { headline: "WHSTO", body: "انضم الآن", ctaUrl: "https://www.whsto.com", ctaLabel: "sign_up" }, budget: 5000, durationDays: 7, targeting: { ageMin: 18 }, idempotencyKey: `a-${uniq()}` };
    expect((await api("POST", "/campaigns", { token: adv.token, body: ad })).body.error.code).toBe("advertiser_not_approved");
    const a = await api("POST", "/advertisers", { token: adv.token, body: { businessName: "Acme", country: "ma", billingEmail: "billing@acme.test" } });
    await api("POST", `/admin/advertisers/${a.body.advertiser.id}/approve`, { token: mod.token });
    const c = await api("POST", "/campaigns", { token: adv.token, body: ad });
    expect(c.body.campaign.status).toBe("draft");
    // محاكاة دفعة Stripe: سجل دفع + حدث موقع (الإنشاء الفعلي للجلسة يتطلب مفتاح Stripe حقيقي)
    const [pay] = await db.insert(schema.payments).values({ userId: adv.id, campaignId: c.body.campaign.id, provider: "stripe", providerRef: `cs_test_${uniq()}`, amountCents: 5000, currency: "USD" }).returning();
    const stripe = new Stripe("sk_test_dummy_for_signature_tests");
    const event = { id: `evt_${uniq()}`, type: "checkout.session.completed", data: { object: { id: pay.providerRef, payment_status: "paid", amount_total: 5000, currency: "usd", payment_intent: "pi_test", metadata: { paymentId: pay.id } } } };
    const payload = JSON.stringify(event);
    const app = await getApp();
    const r = await app.inject({ method: "POST", url: "/v1/webhooks/stripe", headers: { "content-type": "application/json", "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_test_secret" }) }, payload });
    expect(r.statusCode).toBe(200);
    const after = await api("GET", `/campaigns/${c.body.campaign.id}`, { token: adv.token });
    expect(after.body.campaign.status).toBe("pending_review");
    expect((await api("GET", "/advertisers/me", { token: adv.token })).body.invoices).toHaveLength(1);
    expect((await api("POST", `/admin/campaigns/${c.body.campaign.id}/reject`, { token: mod.token, body: {} })).body.error.code).toBe("reason_required");
    expect((await api("POST", `/admin/campaigns/${c.body.campaign.id}/approve`, { token: mod.token })).status).toBe(200);
  });
});

describe("المبدعون", () => {
  it("الأهلية شفافة، والاشتراك يحول العملات إلى ماس للمبدع مرة واحدة", async () => {
    const creator = await makeUser(), fan = await makeUser();
    const e = await api("GET", "/creator/eligibility", { token: creator.token });
    expect(e.body.eligible).toBe(false);
    expect(e.body.checks.followers.ok).toBe(false);
    expect((await api("POST", "/creator/apply", { token: creator.token, body: { category: "music" } })).status).toBe(403);
    await db.insert(schema.creatorProfiles).values({ userId: creator.id, status: "active", category: "music" });
    await api("PATCH", "/creator/settings", { token: creator.token, body: { subscriptionPriceCoins: 100 } });
    await coins(fan.id, 150);
    const key = `s-${uniq()}`;
    expect((await api("POST", `/creators/${creator.id}/subscribe`, { token: fan.token, body: { idempotencyKey: key } })).status).toBe(200);
    expect((await api("POST", `/creators/${creator.id}/subscribe`, { token: fan.token, body: { idempotencyKey: key } })).body.replay).toBe(true);
    expect((await api("POST", `/creators/${creator.id}/subscribe`, { token: fan.token, body: { idempotencyKey: `s-${uniq()}` } })).status).toBe(409);
    expect((await api("GET", "/wallet", { token: fan.token })).body.wallet.coins).toBe(50);
    const dash = await api("GET", "/creator/dashboard", { token: creator.token });
    expect(dash.body.error).toBeUndefined();
    expect(dash.body.earnings.diamonds).toBe(50);
    expect(dash.body.subscriptions.active).toBe(1);
  });
});
