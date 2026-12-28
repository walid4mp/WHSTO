// المرحلة 8: باقات الاشتراك والمحفظة — شراء بالعملات، عدم التكرار، الترقية بالأيام المتبقية، التجديد والسماح والانتهاء،
// المزايا والحدود، الإدارة والصلاحيات، تفاصيل الحركات والاعتراضات.
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { api, makeUser, uniq } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { applyTx } from "../src/lib/wallet.js";
import { invalidatePlans, seedPlans, sweepSubscriptions } from "../src/lib/plans.js";

type U = Awaited<ReturnType<typeof makeUser>>;
const S = schema.userSubscriptions, E = schema.subscriptionEvents;
let admin: U, mod: U;
const DAY = 86400_000;
const fund = (u: U, coins: number) => db.transaction((tx) => applyTx(tx, { userId: u.id, currency: "coins", amount: coins, type: "admin_adjust", idempotencyKey: `t-${uniq()}`, note: "test" }));
const coins = async (u: U) => (await api("GET", "/wallet", { token: u.token })).body.wallet.coins as number;
const buy = (u: U, planKey: string, key = `k-${uniq()}`) => api("POST", "/subscriptions/purchase", { token: u.token, body: { planKey, idempotencyKey: key } });
const live = async (u: U) => (await db.select().from(S).where(and(eq(S.userId, u.id), sql`${S.status} IN ('active', 'grace')`)));
const setPlan = async (key: string, body: Record<string, unknown>) => { const r = await api("PATCH", `/admin/subscriptions/plans/${key}`, { token: admin.token, body }); expect(r.status).toBe(200); return r.body.plan; };
const shift = async (u: U, ms: number) => { // يحرّك نهاية المدة إلى الماضي/المستقبل لمحاكاة مرور الوقت
  await db.update(S).set({ currentPeriodEnd: sql`now() + make_interval(secs => ${ms / 1000})` }).where(and(eq(S.userId, u.id), sql`${S.status} IN ('active', 'grace')`));
  await db.update(schema.users).set({ planUntil: sql`now() + make_interval(secs => ${ms / 1000})` }).where(eq(schema.users.id, u.id));
};
const notes = async (u: U, action: string) => (await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, u.id), eq(schema.notifications.type, "plan_sub"), sql`${schema.notifications.data}->>'action' = ${action}`))).length;

beforeAll(async () => {
  await seedPlans();
  admin = await makeUser(); mod = await makeUser();
  await db.update(schema.users).set({ adminRole: "admin" }).where(eq(schema.users.id, admin.id));
  await db.update(schema.users).set({ adminRole: "moderator" }).where(eq(schema.users.id, mod.id));
  // أسعار ثابتة للاختبار (الباقات تُنشأ معطّلة افتراضياً)
  await setPlan("plus", { active: true, priceCoins: 300, periodDays: 30, renewal: "auto", graceDays: 3, notifyDaysBefore: 3 });
  await setPlan("premium", { active: true, priceCoins: 900, periodDays: 30, renewal: "auto", graceDays: 3 });
  await setPlan("creator", { active: false });
  invalidatePlans();
});

