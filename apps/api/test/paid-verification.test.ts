import { beforeAll, describe, expect, it } from "vitest";
import { invalidateVerificationTypes } from "../src/lib/verification.js";
import { eq } from "drizzle-orm";
import { api, fixture, makeUser, readyMedia } from "./helpers.js";
import { db, schema } from "../src/db/index.js";

async function coins(userId: string, n: number) {
  await db.insert(schema.wallets).values({ userId, coins: n }).onConflictDoUpdate({ target: schema.wallets.userId, set: { coins: n } });
}
async function withRole(role: string) {
  const u = await makeUser();
  await db.update(schema.users).set({ adminRole: role as "admin" }).where(eq(schema.users.id, u.id));
  return u;
}
const key = () => `k_${Math.random().toString(36).slice(2, 12)}`;

describe("paid verification (WHSTO Verified)", () => {
  // الشراء بالعملات متاح فقط لنوع تضع له الإدارة سعراً بالعملات
  beforeAll(async () => { await db.update(schema.verificationTypes).set({ priceCoins: 700, benefits: { avatarFrame: true, searchBoost: true, videoLinks: true, reachBoost: true, liveExclusive: true, prioritySupport: true } }).where(eq(schema.verificationTypes.key, "premium")); invalidateVerificationTypes(); });
  it("the premium type is listed as purchasable with its price and all benefits; review types are not purchasable", async () => {
    const r = await api("GET", "/verification/types");
    const prem = r.body.items.find((t: { key: string }) => t.key === "premium");
    expect(prem).toMatchObject({ purchasable: true, priceCoins: 700, requestable: false });
    expect(prem.benefits).toMatchObject({ reachBoost: true, videoLinks: true, liveExclusive: true, prioritySupport: true });
    expect(r.body.items.find((t: { key: string }) => t.key === "official").purchasable).toBe(false);
  });

  it("buying debits coins atomically, grants the badge with an expiry, is idempotent, and extends on renewal", async () => {
    const u = await makeUser();
    const poor = await api("POST", "/verification/purchase", { token: u.token, body: { type: "premium", months: 1, idempotencyKey: key() } });
    expect(poor.status).toBe(400);
    expect(poor.body.error.code).toBe("insufficient_funds");
    expect((await api("GET", `/users/${u.username}`, { token: u.token })).body.profile.verifiedType).toBeFalsy();

    // نوع بالمراجعة لا يُشترى
    await coins(u.id, 5000);
    expect((await api("POST", "/verification/purchase", { token: u.token, body: { type: "official", months: 1, idempotencyKey: key() } })).body.error.code).toBe("not_purchasable");
    expect((await api("POST", "/verification/purchase", { token: u.token, body: { type: "premium", months: 2, idempotencyKey: key() } })).status).toBe(400);

    const k = key();
    const buy = await api("POST", "/verification/purchase", { token: u.token, body: { type: "premium", months: 1, idempotencyKey: k } });
    expect(buy.status).toBe(200);
    expect(buy.body).toMatchObject({ ok: true, replay: false, cost: 700, balance: 4300 });
    const p = (await api("GET", `/users/${u.username}`, { token: u.token })).body.profile;
    expect(p.verifiedType).toBe("premium");
    const until1 = new Date(p.verifiedUntil).getTime();
    expect(until1).toBeGreaterThan(Date.now() + 29 * 86400_000);

    // إعادة نفس الطلب (نقر مزدوج/انقطاع): لا خصم ثانٍ
    const again = await api("POST", "/verification/purchase", { token: u.token, body: { type: "premium", months: 1, idempotencyKey: k } });
    expect(again.body).toMatchObject({ replay: true, cost: 0 });
    expect((await api("GET", "/wallet", { token: u.token })).body.wallet.coins).toBe(4300);

    // التجديد يمدد من تاريخ الانتهاء الحالي
    const ext = await api("POST", "/verification/purchase", { token: u.token, body: { type: "premium", months: 3, idempotencyKey: key() } });
    expect(ext.body).toMatchObject({ cost: 2100, balance: 2200 });
    expect(new Date(ext.body.current.until).getTime()).toBeGreaterThan(until1 + 89 * 86400_000);

    const log = await db.select().from(schema.verificationLog).where(eq(schema.verificationLog.userId, u.id)).orderBy(schema.verificationLog.createdAt);
    expect(log.map((l) => [l.action, l.source])).toEqual([["grant", "purchase"], ["extend", "purchase"]]);
    const tx = await db.select().from(schema.walletTransactions).where(eq(schema.walletTransactions.userId, u.id));
    expect(tx.filter((t) => t.type === "subscription_spend").map((t) => t.amount).sort()).toEqual([-2100, -700]);
  });

  it("does not replace a review-based badge with a paid one", async () => {
    const vm = await withRole("verification_manager"), u = await makeUser();
    await api("PUT", `/admin/users/${u.id}/verification`, { token: vm.token, body: { type: "creator", months: 3, reason: "اختبار" } });
    await coins(u.id, 1000);
    const r = await api("POST", "/verification/purchase", { token: u.token, body: { type: "premium", months: 1, idempotencyKey: key() } });
    expect(r.status).toBe(409);
    expect((await api("GET", "/wallet", { token: u.token })).body.wallet.coins).toBe(1000);
  });

  it("video links: only for verified with the benefit, https only, reels/videos only, hidden when the badge lapses", async () => {
    const u = await makeUser(), viewer = await makeUser();
    const m = await readyMedia(u.token, fixture("clip.mp4"), "r.mp4");
    const link = { url: "https://shop.example.com/item?x=1", label: "اطلب الآن" };
    const denied = await api("POST", "/posts", { token: u.token, body: { type: "reel", body: "reel", mediaIds: [m.id], link } });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("verification_required");

    await coins(u.id, 700);
    await api("POST", "/verification/purchase", { token: u.token, body: { type: "premium", months: 1, idempotencyKey: key() } });
    expect((await api("POST", "/posts", { token: u.token, body: { type: "reel", body: "r", mediaIds: [m.id], link: { url: "javascript:alert(1)" } } })).body.error.code).toBe("invalid_link");
    expect((await api("POST", "/posts", { token: u.token, body: { type: "reel", body: "r", mediaIds: [m.id], link: { url: "http://plain.example.com" } } })).body.error.code).toBe("invalid_link");
    expect((await api("POST", "/posts", { token: u.token, body: { type: "text", body: "نص", link } })).body.error.code).toBe("link_video_only");

    const ok = await api("POST", "/posts", { token: u.token, body: { type: "reel", body: "reel", mediaIds: [m.id], link } });
    expect(ok.status).toBe(200);
    expect(ok.body.post.link).toEqual(link);
    const seen = await api("GET", `/posts/${ok.body.post.id}`, { token: viewer.token });
    expect(seen.body.post.link).toEqual(link);

    // التعديل: تغيير الرابط ثم إزالته
    const ed = await api("PATCH", `/posts/${ok.body.post.id}`, { token: u.token, body: { link: { url: "https://example.org/new" } } });
    expect(ed.status).toBe(200);

    // انتهاء التوثيق: الرابط لا يظهر
    await db.update(schema.users).set({ verifiedUntil: new Date(Date.now() - 1000) }).where(eq(schema.users.id, u.id));
    expect((await api("GET", `/posts/${ok.body.post.id}`, { token: viewer.token })).body.post.link).toBeNull();
    expect((await api("PATCH", `/posts/${ok.body.post.id}`, { token: u.token, body: { link: null } })).status).toBe(200);
  });

  it("live: verified hosts are featured first, can pin a comment, and their comments are highlighted", async () => {
    const plain = await makeUser(), vip = await makeUser(), viewer = await makeUser();
    await coins(vip.id, 700);
    await api("POST", "/verification/purchase", { token: vip.token, body: { type: "premium", months: 1, idempotencyKey: key() } });
    const mk = async (t: string) => {
      const l = (await api("POST", "/live", { token: t, body: { title: "بث" } })).body.live;
      expect((await api("POST", `/live/${l.id}/start`, { token: t })).status).toBe(200);
      return l.id as string;
    };
    const lp = await mk(plain.token), lv = await mk(vip.token);
    const list = (await api("GET", "/live", { token: viewer.token })).body.items;
    const iv = list.findIndex((x: { id: string }) => x.id === lv), ip = list.findIndex((x: { id: string }) => x.id === lp);
    expect(iv).toBeGreaterThanOrEqual(0);
    expect(iv).toBeLessThan(ip);
    expect(list[iv].featured).toBe(true);
    expect(list[ip].featured).toBe(false);

    await api("POST", `/live/${lv}/join`, { token: viewer.token });
    const c = (await api("POST", `/live/${lv}/comments`, { token: viewer.token, body: { body: "مرحبا" } })).body.comment;
    expect(c.highlight).toBe(false);
    const hc = (await api("POST", `/live/${lv}/comments`, { token: vip.token, body: { body: "أهلاً بالجميع" } })).body.comment;
    expect(hc.highlight).toBe(true);
    const hist = (await api("GET", `/live/${lv}/comments`, { token: viewer.token })).body.items;
    expect(hist.find((x: { id: string }) => x.id === hc.id).highlight).toBe(true);

    const pin = await api("POST", `/live/${lv}/pin`, { token: vip.token, body: { commentId: c.id } });
    expect(pin.body.pinned).toMatchObject({ id: c.id, body: "مرحبا" });
    expect((await api("GET", `/live/${lv}`, { token: viewer.token })).body.live.pinnedComment.id).toBe(c.id);
    expect((await api("POST", `/live/${lv}/pin`, { token: viewer.token, body: { commentId: c.id } })).status).toBe(403);
    // مضيف بلا الميزة لا يثبّت
    await api("POST", `/live/${lp}/join`, { token: viewer.token });
    const c2 = (await api("POST", `/live/${lp}/comments`, { token: viewer.token, body: { body: "hi" } })).body.comment;
    expect((await api("POST", `/live/${lp}/pin`, { token: plain.token, body: { commentId: c2.id } })).body.error.code).toBe("verification_required");
    expect((await api("POST", `/live/${lv}/pin`, { token: vip.token, body: { commentId: null } })).body.pinned).toBeNull();
  });

  it("support by email: everyone can write, verified requests are priority and come first for the support team, replies are emailed", async () => {
    const plain = await makeUser(), vip = await makeUser(), sup = await withRole("support"), nobody = await makeUser();
    await coins(vip.id, 700);
    await api("POST", "/verification/purchase", { token: vip.token, body: { type: "premium", months: 1, idempotencyKey: key() } });
    const a = await api("POST", "/support/requests", { token: plain.token, body: { subject: "مشكلة في الرفع", body: "لا أستطيع رفع فيديو طويل منذ أمس." } });
    expect(a.status).toBe(200);
    expect(a.body.request.priority).toBe(false);
    expect(a.body.confirmationSent).toBe(true);
    const b = await api("POST", "/support/requests", { token: vip.token, body: { subject: "سؤال عن الرابط", body: "كيف أضيف رابطاً على الريلز من التطبيق؟" } });
    expect(b.body.request.priority).toBe(true);
    expect((await api("GET", "/support/requests", { token: vip.token })).body).toMatchObject({ priority: true });

    expect((await api("GET", "/admin/support", { token: nobody.token })).status).toBe(403);
    const q = (await api("GET", "/admin/support", { token: sup.token })).body.items;
    const ib = q.findIndex((x: { id: string }) => x.id === b.body.request.id), ia = q.findIndex((x: { id: string }) => x.id === a.body.request.id);
    expect(ib).toBeGreaterThanOrEqual(0);
    expect(ib).toBeLessThan(ia);

    const rep = await api("POST", `/admin/support/${b.body.request.id}/reply`, { token: sup.token, body: { reply: "من محرر الريلز اختر «رابط».", close: true } });
    expect(rep.status).toBe(200);
    const mine = (await api("GET", "/support/requests", { token: vip.token })).body.items[0];
    expect(mine).toMatchObject({ status: "closed", reply: "من محرر الريلز اختر «رابط»." });
    const n = (await api("GET", "/notifications", { token: vip.token })).body.items;
    expect(n.some((x: { type: string }) => x.type === "support_reply")).toBe(true);
  });
});
