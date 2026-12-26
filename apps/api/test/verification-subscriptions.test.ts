import Stripe from "stripe";
import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, getApp, makeUser, uniq } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { getStripe } from "../src/lib/payments.js";
import { applyTx } from "../src/lib/wallet.js";

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
async function withRole(role: string) {
  const u = await makeUser();
  await db.update(schema.users).set({ adminRole: role as "admin" }).where(eq(schema.users.id, u.id));
  return u;
}
/** حدث اشتراك موقّع كما يرسله Stripe */
async function event(id: string, userId: string, o: { status: string; end?: number; type?: string; plan?: string; cancel?: boolean; at?: number }) {
  const payload = JSON.stringify({
    id: `evt_${uniq()}`, object: "event", type: o.type ?? "customer.subscription.updated", created: o.at ?? now(),
    data: { object: { id, object: "subscription", status: o.status, customer: "cus_1", metadata: { userId, verificationType: o.plan ?? "premium" }, cancel_at_period_end: !!o.cancel, trial_end: o.status === "trialing" ? o.end : null,
      items: { data: [{ current_period_end: o.end ?? now() + 30 * DAY, price: { unit_amount: 499, recurring: { interval: "month" } } }] } } },
  });
  const sig = new Stripe("sk_test_x").webhooks.generateTestHeaderString({ payload, secret: "whsec_test_secret" });
  return (await getApp()).inject({ method: "POST", url: "/v1/webhooks/stripe", headers: { "content-type": "application/json", "stripe-signature": sig }, payload });
}
const badge = async (id: string) => (await db.select({ t: schema.users.verifiedType, until: schema.users.verifiedUntil }).from(schema.users).where(eq(schema.users.id, id)))[0];
afterEach(() => vi.restoreAllMocks());

