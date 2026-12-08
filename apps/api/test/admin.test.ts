import { describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import { api, makeUser, uniq } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { applyTx } from "../src/lib/wallet.js";

async function withRole(role: string) {
  const u = await makeUser();
  await db.update(schema.users).set({ adminRole: role as "admin" }).where(eq(schema.users.id, u.id));
  return u;
}

describe("لوحة الإدارة و RBAC", () => {
  it("الصلاحيات تُفرض حسب الدور", async () => {
    const plain = await makeUser(), mod = await withRole("moderator"), fin = await withRole("finance_manager");
    expect((await api("GET", "/admin/dashboard", { token: plain.token })).status).toBe(403);
    const d = await api("GET", "/admin/dashboard", { token: mod.token });
    expect(d.status).toBe(200);
    expect(d.body.revenue30d).toBeNull(); // المشرف لا يرى المالية
    expect((await api("GET", "/admin/finance/payments", { token: mod.token })).status).toBe(403);
    expect((await api("GET", "/admin/finance/payments", { token: fin.token })).status).toBe(200);
    expect((await api("GET", "/admin/users", { token: fin.token })).status).toBe(200);
    expect((await api("POST", `/admin/users/${plain.id}/status`, { token: fin.token, body: { action: "ban", reason: "spam" } })).status).toBe(403);
    expect((await api("GET", "/admin/me", { token: mod.token })).body.permissions).toContain("reports.handle");
  });

  it("الحظر يُبطل الجلسات فوراً ويُسجَّل في سجل تدقيق غير قابل للتعديل", async () => {
    const mod = await withRole("moderator"), target = await makeUser(), sa = await withRole("super_admin");
    expect((await api("GET", "/auth/me", { token: target.token })).status).toBe(200);
    expect((await api("POST", `/admin/users/${target.id}/status`, { token: mod.token, body: { action: "ban", reason: "abuse" } })).status).toBe(200);
    expect((await api("GET", "/auth/me", { token: target.token })).status).toBe(401);
    expect((await api("POST", `/admin/users/${sa.id}/status`, { token: mod.token, body: { action: "suspend", reason: "x x" } })).status).toBe(403);
    const audit = await api("GET", `/admin/audit?targetId=${target.id}`, { token: sa.token });
    expect(audit.body.items[0].action).toBe("user.ban");
    expect(audit.body.items[0].before.status).toBe("active");
    await expect(db.execute(sql`UPDATE audit_logs SET action = 'tampered' WHERE target_id = ${target.id}`)).rejects.toThrow();
    await expect(db.execute(sql`DELETE FROM audit_logs WHERE target_id = ${target.id}`)).rejects.toThrow();
  });

  it("تعيين الأدوار: super_admin فقط يمنح super_admin، ولا أحد يغير دوره", async () => {
    const admin = await withRole("admin"), sa = await withRole("super_admin"), u = await makeUser();
    expect((await api("POST", `/admin/users/${u.id}/role`, { token: admin.token, body: { role: "moderator" } })).status).toBe(403); // admin لا يملك users.roles
    expect((await api("POST", `/admin/users/${u.id}/role`, { token: sa.token, body: { role: "moderator" } })).status).toBe(200);
    expect((await api("POST", `/admin/users/${sa.id}/role`, { token: sa.token, body: { role: null } })).status).toBe(403);
  });

  it("معالجة البلاغ تحذف المحتوى وتغلق كل البلاغات على نفس الهدف", async () => {
    const author = await makeUser(), r1 = await makeUser(), r2 = await makeUser(), mod = await withRole("moderator");
    const p = await api("POST", "/posts", { token: author.token, body: { type: "text", body: "محتوى مخالف" } });
    const pid = p.body.post.id;
    for (const r of [r1, r2]) await api("POST", "/reports", { token: r.token, body: { targetType: "post", targetId: pid, reason: "spam" } });
    const list = await api("GET", "/admin/reports", { token: mod.token });
    const rep = list.body.items.find((i: any) => i.targetId === pid);
    expect(rep).toBeTruthy();
    expect((await api("POST", `/admin/reports/${rep.id}/resolve`, { token: mod.token, body: { action: "remove_content", note: "مخالف للإرشادات" } })).status).toBe(200);
    expect((await api("GET", `/posts/${pid}`, { token: r1.token })).status).toBe(404);
    const left = await db.select().from(schema.reports).where(eq(schema.reports.targetId, pid));
    expect(left.every((x) => x.status === "actioned")).toBe(true);
  });

  it("التوثيق: قرار المدير يمنح الشارة، والاطلاع على الوثائق مُسجَّل", async () => {
    const u = await makeUser(), vm = await withRole("verification_manager"), sup = await withRole("support");
    const [m] = await db.insert(schema.media).values({ ownerId: u.id, kind: "image", mime: "image/png", size: 10, storageKey: `t/${uniq()}`, isPrivate: true, status: "ready", variants: { lg: "x.webp" } }).returning();
    const [v] = await db.insert(schema.verificationRequests).values({ userId: u.id, category: "creator", legalName: "Test Person", country: "MA" }).returning();
    await db.insert(schema.verificationDocuments).values({ requestId: v.id, mediaId: m.id, kind: "id_front" });
    const asSupport = await api("GET", `/admin/verifications/${v.id}`, { token: sup.token });
    expect(asSupport.body.documents[0].restricted).toBe(true);
    const asVm = await api("GET", `/admin/verifications/${v.id}`, { token: vm.token });
    expect(asVm.body.documents[0].media.urls.lg).toContain("sig=");
    expect((await api("POST", `/admin/verifications/${v.id}/decide`, { token: sup.token, body: { decision: "approved", reason: "ok ok" } })).status).toBe(403);
    expect((await api("POST", `/admin/verifications/${v.id}/decide`, { token: vm.token, body: { decision: "approved", reason: "هوية مطابقة" } })).status).toBe(200);
    const [after] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
    expect(after.verifiedType).toBe("creator");
    const logs = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.targetId, v.id));
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["verification.documents_viewed", "verification.approved"]));
  });

  it("المالية: رفض السحب يعيد الماس، والمطابقة سليمة", async () => {
    const creator = await makeUser(), fin = await withRole("finance_manager");
    await db.insert(schema.creatorProfiles).values({ userId: creator.id, status: "active", payoutEligible: true, kycStatus: "verified" });
    await db.transaction((tx) => applyTx(tx, { userId: creator.id, currency: "diamonds", amount: 20000, type: "admin_adjust", idempotencyKey: `t-${uniq()}` }));
    const pr = await api("POST", "/creator/payouts", { token: creator.token, body: { diamonds: 10000, method: { type: "paypal", details: { email: "c@x.test" } } } });
    expect(pr.status).toBe(200);
    expect((await api("GET", "/wallet", { token: creator.token })).body.wallet.diamonds).toBe(10000);
    const pid = pr.body.payout.id;
    expect((await api("POST", `/admin/payouts/${pid}/mark_paid`, { token: fin.token, body: { reference: "r1" } })).status).toBe(409);
    expect((await api("POST", `/admin/payouts/${pid}/reject`, { token: fin.token, body: { reason: "بيانات الدفع غير صحيحة" } })).status).toBe(200);
    expect((await api("GET", "/wallet", { token: creator.token })).body.wallet.diamonds).toBe(20000);
    const rec = await api("GET", "/admin/finance/reconciliation", { token: fin.token });
    expect(rec.body.walletMismatches).toEqual([]);
  });

  it("الموقع: لا أزرار تحميل لتطبيق غير منشور، والصفحات تُدار من اللوحة", async () => {
    const cm = await withRole("content_manager");
    expect((await api("PUT", "/admin/site/settings/apps", { token: cm.token, body: { android: { published: true }, ios: { published: false } } })).status).toBe(400);
    await api("PUT", "/admin/site/settings/apps", { token: cm.token, body: { android: { published: false }, ios: { published: false } } });
    const cfg = await api("GET", "/site/config");
    expect(cfg.body.apps.android.published).toBe(false);
    expect(cfg.body.apps.android.url).toBeUndefined();
    await api("PUT", "/admin/site/pages/privacy/ar", { token: cm.token, body: { title: "سياسة الخصوصية", body: "# الخصوصية" } });
    const page = await api("GET", "/site/pages/privacy?locale=fr");
    expect(page.body.page.title).toBe("سياسة الخصوصية"); // يعود للمتاح عند غياب الترجمة
  });
});