describe("باقات الاشتراك", () => {
  it("البذرة: free/plus/premium/creator، والمعطّلة لا تُعرض للشراء لكن شارتها معروفة", async () => {
    const r = await api("GET", "/subscriptions/plans");
    const keys = r.body.items.map((p: { key: string }) => p.key);
    expect(keys).toEqual(expect.arrayContaining(["free", "plus", "premium"]));
    expect(keys).not.toContain("creator");
    expect(r.body.badges.map((b: { key: string }) => b.key)).toContain("creator");
    expect(r.body.items.find((p: { key: string }) => p.key === "free").purchasable).toBe(false);
    const u = await makeUser(); await fund(u, 5000);
    expect((await buy(u, "creator")).body.error.code).toBe("plan_not_purchasable");
    expect((await buy(u, "free")).body.error.code).toBe("plan_not_purchasable");
  });

  it("بلا رصيد كافٍ: لا اشتراك ولا خصم ولا شارة", async () => {
    const u = await makeUser(); await fund(u, 100);
    const r = await buy(u, "plus");
    expect(r.status).toBe(400); expect(r.body.error.code).toBe("insufficient_funds");
    expect(await coins(u)).toBe(100);
    expect(await live(u)).toHaveLength(0);
    expect((await api("GET", `/users/${u.username}`)).body.profile.plan).toBeNull();
  });

  it("الشراء يخصم مرة واحدة حتى مع تكرار الطلب، ويفعّل الشارة والحدود", async () => {
    const u = await makeUser(); await fund(u, 1000);
    const key = `buy-${uniq()}`;
    const [a, b] = await Promise.all([buy(u, "plus", key), buy(u, "plus", key)]);
    expect([a.status, b.status].sort()).toEqual([200, 200]);
    expect(await coins(u)).toBe(700);
    expect(await live(u)).toHaveLength(1);
    const again = await buy(u, "plus", key);
    expect(again.body.replay).toBe(true);
    expect(await coins(u)).toBe(700);
    const me = (await api("GET", "/me/subscription", { token: u.token })).body;
    expect(me.subscription.planKey).toBe("plus"); expect(me.subscription.autoRenew).toBe(true);
    expect(me.limits).toEqual({ storyDurationSec: 30, storyStickers: 15 });
    expect(me.history[0].action).toBe("purchase");
    expect((await api("GET", `/users/${u.username}`)).body.profile.plan).toBe("plus");
    // الحركة: تفاصيل مع المرجع والاشتراك المرتبط؛ ومستخدم آخر لا يراها
    const tx = (await api("GET", "/wallet/transactions?type=subscription_spend", { token: u.token })).body.items[0];
    const d = await api("GET", `/wallet/transactions/${tx.id}`, { token: u.token });
    expect(d.body.transaction.amount).toBe(-300); expect(d.body.transaction.reference).toMatch(/^TX-/);
    expect(d.body.related).toMatchObject({ kind: "subscription", planKey: "plus" });
    expect((await api("GET", `/wallet/transactions/${tx.id}`, { token: admin.token })).status).toBe(404);
  });

  it("طلبات متزامنة كثيرة بالمفتاح نفسه: شراء واحد بخصم واحد ومدة واحدة، بلا تجديد مجاني", async () => {
    for (let round = 0; round < 4; round++) {
      const u = await makeUser(); await fund(u, 1000);
      // الجولات الزوجية: شراء أول؛ الفردية: تجديد مبكر لاشتراك قائم (المسار الآخر)
      if (round % 2) expect((await buy(u, "plus")).status).toBe(200);
      const before = await coins(u);
      const key = `race-${uniq()}`;
      const rs = await Promise.all(Array.from({ length: 8 }, () => buy(u, "plus", key)));
      expect(rs.every((r) => r.status === 200)).toBe(true);
      expect(await coins(u)).toBe(before - 300);
      const subs = await live(u);
      expect(subs).toHaveLength(1);
      const days = (subs[0].currentPeriodEnd.getTime() - Date.now()) / 86_400_000;
      expect(Math.round(days)).toBe(round % 2 ? 60 : 30);
      const ev = (await db.select().from(schema.subscriptionEvents).where(eq(schema.subscriptionEvents.userId, u.id))).map((e) => e.action);
      expect(ev.filter((a) => a === "purchase" || a === "renew")).toHaveLength(round % 2 ? 2 : 1);
    }
  });

  it("حدود القصص: الحساب المجاني 15 ثانية، المشترك في Plus حتى 30", async () => {
    const free = await makeUser(), plus = await makeUser(); await fund(plus, 300);
    expect((await buy(plus, "plus")).status).toBe(200);
    const story = (u: U, durationSec: number) => api("POST", "/stories", { token: u.token, body: { type: "text", text: "قصة", background: "#123456", durationSec } });
    const f = await story(free, 30);
    expect(f.status).toBe(400); expect(f.body.error.code).toBe("story_duration_limit"); expect(f.body.error.details.max).toBe(15);
    expect((await story(free, 15)).status).toBe(200);
    expect((await story(plus, 30)).status).toBe(200);
    expect((await story(plus, 45)).body.error.code).toBe("story_duration_limit");
  });

  it("التجديد المبكر يمدّ من نهاية المدة، والترقية تحوّل الأيام المتبقية إلى الباقة الجديدة", async () => {
    const u = await makeUser(); await fund(u, 3000);
    await buy(u, "plus");
    const end1 = (await live(u))[0].currentPeriodEnd.getTime();
    await buy(u, "plus");
    const end2 = (await live(u))[0].currentPeriodEnd.getTime();
    expect(Math.round((end2 - end1) / DAY)).toBe(30);
    expect(await coins(u)).toBe(2400);
    // ~60 يوماً متبقية من Plus (300 لكل 30 يوماً = 10/يوم) → Premium (30/يوم) = ~20 يوماً إضافية
    const r = await buy(u, "premium");
    expect(r.body.action).toBe("change");
    const subs = await live(u);
    expect(subs).toHaveLength(1); expect(subs[0].planKey).toBe("premium");
    const days = (subs[0].currentPeriodEnd.getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(49); expect(days).toBeLessThan(51);
    expect(await coins(u)).toBe(1500);
    const old = await db.select().from(S).where(and(eq(S.userId, u.id), eq(S.planKey, "plus")));
    expect(old[0].status).toBe("canceled");
    // مزايا Premium تُطبَّق في المكان نفسه: صورة متحركة وخلفيات + إحصائيات متقدمة
    const prof = (await api("GET", `/users/${u.username}`, { token: u.token })).body.profile;
    expect(prof.perks.animatedAvatar).toBe(true);
    expect(prof.perks.backgroundKinds).toEqual(expect.arrayContaining(["gradient", "animated_image"]));
    expect((await api("GET", "/me/analytics?days=30", { token: u.token })).status).toBe(200);
  });

  it("الإحصائيات المتقدمة مرفوضة بلا باقة تمنحها", async () => {
    const u = await makeUser();
    const r = await api("GET", "/me/analytics", { token: u.token });
    expect(r.status).toBe(403); expect(r.body.error.code).toBe("plan_required");
  });

  it("إيقاف التجديد واستئنافه مسجّلان", async () => {
    const u = await makeUser(); await fund(u, 300); await buy(u, "plus");
    expect((await api("POST", "/subscriptions/renewal", { token: u.token, body: { autoRenew: false } })).body.subscription.autoRenew).toBe(false);
    expect((await api("POST", "/subscriptions/renewal", { token: u.token, body: { autoRenew: true } })).body.subscription.autoRenew).toBe(true);
    const ev = await db.select({ a: E.action }).from(E).where(eq(E.userId, u.id));
    expect(ev.map((e) => e.a)).toEqual(expect.arrayContaining(["cancel_renewal", "resume"]));
  });

  it("المهمة الدورية: إشعار مرة قبل الانتهاء، تجديد تلقائي بخصم واحد، سماح عند نقص الرصيد، ثم انتهاء", async () => {
    const rich = await makeUser(), poor = await makeUser(), off = await makeUser();
    for (const u of [rich, poor, off]) { await fund(u, 300); expect((await buy(u, "plus")).status).toBe(200); }
    await fund(rich, 300);
    await api("POST", "/subscriptions/renewal", { token: off.token, body: { autoRenew: false } });
    for (const u of [rich, poor, off]) await shift(u, 2 * DAY);
    await sweepSubscriptions(); await sweepSubscriptions();
    for (const u of [rich, poor, off]) expect(await notes(u, "expiring")).toBe(1);
    for (const u of [rich, poor, off]) await shift(u, -60_000);
    await Promise.all([sweepSubscriptions(), sweepSubscriptions()]);
    // الغني: جُدِّد بخصم واحد فقط
    expect(await coins(rich)).toBe(0);
    const rs = (await live(rich))[0];
    expect(rs.status).toBe("active"); expect((rs.currentPeriodEnd.getTime() - Date.now()) / DAY).toBeGreaterThan(29);
    expect(await notes(rich, "renewed")).toBe(1);
    // الفقير: فترة سماح والمزايا باقية
    const ps = (await live(poor))[0];
    expect(ps.status).toBe("grace");
    expect((await api("GET", `/users/${poor.username}`)).body.profile.plan).toBe("plus");
    expect(await notes(poor, "renew_failed")).toBe(1);
    // من أوقف التجديد: انتهى دون خصم
    expect(await live(off)).toHaveLength(0);
    expect(await coins(off)).toBe(0);
    expect((await api("GET", `/users/${off.username}`)).body.profile.plan).toBeNull();
    expect(await notes(off, "expired")).toBe(1);
    // الفقير يشحن أثناء السماح → يُجدَّد في الدورة التالية
    await fund(poor, 300); await sweepSubscriptions();
    expect((await live(poor))[0].status).toBe("active"); expect(await coins(poor)).toBe(0);
    // بعد انتهاء فترة السماح دون رصيد → ينتهي
    const late = await makeUser(); await fund(late, 300); await buy(late, "plus");
    await db.update(S).set({ currentPeriodEnd: sql`now() - interval '4 days'`, status: "grace" }).where(eq(S.userId, late.id));
    await sweepSubscriptions();
    expect(await live(late)).toHaveLength(0);
    expect((await db.select({ k: schema.users.planKey }).from(schema.users).where(eq(schema.users.id, late.id)))[0].k).toBeNull();
  });

  it("باقة يدوية التجديد أو موقوفة لا تُجدَّد تلقائياً، ومشتركوها يحتفظون بها حتى نهاية المدة", async () => {
    const key = `p${uniq()}`.slice(0, 20);
    expect((await api("POST", "/admin/subscriptions/plans", { token: admin.token, body: { key, name: { ar: "خاصة" }, priceCoins: 50, periodDays: 7, renewal: "manual", active: true, benefits: { badge: true } } })).status).toBe(200);
    invalidatePlans();
    const u = await makeUser(); await fund(u, 200);
    expect((await buy(u, key)).status).toBe(200);
    expect((await live(u))[0].autoRenew).toBe(false);
    expect((await api("POST", "/subscriptions/renewal", { token: u.token, body: { autoRenew: true } })).body.error.code).toBe("renewal_not_available");
    await setPlan(key, { active: false }); invalidatePlans();
    expect((await api("GET", `/users/${u.username}`)).body.profile.plan).toBe(key);
    expect((await buy(u, key)).body.error.code).toBe("plan_not_purchasable");
    await shift(u, -1000); await sweepSubscriptions();
    expect(await live(u)).toHaveLength(0); expect(await coins(u)).toBe(150);
  });

  it("الإدارة: صلاحيات، منح وتمديد وسحب مسجّلة في السجل والتدقيق", async () => {
    const u = await makeUser();
    expect((await api("GET", "/admin/subscriptions/plans", { token: u.token })).status).toBe(403);
    expect((await api("POST", "/admin/subscriptions/grant", { token: mod.token, body: { userId: u.id, planKey: "plus", days: 10, reason: "اختبار المشرف" } })).status).toBe(403);
    expect((await api("POST", "/admin/subscriptions/grant", { token: admin.token, body: { userId: u.id, planKey: "plus", days: 10, reason: "تعويض عن عطل" } })).status).toBe(200);
    expect((await api("POST", "/admin/subscriptions/grant", { token: admin.token, body: { userId: u.id, planKey: "plus", days: 5, reason: "تمديد إضافي" } })).status).toBe(200);
    const s = (await live(u))[0];
    expect(s.provider).toBe("admin"); expect(Math.round((s.currentPeriodEnd.getTime() - Date.now()) / DAY)).toBe(15);
    expect(await coins(u)).toBe(0);
    const st = (await api("GET", `/admin/users/${u.id}/subscription`, { token: admin.token })).body;
    expect(st.history.map((e: { action: string }) => e.action)).toEqual(["admin_extend", "admin_grant"]);
    expect((await api("GET", "/admin/subscriptions/stats", { token: admin.token })).body.stats.active).toBeGreaterThan(0);
    expect((await api("POST", "/admin/subscriptions/revoke", { token: admin.token, body: { userId: u.id, reason: "مخالفة الشروط" } })).status).toBe(200);
    expect(await live(u)).toHaveLength(0);
    const aud = await db.select({ a: schema.auditLogs.action }).from(schema.auditLogs).where(eq(schema.auditLogs.targetId, u.id));
    expect(aud.map((x) => x.a)).toEqual(expect.arrayContaining(["subscription.admin_grant", "subscription.admin_extend", "subscription.admin_revoke"]));
    // الحدود محصورة بسقف الخادم
    expect((await api("PATCH", "/admin/subscriptions/plans/plus", { token: admin.token, body: { limits: { storyDurationSec: 600 } } })).status).toBe(400);
  });

  it("الاستعادة تعيد بناء الشارة من سجلات الخادم", async () => {
    const u = await makeUser(); await fund(u, 300); await buy(u, "plus");
    await db.update(schema.users).set({ planKey: null, planUntil: null }).where(eq(schema.users.id, u.id));
    expect((await api("GET", `/users/${u.username}`)).body.profile.plan).toBeNull();
    const r = await api("POST", "/subscriptions/restore", { token: u.token });
    expect(r.body.subscription.planKey).toBe("plus");
    expect((await api("GET", `/users/${u.username}`)).body.profile.plan).toBe("plus");
  });
});

describe("اعتراضات المحفظة وتسويتها", () => {
  it("المستخدم يعترض على حركته فقط، مرة واحدة مفتوحة، والإدارة تسوّي بتعديل رصيد لا يتكرر", async () => {
    const u = await makeUser(), other = await makeUser();
    await fund(u, 300); await buy(u, "plus");
    const tx = (await api("GET", "/wallet/transactions?type=subscription_spend", { token: u.token })).body.items[0];
    expect((await api("POST", "/wallet/disputes", { token: other.token, body: { walletTxId: tx.id, reason: "subscription_issue", details: "لم تظهر المزايا بعد الشراء" } })).status).toBe(404);
    const d = await api("POST", "/wallet/disputes", { token: u.token, body: { walletTxId: tx.id, reason: "subscription_issue", details: "لم تظهر المزايا بعد الشراء" } });
    expect(d.status).toBe(200);
    expect((await api("POST", "/wallet/disputes", { token: u.token, body: { walletTxId: tx.id, reason: "other", details: "تكرار الاعتراض نفسه" } })).body.error.code).toBe("dispute_already_open");
    expect((await api("GET", `/wallet/transactions/${tx.id}`, { token: u.token })).body.openDispute.id).toBe(d.body.dispute.id);
    expect((await api("GET", "/admin/finance/disputes", { token: mod.token })).status).toBe(403);
    const list = (await api("GET", "/admin/finance/disputes", { token: admin.token })).body.items;
    const row = list.find((x: { id: string }) => x.id === d.body.dispute.id);
    expect(row.transaction.amount).toBe(-300);
    const res = await api("POST", `/admin/finance/disputes/${d.body.dispute.id}/resolve`, { token: admin.token, body: { status: "resolved", resolution: "تعويض بعد التحقق", adjustCoins: 300 } });
    expect(res.status).toBe(200);
    expect(await coins(u)).toBe(300);
    expect((await api("POST", `/admin/finance/disputes/${d.body.dispute.id}/resolve`, { token: admin.token, body: { status: "resolved", resolution: "مرة ثانية", adjustCoins: 300 } })).body.error.code).toBe("dispute_closed");
    expect(await coins(u)).toBe(300);
    const mine = (await api("GET", "/wallet/disputes", { token: u.token })).body.items[0];
    expect(mine).toMatchObject({ status: "resolved", adjustCoins: 300 });
    const n = await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, u.id), eq(schema.notifications.type, "wallet_dispute")));
    expect(n).toHaveLength(1);
    const adm = (await api("GET", `/admin/finance/transactions?userId=${u.id}`, { token: admin.token })).body.items;
    expect(adm.map((t: { type: string }) => t.type)).toEqual(expect.arrayContaining(["subscription_spend", "admin_adjust"]));
  });
});

describe("سجل المحفظة حسب الفئة", () => {
  it("الفئات تفصل الاشتراكات عن التعديلات", async () => {
    const u = await makeUser(); await fund(u, 300); await buy(u, "plus");
    const subs = (await api("GET", "/wallet/transactions?category=subscriptions", { token: u.token })).body.items;
    expect(subs.map((t: { type: string }) => t.type)).toEqual(["subscription_spend"]);
    const adj = (await api("GET", "/wallet/transactions?category=adjustments", { token: u.token })).body.items;
    expect(adj.map((t: { type: string }) => t.type)).toEqual(["admin_adjust"]);
    expect((await api("GET", "/wallet/transactions?category=bogus", { token: u.token })).status).toBe(400);
  });
});