describe("اشتراكات التوثيق بالدولار", () => {
  it("الباقات الأربع معروضة بالدولار، والتجربة 7 أيام للعادي فقط", async () => {
    const items = (await api("GET", "/verification/types")).body.items as Array<{ key: string; priceCents: number | null; trialDays: number; purchasable: boolean }>;
    const by = Object.fromEntries(items.map((t) => [t.key, t]));
    expect(["premium", "pro", "max", "ultra"].map((k) => [by[k].priceCents, by[k].trialDays])).toEqual([[499, 7], [999, 0], [1999, 0], [3999, 0]]);
    expect(by.official.priceCents).toBeNull();
  });

  it("صفحة الدفع: بطاقة إلزامية وتجربة 7 أيام أول مرة فقط، والسنوي بعشرة أشهر", async () => {
    const u = await makeUser();
    const create = vi.spyOn(getStripe().checkout.sessions, "create").mockResolvedValue({ url: "https://checkout.stripe.test/x" } as never);
    expect((await api("GET", "/verification/subscription", { token: u.token })).body).toMatchObject({ paymentsReady: true, trialAvailable: true, subscription: null });
    const r = await api("POST", "/verification/subscribe", { token: u.token, body: { type: "premium" } });
    expect(r.body).toEqual({ checkoutUrl: "https://checkout.stripe.test/x", trialDays: 7 });
    expect(create.mock.calls[0][0]).toMatchObject({ mode: "subscription", payment_method_collection: "always", subscription_data: { trial_period_days: 7, metadata: { userId: u.id, verificationType: "premium" } } });
    expect((await badge(u.id)).t).toBeNull(); // فتح صفحة الدفع لا يوثّق
    await api("POST", "/verification/subscribe", { token: u.token, body: { type: "pro", interval: "year" } });
    const second = create.mock.calls[1][0]!;
    expect(second.line_items![0].price_data).toMatchObject({ unit_amount: 9990, recurring: { interval: "year" } });
    expect(second.subscription_data).not.toHaveProperty("trial_period_days");
    expect((await api("POST", "/verification/subscribe", { token: u.token, body: { type: "official" } })).body.error.code).toBe("not_purchasable");

    // بعد اشتراك سابق منتهٍ لا تتكرر التجربة
    const id = `sub_${uniq()}`;
    await event(id, u.id, { status: "trialing", end: now() + 7 * DAY });
    expect((await api("POST", "/verification/subscribe", { token: u.token, body: { type: "pro" } })).body.error.code).toBe("already_subscribed");
    await event(id, u.id, { status: "canceled", type: "customer.subscription.deleted" });
    expect((await api("POST", "/verification/subscribe", { token: u.token, body: { type: "premium" } })).body.trialDays).toBe(0);
  });

  it("دورة الاشتراك: تجربة ثم تجديد ثم تعذّر الخصم ثم إلغاء يسحب الشارة", async () => {
    const u = await makeUser(), id = `sub_${uniq()}`, end = now() + 7 * DAY;
    expect((await event(id, u.id, { status: "trialing", end })).statusCode).toBe(200);
    let b = await badge(u.id);
    expect(b.t).toBe("premium");
    expect(b.until!.getTime()).toBe((end + 2 * DAY) * 1000);
    await event(id, u.id, { status: "active", end: end + 30 * DAY });
    b = await badge(u.id);
    expect(b.until!.getTime()).toBe((end + 32 * DAY) * 1000);
    // تعذّر الخصم: لا تمديد، والشارة تبقى حتى نهاية المهلة المدفوعة
    await event(id, u.id, { status: "past_due", end: end + 60 * DAY });
    expect((await badge(u.id)).until!.getTime()).toBe((end + 32 * DAY) * 1000);
    await event(id, u.id, { status: "canceled", type: "customer.subscription.deleted" });
    expect((await badge(u.id)).t).toBeNull();
    // حدث متأخر لاشتراك منتهٍ لا يعيد الشارة
    await event(id, u.id, { status: "active", end: end + 90 * DAY });
    expect((await badge(u.id)).t).toBeNull();
  });

  it("حدث أقدم لا يلغي أحدث منه، والتوقيع الخاطئ مرفوض", async () => {
    const u = await makeUser(), id = `sub_${uniq()}`;
    await event(id, u.id, { status: "active", end: now() + 30 * DAY });
    await event(id, u.id, { status: "canceled", at: now() - 100 });
    expect((await badge(u.id)).t).toBe("premium");
    const bad = await (await getApp()).inject({ method: "POST", url: "/v1/webhooks/stripe", headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=bad" }, payload: "{}" });
    expect(bad.statusCode).toBe(400);
  });

  it("توثيق الإدارة الدائم لا يستبدله اشتراك ولا يسحبه إلغاؤه", async () => {
    const u = await makeUser(), vm = await withRole("verification_manager"), id = `sub_${uniq()}`;
    await api("PUT", `/admin/users/${u.id}/verification`, { token: vm.token, body: { type: "creator", months: null, reason: "اختبار" } });
    expect((await api("POST", "/verification/subscribe", { token: u.token, body: { type: "premium" } })).body.error.code).toBe("already_verified");
    await event(id, u.id, { status: "active" });
    await event(id, u.id, { status: "canceled" });
    expect(await badge(u.id)).toEqual({ t: "creator", until: null });
  });

  it("اشتراك ثانٍ لنفس الحساب يُلغى فوراً حتى لا يُخصم مرتين", async () => {
    const u = await makeUser(), a = `sub_${uniq()}`, b = `sub_${uniq()}`;
    const cancel = vi.spyOn(getStripe().subscriptions, "cancel").mockResolvedValue({} as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await event(a, u.id, { status: "active" });
    await event(b, u.id, { status: "active", plan: "ultra" });
    expect(cancel.mock.calls.map((c) => c[0])).toEqual([b]);
    expect((await badge(u.id)).t).toBe("premium");
  });

  it("إيقاف التجديد من المستخدم، وسحب الإدارة يوقف الخصم", async () => {
    const u = await makeUser(), vm = await withRole("verification_manager"), id = `sub_${uniq()}`;
    await event(id, u.id, { status: "active" });
    const upd = vi.spyOn(getStripe().subscriptions, "update").mockResolvedValue({ id, status: "active", customer: "cus_1", metadata: { userId: u.id, verificationType: "premium" }, cancel_at_period_end: true, trial_end: null, items: { data: [{ current_period_end: now() + 30 * DAY, price: { unit_amount: 499, recurring: { interval: "month" } } }] } } as never);
    expect((await api("POST", "/verification/subscription/renewal", { token: u.token, body: { autoRenew: false } })).status).toBe(200);
    expect(upd).toHaveBeenCalledWith(id, { cancel_at_period_end: true });
    expect((await api("GET", "/verification/subscription", { token: u.token })).body.subscription.cancelAtPeriodEnd).toBe(true);
    const cancel = vi.spyOn(getStripe().subscriptions, "cancel").mockResolvedValue({} as never);
    expect((await api("DELETE", `/admin/users/${u.id}/verification`, { token: vm.token, body: { reason: "مخالفة" } })).status).toBe(200);
    expect(cancel).toHaveBeenCalledWith(id);
    expect((await badge(u.id)).t).toBeNull();
  });
});

describe("المبدعون: التعيين المباشر والسحب", () => {
  it("الإدارة تعيّن مبدعاً بتجاوز الشروط، وغير المخوّل يُرفض، والسجل محفوظ", async () => {
    const u = await makeUser(), sa = await withRole("super_admin");
    const e = await api("GET", "/creator/eligibility", { token: u.token });
    expect(e.body.eligible).toBe(false);
    expect(e.body.checks.monthlyViews).toMatchObject({ value: 0, required: 1000, ok: false });
    const body = { username: `@${u.username}`, reason: "شريك رسمي" };
    expect((await api("POST", "/admin/creator/grant", { token: u.token, body })).status).toBe(403);
    expect((await api("POST", "/admin/creator/grant", { token: sa.token, body })).body.membership.status).toBe("active");
    expect((await api("POST", "/admin/creator/grant", { token: sa.token, body })).body.error.code).toBe("already_creator");
    expect((await api("POST", "/admin/creator/grant", { token: sa.token, body: { ...body, username: "no_such_user_x" } })).status).toBe(404);
    const [log] = await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.targetId, u.id), eq(schema.auditLogs.action, "creator.grant")));
    expect(log).toBeTruthy();
  });

  it("المشاهدات الشهرية: مشاهدون آخرون خلال 30 يوماً فقط", async () => {
    const u = await makeUser(), v1 = await makeUser(), v2 = await makeUser();
    const id = (await api("POST", "/posts", { token: u.token, body: { type: "text", body: "منشور" } })).body.post.id;
    await db.insert(schema.postViews).values([{ postId: id, userId: u.id }, { postId: id, userId: v1.id }, { postId: id, userId: v2.id, createdAt: new Date(Date.now() - 40 * DAY * 1000) }]).onConflictDoNothing();
    expect((await api("GET", "/creator/eligibility", { token: u.token })).body.checks.monthlyViews.value).toBe(1);
  });

  it("السحب: يتطلب تفعيل الإدارة، والإلغاء يعيد الماس مرة واحدة", async () => {
    const u = await makeUser(), other = await makeUser(), sa = await withRole("super_admin");
    await db.transaction((tx) => applyTx(tx, { userId: u.id, currency: "diamonds", amount: 20000, type: "admin_adjust", idempotencyKey: `t-${uniq()}` }));
    const req = { diamonds: 15000, method: { type: "paypal", details: { account: "x@example.test", holder: "X" } } };
    expect((await api("POST", "/creator/payouts", { token: u.token, body: req })).body.error.code).toBe("payout_not_eligible");
    await api("POST", "/admin/creator/grant", { token: sa.token, body: { username: u.username, reason: "اختبار" } });
    expect((await api("POST", "/creator/payouts", { token: u.token, body: req })).body.error.code).toBe("payout_not_eligible");
    expect((await api("POST", `/admin/creators/${u.id}`, { token: sa.token, body: { kycStatus: "verified", payoutEligible: true, reason: "تحققت من الهوية" } })).status).toBe(200);
    const p = await api("POST", "/creator/payouts", { token: u.token, body: req });
    expect(p.status).toBe(200);
    const bal = async () => (await api("GET", "/wallet", { token: u.token })).body.wallet.diamonds;
    expect(await bal()).toBe(5000);
    expect((await api("POST", `/creator/payouts/${p.body.payout.id}/cancel`, { token: other.token, body: {} })).status).toBe(404);
    const both = await Promise.all([1, 2].map(() => api("POST", `/creator/payouts/${p.body.payout.id}/cancel`, { token: u.token, body: {} })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await bal()).toBe(20000);
  });
});