describe("الإدارة: المكالمات والألعاب والهدايا والإحصاءات الحية", () => {
  it("المشرف يرى المكالمات الجارية وينهيها، والمدير المالي يرى الهدايا مع استخدامها، ولوحة المعلومات تعرض النشاط الحي", async () => {
    const mod = await withRole("moderator"), fin = await withRole("finance_manager"), a = await makeUser(), b = await makeUser();
    await api("POST", `/users/${b.id}/follow`, { token: a.token });
    await api("POST", `/users/${a.id}/follow`, { token: b.token });
    const conv = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
    const call = await api("POST", "/calls", { token: a.token, body: { conversationId: conv.body.conversation.id, media: "voice" } });
    expect(call.status).toBe(200);
    const id = call.body.call.id;

    const plain = await makeUser();
    expect((await api("GET", "/admin/calls", { token: plain.token })).status).toBe(403);
    const list = await api("GET", "/admin/calls", { token: mod.token });
    expect(list.status).toBe(200);
    const row = list.body.items.find((c: { id: string }) => c.id === id);
    expect(row).toMatchObject({ status: "ringing", media: "voice", invited: 2, inCall: 1 });
    expect(row.initiator.id).toBe(a.id);
    expect(row.roomName).toBeUndefined();

    const dash = await api("GET", "/admin/dashboard", { token: mod.token });
    expect(dash.body.stats.callsActive).toBeGreaterThanOrEqual(1);
    for (const k of ["voiceRoomsOpen", "calls24h", "gamesActive", "games24h", "gifts24h", "giftCoins24h"]) expect(dash.body.stats).toHaveProperty(k);

    expect((await api("POST", `/admin/calls/${id}/end`, { token: fin.token, body: { reason: "stuck call" } })).status).toBe(403);
    expect((await api("POST", `/admin/calls/${id}/end`, { token: mod.token, body: {} })).status).toBe(400); // السبب إلزامي
    expect((await api("POST", `/admin/calls/${id}/end`, { token: mod.token, body: { reason: "stuck call" } })).status).toBe(200);
    expect((await api("GET", `/calls/${id}`, { token: a.token })).body.call.status).toBe("ended");
    expect((await api("GET", "/admin/calls", { token: mod.token })).body.items.some((c: { id: string }) => c.id === id)).toBe(false);
    expect((await api("GET", "/admin/calls?status=all", { token: mod.token })).body.items.some((c: { id: string }) => c.id === id)).toBe(true);

    expect((await api("GET", "/admin/games/sessions", { token: mod.token })).status).toBe(200);
    expect((await api("GET", "/admin/gifts", { token: mod.token })).status).toBe(403);
    const created = await api("POST", "/admin/gifts", { token: fin.token, body: { slug: `t-${uniq()}`.slice(0, 40).toLowerCase(), name: { ar: "وردة", en: "Rose", fr: "Rose" }, priceCoins: 10, iconUrl: "/assets/gifts/rose.svg", active: false } });
    expect(created.status).toBe(200);
    const gifts = await api("GET", "/admin/gifts", { token: fin.token });
    expect(gifts.status).toBe(200);
    // القائمة الإدارية تشمل الهدايا الموقوفة مع استخدامها في آخر 30 يوماً
    expect(gifts.body.items.find((g: { id: string }) => g.id === created.body.gift.id)).toMatchObject({ active: false, sends30d: 0, coins30d: 0 });
  });
});
