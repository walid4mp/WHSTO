import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { api, getApp, lastCode, makeUser, uniq, pngBuffer } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { syncBuiltinAssets } from "../src/lib/identity.js";
import { phoneHash } from "../src/modules/discovery.js";

async function register(body: Record<string, unknown>, headers: Record<string, string> = {}) {
  const a = await getApp();
  const id = uniq();
  const email = `id${id}@whsto.test`;
  const res = await a.inject({ method: "POST", url: "/v1/auth/register", headers: { "content-type": "application/json", ...headers },
    payload: JSON.stringify({ email, password: "Passw0rd!x", username: `id${id}`.slice(0, 30), displayName: `Id ${id}`, birthDate: "1996-02-02", acceptTerms: true, ...body }) });
  const json = res.json();
  if (res.statusCode !== 200) throw new Error(JSON.stringify(json));
  await api("POST", "/auth/verify-contact", { token: json.accessToken, body: { code: lastCode(email) } });
  return { id: json.user.id as string, token: json.accessToken as string, user: json.user, email };
}
const withRole = async (role: string) => { const u = await makeUser(); await db.update(schema.users).set({ adminRole: role as "admin" }).where(eq(schema.users.id, u.id)); return u; };

beforeAll(async () => { await getApp(); await syncBuiltinAssets(); });
// الإعدادات العامة مشتركة بين ملفات الاختبار: تُعاد للقيم الافتراضية
afterAll(async () => { await db.delete(schema.siteSettings).where(sql`${schema.siteSettings.key} IN ('creator.rules', 'reco.weights', 'wallet.mobile')`); });

describe("صور WHSTO والجنس والدولة عند التسجيل", () => {
  it("تُسجل الصور المضمنة: ذكور وإناث وعامة وصور الحالات منفصلة", async () => {
    const r = await api("GET", "/avatars/library");
    const cats = new Set(r.body.items.map((x: { category: string }) => x.category));
    expect(cats).toEqual(new Set(["male", "female", "neutral"]));
    expect(r.body.items.length).toBeGreaterThanOrEqual(80);
    expect(r.body.items.every((x: { url: string }) => x.url.includes("/static/avatars/"))).toBe(true);
    const st = await api("GET", "/account-status-assets");
    expect(Object.keys(st.body.items).sort()).toEqual(["access_denied", "banned", "blocked", "closed", "deleted", "disabled", "locked", "private", "restricted", "review", "session_expired", "suspended"]);
    const a = await getApp();
    const img = await a.inject({ method: "GET", url: new URL(st.body.items.banned).pathname });
    expect(img.statusCode).toBe(200);
  });

  it("ذكر يحصل على صورة ذكور، أنثى على صورة إناث، وعدم الإفصاح على صورة عامة؛ وتبقى بعد إعادة الدخول", async () => {
    const lib = (await api("GET", "/avatars/library")).body.items as Array<{ id: string; category: string }>;
    const cat = (id: string) => lib.find((x) => x.id === id)?.category;
    const m = await register({ gender: "male" }), f = await register({ gender: "female" }), n = await register({ gender: "unspecified" });
    expect(cat(m.user.avatarAssetId)).toBe("male");
    expect(cat(f.user.avatarAssetId)).toBe("female");
    expect(cat(n.user.avatarAssetId)).toBe("neutral");
    expect(m.user.gender).toBe("male");
    const login = await api("POST", "/auth/login", { body: { identifier: m.email, password: "Passw0rd!x" } });
    expect(login.body.user.avatarUrl).toBe(m.user.avatarUrl);
    expect((await api("GET", "/auth/me", { token: login.body.accessToken })).body.user.avatarUrl).toBe(m.user.avatarUrl);
  });

  it("التوزيع متساوٍ: 12 حساب أنثى متتالية تحصل على 12 صورة مختلفة", async () => {
    const ids = new Set<string>();
    for (let i = 0; i < 12; i++) ids.add((await register({ gender: "female" })).user.avatarAssetId);
    expect(ids.size).toBe(12);
  });

  it("الدولة: من ترويسة IP أولاً ثم منطقة الجهاز؛ ولا دولة إن غاب الاثنان", async () => {
    const ip = await register({ deviceRegion: "FR" }, { "cf-ipcountry": "DZ" });
    expect([ip.user.country, ip.user.countrySource]).toEqual(["DZ", "ip"]);
    const dev = await register({ deviceRegion: "ma" });
    expect([dev.user.country, dev.user.countrySource]).toEqual(["MA", "device"]);
    const none = await register({});
    expect(none.user.country).toBeNull();
    expect((await api("GET", "/geo/detect?deviceRegion=EG")).body).toEqual({ country: "EG", source: "device" });
    // حساب قديم بلا دولة: كشف لمرة واحدة فقط
    expect((await api("POST", "/me/country/detect", { token: none.token, body: { deviceRegion: "TN" } })).body.country).toBe("TN");
    expect((await api("POST", "/me/country/detect", { token: none.token, body: { deviceRegion: "FR" } })).body).toMatchObject({ country: "TN", changed: false });
  });

  it("تسجيل بدون جنس (إصدار قديم) ما زال يعمل ويعطي صورة عامة", async () => {
    const u = await register({});
    expect(u.user.gender).toBeNull();
    expect(u.user.avatarUrl).toContain("/static/avatars/n/");
  });
});

describe("تغيير صورة البروفايل والجنس", () => {
  it("اختيار من المكتبة، صورة عشوائية مختلفة، رفع صورة، ثم الحذف يعيد صورة WHSTO الافتراضية", async () => {
    const u = await register({ gender: "male" });
    const def = u.user.avatarUrl as string;
    const lib = (await api("GET", "/avatars/library?category=neutral")).body.items;
    const pick = await api("POST", "/me/avatar/library", { token: u.token, body: { assetId: lib[3].id } });
    expect(pick.body.user.avatarUrl).toBe(lib[3].url);
    const rnd = await api("POST", "/me/avatar/random", { token: u.token });
    expect(rnd.status).toBe(200);
    expect(rnd.body.user.avatarAssetId).not.toBe(lib[3].id);
    // رفع صورة من الجهاز عبر مسار الوسائط الحالي
    const { upload } = await import("./helpers.js");
    const m = await upload(u.token, await pngBuffer(300, 300), "me.png", "?purpose=avatar");
    expect(m.status).toBe(200);
    const patched = await api("PATCH", "/me/profile", { token: u.token, body: { avatarMediaId: m.body.media.id } });
    expect(patched.status).toBe(200);
    expect(patched.body.profile.avatarUrl).not.toContain("/static/avatars/");
    // صورة المستخدم الخاصة لا تُستبدل عند تغيير الجنس
    const me1 = await api("GET", "/auth/me", { token: u.token });
    expect(me1.body.user.avatarAssetId).toBeNull();
    const g = await api("PATCH", "/me/gender", { token: u.token, body: { gender: "female" } });
    expect(g.status).toBe(200);
    expect(g.body.user.avatarUrl).toBe(patched.body.profile.avatarUrl);
    const del = await api("DELETE", "/me/avatar", { token: u.token });
    // الحذف يعيد صورة WHSTO مطابقة للجنس الحالي (أنثى بعد التعديل)
    expect(del.body.user.avatarUrl).toContain("/static/avatars/f/");
    expect(del.body.user.avatarAssetId).toBeTruthy();
    expect(def).toContain("/static/avatars/m/");
  });

  it("تعديل الجنس يستبدل الصورة الافتراضية ويُمنع تكراره خلال 30 يوماً", async () => {
    const u = await register({ gender: "male" });
    const r = await api("PATCH", "/me/gender", { token: u.token, body: { gender: "female" } });
    expect(r.body.user.gender).toBe("female");
    expect(r.body.user.avatarUrl).toContain("/static/avatars/f/");
    const again = await api("PATCH", "/me/gender", { token: u.token, body: { gender: "male" } });
    expect(again.status).toBe(429);
    expect(again.body.error.code).toBe("gender_change_cooldown");
  });
});

describe("طلب تغيير الدولة", () => {
  it("المستخدم لا يغير دولته مباشرة؛ الطلب يبقى قيد المراجعة حتى قرار الإدارة ويُسجل", async () => {
    const u = await register({}, { "cf-ipcountry": "DZ" });
    // لا يوجد مسار لتغيير الدولة مباشرة: PATCH /me يتجاهل الحقل
    await api("PATCH", "/me/profile", { token: u.token, body: { country: "FR" } });
    expect((await api("GET", "/me/country", { token: u.token })).body.country).toBe("DZ");
    const req1 = await api("POST", "/me/country-requests", { token: u.token, body: { toCountry: "fr", reason: "انتقلت للعيش والعمل في فرنسا" } });
    expect(req1.status).toBe(200);
    expect(req1.body.request.status).toBe("pending");
    expect((await api("POST", "/me/country-requests", { token: u.token, body: { toCountry: "ES", reason: "طلب ثانٍ أثناء وجود طلب معلق" } })).body.error.code).toBe("request_pending");
    const plain = await makeUser();
    expect((await api("GET", "/admin/country-requests", { token: plain.token })).status).toBe(403);
    const mod = await withRole("moderator");
    const list = await api("GET", "/admin/country-requests", { token: mod.token });
    expect(list.body.items.some((x: { id: string }) => x.id === req1.body.request.id)).toBe(true);
    const dec = await api("POST", `/admin/country-requests/${req1.body.request.id}/decide`, { token: mod.token, body: { approve: true, note: "وثيقة إقامة" } });
    expect(dec.body.request.status).toBe("approved");
    const after = await api("GET", "/me/country", { token: u.token });
    expect([after.body.country, after.body.source]).toEqual(["FR", "admin"]);
    const logs = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.targetId, u.id));
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["country.request", "country.approve"]));
    // الرفض
    const r2 = await api("POST", "/me/country-requests", { token: u.token, body: { toCountry: "ES", reason: "سبب آخر للتغيير" } });
    await api("POST", `/admin/country-requests/${r2.body.request.id}/decide`, { token: mod.token, body: { approve: false, note: "لا دليل" } });
    expect((await api("GET", "/me/country", { token: u.token })).body.country).toBe("FR");
  });
});

describe("أصدقاء قد تعرفهم وجهات الاتصال", () => {
  it("أصدقاء مشتركون، نفس الدولة، إخفاء الاقتراح، والسبب والدولة ظاهران", async () => {
    const me = await register({}, { "cf-ipcountry": "MA" });
    const friend = await makeUser(), fof = await register({}, { "cf-ipcountry": "EG" });
    const local = await register({}, { "cf-ipcountry": "MA" });
    await db.update(schema.users).set({ lastSeenAt: new Date() }).where(eq(schema.users.id, local.id));
    const pair = (a: string, b: string) => (a < b ? [a, b] : [b, a]);
    for (const [x, y] of [[me.id, friend.id], [friend.id, fof.id]]) {
      const [a, b] = pair(x, y);
      await db.insert(schema.friendships).values({ userA: a, userB: b, requestedBy: x, status: "accepted", acceptedAt: new Date() });
    }
    const s = await api("GET", "/suggestions/people?limit=50", { token: me.token });
    const f = s.body.items.find((x: { id: string }) => x.id === fof.id);
    expect(f).toMatchObject({ reason: "mutual_friends", mutualCount: 1, country: "EG" });
    expect(f.mutuals[0].id).toBe(friend.id);
    expect(f.countryName).toBeTruthy();
    expect(s.body.items.find((x: { id: string }) => x.id === local.id)?.reason).toBe("same_country");
    const localOnly = await api("GET", "/suggestions/people?scope=local&limit=50", { token: me.token });
    expect(localOnly.body.items.every((x: { country: string }) => x.country === "MA")).toBe(true);
    await api("POST", `/suggestions/${fof.id}/dismiss`, { token: me.token });
    expect((await api("GET", "/suggestions/people?limit=50", { token: me.token })).body.items.some((x: { id: string }) => x.id === fof.id)).toBe(false);
    // الواجهة القديمة ما زالت تعمل
    expect((await api("GET", "/suggestions/users", { token: me.token })).status).toBe(200);
  });

  it("مزامنة جهات الاتصال بموافقة: مطابقة بالرقم، لا تُحفظ الأرقام، والحذف يمسح كل شيء؛ والمنضم لاحقاً يُقترح", async () => {
    const owner = await register({}, { "cf-ipcountry": "DZ" });
    const known = await makeUser();
    await db.update(schema.users).set({ phone: "+213555123456", phoneVerifiedAt: new Date() }).where(eq(schema.users.id, known.id));
    expect((await api("POST", "/me/contacts/sync", { token: owner.token, body: { phones: ["0555 12 34 56"] } })).status).toBe(400); // بلا موافقة
    const r = await api("POST", "/me/contacts/sync", { token: owner.token, body: { consent: true, phones: ["0555 12 34 56", "+213 661 00 00 01", "abc"] } });
    expect(r.body).toEqual({ received: 3, valid: 2, matches: 1 });
    const stored = await db.select().from(schema.contactHashes).where(eq(schema.contactHashes.userId, owner.id));
    expect(stored).toHaveLength(2);
    expect(stored.every((s) => /^[0-9a-f]{64}$/.test(s.hash) && !s.hash.includes("555"))).toBe(true);
    const sug = await api("GET", "/suggestions/people", { token: owner.token });
    expect(sug.body.items[0]).toMatchObject({ id: known.id, reason: "in_your_contacts" });
    // شخص من جهات الاتصال ينضم ويؤكد رقمه لاحقاً
    const late = await makeUser();
    await db.update(schema.users).set({ phone: "+213661000001" }).where(eq(schema.users.id, late.id));
    const { matchNewPhone } = await import("../src/modules/discovery.js");
    expect(await matchNewPhone(late.id, "+213661000001")).toBe(1);
    const n = await db.select().from(schema.notifications).where(sql`${schema.notifications.userId} = ${owner.id} AND ${schema.notifications.type} = 'contact_joined'`);
    expect(n).toHaveLength(1);
    expect(phoneHash("+213661000001")).toHaveLength(64);
    const off = await api("DELETE", "/me/contacts", { token: owner.token });
    expect(off.body.ok).toBe(true);
    expect((await api("GET", "/me/contacts", { token: owner.token })).body).toMatchObject({ enabled: false, matches: 0, stored: 0 });
  });
});

describe("إعدادات انتشار المحتوى", () => {
  it("المحتوى المحلي يتقدم، وإيقاف «العالمي» يحصر الخلاصة في البلد والدول القريبة", async () => {
    const viewer = await register({}, { "cf-ipcountry": "DZ" });
    const dz = await register({}, { "cf-ipcountry": "DZ" }), us = await register({}, { "cf-ipcountry": "US" }), ma = await register({}, { "cf-ipcountry": "MA" });
    const tag = uniq();
    for (const a of [us, dz, ma]) {
      const p = await api("POST", "/posts", { token: a.token, body: { type: "text", body: `خبر ${tag}`, visibility: "public" } });
      expect(p.status).toBe(200);
    }
    const feed = await api("GET", "/feed/discover?limit=30", { token: viewer.token });
    const mine = feed.body.items.filter((p: { body: string }) => p.body?.includes(tag));
    expect(mine[0].author.id).toBe(dz.id);
    expect(mine[0].reason).toBe("popular_in_your_country");
    expect((await api("PATCH", "/me/settings", { token: viewer.token, body: { feedScope: { local: false, regional: false, global: false, language: true } } })).status).toBe(400);
    await api("PATCH", "/me/settings", { token: viewer.token, body: { feedScope: { local: true, regional: true, global: false, language: true } } });
    const near = (await api("GET", "/feed/discover?limit=30", { token: viewer.token })).body.items.filter((p: { body: string }) => p.body?.includes(tag));
    expect(near.map((p: { author: { id: string } }) => p.author.id).sort()).toEqual([dz.id, ma.id].sort());
  });

  it("أوزان الخوارزمية يعدّلها مدير التوصيات فقط ويُسجل التعديل", async () => {
    const u = await makeUser(), sa = await withRole("super_admin");
    expect((await api("PUT", "/admin/reco/settings", { token: u.token, body: {} })).status).toBe(403);
    const r = await api("PUT", "/admin/reco/settings", { token: sa.token, body: { local: 2, regional: 1.3, language: 1.2, newCreator: 1.5, newCreatorDays: 10 } });
    expect(r.body.weights.local).toBe(2);
    expect((await api("GET", "/admin/reco/settings", { token: sa.token })).body.weights.newCreatorDays).toBe(10);
    await api("PUT", "/admin/reco/settings", { token: sa.token, body: { local: 1.5, regional: 1.2, language: 1.3, newCreator: 1.25, newCreatorDays: 14 } });
    const stats = await api("GET", "/admin/identity/stats", { token: sa.token });
    expect(stats.body.byCountry.length).toBeGreaterThan(0);
    expect(stats.body.reach).toHaveProperty("local");
  });
});

describe("استوديو المبدعين", () => {
  const RULES_OPEN = {
    autoApprove: false, minFollowers: { enabled: false, value: 0 }, minViews: { enabled: false, value: 0 }, minMonthlyViews: { enabled: false, value: 0 }, minAccountAgeDays: { enabled: false, value: 0 },
    minPosts: { enabled: false, value: 0 }, minRecentPosts: { enabled: false, value: 0 }, verifiedContact: { enabled: true }, goodStanding: { enabled: true },
    countries: { enabled: false, value: [] }, extra: { enabled: false, text: "" },
  };
  const form = { category: "music", displayName: "Studio Artist", profileUrl: "https://www.whsto.com/u/artist", activity: "أنشر موسيقى أصلية أسبوعياً", description: "محتوى موسيقي عربي أصلي", acceptTerms: true };

  it("الطلب يدوي: لا عضوية قبل القبول، طلب معلومات، رد، ثم قبول مسجل", async () => {
    const sa = await withRole("super_admin"), admin = await withRole("admin");
    expect((await api("PUT", "/admin/creator/rules", { token: sa.token, body: RULES_OPEN })).status).toBe(200);
    const u = await makeUser();
    const ap = await api("POST", "/creator/apply", { token: u.token, body: form });
    expect(ap.status).toBe(200);
    expect(ap.body.application.status).toBe("new");
    expect(ap.body.creator).toBeNull();
    expect((await api("GET", "/creator/application", { token: u.token })).body.membership).toBeNull();
    expect((await api("POST", "/creator/apply", { token: u.token, body: form })).body.error.code).toBe("application_pending");
    expect((await api("PATCH", "/creator/settings", { token: u.token, body: { category: "x1" } })).body.error.code).toBe("not_a_creator");
    const id = ap.body.application.id;
    const det = await api("GET", `/admin/creator/applications/${id}`, { token: admin.token });
    expect(det.body.user.id).toBe(u.id);
    expect(det.body.current).toHaveProperty("checks");
    await api("POST", `/admin/creator/applications/${id}/decide`, { token: admin.token, body: { action: "needs_info", infoRequest: "أرسل روابط أعمالك" } });
    expect((await api("GET", "/creator/application", { token: u.token })).body.application).toMatchObject({ status: "needs_info", infoRequest: "أرسل روابط أعمالك" });
    expect((await api("POST", `/creator/application/${id}/respond`, { token: u.token, body: { response: "رابط القناة: whsto.com/u/artist" } })).body.application.status).toBe("in_review");
    expect((await api("POST", `/admin/creator/applications/${id}/decide`, { token: admin.token, body: { action: "approve" } })).body.error.code).toBe("reason_required");
    await api("POST", `/admin/creator/applications/${id}/note`, { token: admin.token, body: { note: "محتوى أصلي جيد" } });
    const ok = await api("POST", `/admin/creator/applications/${id}/decide`, { token: admin.token, body: { action: "approve", reason: "مستوفٍ للشروط" } });
    expect(ok.body.application.status).toBe("approved");
    const st = await api("GET", "/creator/application", { token: u.token });
    expect(st.body.membership).toMatchObject({ status: "active", applicationId: id, decidedBy: admin.id });
    expect((await api("PATCH", "/creator/settings", { token: u.token, body: { category: "music2" } })).status).toBe(200);
    // تعليق ثم إلغاء العضوية
    await api("POST", `/admin/creator/members/${u.id}`, { token: admin.token, body: { status: "suspended", reason: "مخالفة" } });
    expect((await api("PATCH", "/creator/settings", { token: u.token, body: { category: "music3" } })).body.error.code).toBe("not_a_creator");
    const logs = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.targetId, id));
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["creator_application.needs_info", "creator_application.approve", "creator_application.note"]));
  });

  it("الرفض، والشروط القابلة للتعديل (المتابعون، الدولة)، والقبول التلقائي عند تفعيله", async () => {
    const sa = await withRole("super_admin");
    await api("PUT", "/admin/creator/rules", { token: sa.token, body: { ...RULES_OPEN, minFollowers: { enabled: true, value: 5 } } });
    const u = await register({}, { "cf-ipcountry": "DZ" });
    const no = await api("POST", "/creator/apply", { token: u.token, body: form });
    expect(no.body.error.code).toBe("not_eligible");
    const el = await api("GET", "/creator/eligibility", { token: u.token });
    expect(el.body.checks.followers).toMatchObject({ value: 0, required: 5, ok: false });
    expect(el.body.checks).not.toHaveProperty("posts"); // شرط معطّل لا يظهر
    await api("PUT", "/admin/creator/rules", { token: sa.token, body: { ...RULES_OPEN, countries: { enabled: true, value: ["ma"] } } });
    expect((await api("GET", "/creator/eligibility", { token: u.token })).body.checks.country).toMatchObject({ ok: false });
    await api("PUT", "/admin/creator/rules", { token: sa.token, body: { ...RULES_OPEN, autoApprove: true, countries: { enabled: true, value: ["DZ"] } } });
    const auto = await api("POST", "/creator/apply", { token: u.token, body: form });
    expect(auto.body.application).toMatchObject({ status: "approved", autoDecided: true });
    expect(auto.body.creator.status).toBe("active");
    // رفض يدوي لمستخدم آخر
    await api("PUT", "/admin/creator/rules", { token: sa.token, body: RULES_OPEN });
    const v = await makeUser();
    const ap = await api("POST", "/creator/apply", { token: v.token, body: form });
    const rej = await api("POST", `/admin/creator/applications/${ap.body.application.id}/decide`, { token: sa.token, body: { action: "reject", reason: "محتوى غير أصلي" } });
    expect(rej.body.application.status).toBe("rejected");
    expect((await api("GET", "/creator/application", { token: v.token })).body.membership).toBeNull();
    const plain = await makeUser();
    expect((await api("GET", "/admin/creator/applications", { token: plain.token })).status).toBe(403);
    expect((await api("GET", "/admin/creator/applications", { token: (await withRole("moderator")).token })).status).toBe(403);
  });

  it("الإصدار القديم من التطبيق (الفئة فقط) ينشئ طلباً للمراجعة بدل التفعيل الفوري", async () => {
    const u = await makeUser();
    const r = await api("POST", "/creator/apply", { token: u.token, body: { category: "gaming" } });
    expect(r.body.application.status).toBe("new");
    expect(r.body.creator).toBeNull();
  });
});

describe("المحفظة: الشحن عبر الموقع ومكتبة الإدارة", () => {
  it("وضع المحفظة في التطبيق يحدده مدير المالية؛ الافتراضي رابط الموقع", async () => {
    const c = await api("GET", "/wallet/config");
    expect(c.body.mobileMode).toBe("web_link");
    expect(c.body.webRechargeUrl).toMatch(/^https:\/\//);
    const fin = await withRole("finance_manager"), sup = await withRole("support");
    expect((await api("PUT", "/admin/wallet/mobile", { token: sup.token, body: { mode: "view_only", webUrl: "https://www.whsto.com/wallet" } })).status).toBe(403);
    await api("PUT", "/admin/wallet/mobile", { token: fin.token, body: { mode: "view_only", webUrl: "https://www.whsto.com/wallet" } });
    expect((await api("GET", "/wallet/config")).body).toMatchObject({ mobileMode: "view_only", webRechargeUrl: null });
    await api("PUT", "/admin/wallet/mobile", { token: fin.token, body: { mode: "web_link", webUrl: "https://www.whsto.com/wallet" } });
    // لا يوجد أي مسار يسمح للعميل بتعديل رصيده
    const u = await makeUser();
    expect((await api("POST", `/admin/finance/wallets/${u.id}/adjust`, { token: u.token, body: { currency: "coins", amount: 1000, reason: "x" } })).status).toBe(403);
  });

  it("الإدارة ترفع صورة للمكتبة وتعطّلها وتغيّر تصنيفها، وصورة حالة بديلة تتقدم على المضمنة", async () => {
    const sa = await withRole("super_admin");
    const a = await getApp();
    const send = async (q: string) => {
      const boundary = "----w" + Math.random().toString(16).slice(2);
      const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`), await pngBuffer(256, 256), Buffer.from(`\r\n--${boundary}--\r\n`)]);
      return a.inject({ method: "POST", url: `/v1/admin/avatars?${q}`, headers: { authorization: `Bearer ${sa.token}`, "content-type": `multipart/form-data; boundary=${boundary}` }, payload });
    };
    const up = (await send("kind=avatar&category=female")).json();
    expect(up.asset).toMatchObject({ kind: "avatar", category: "female", active: true });
    const off = await api("PATCH", `/admin/avatars/${up.asset.id}`, { token: sa.token, body: { active: false, category: "neutral" } });
    expect(off.body.asset).toMatchObject({ active: false, category: "neutral" });
    expect((await api("GET", "/avatars/library")).body.items.some((x: { id: string }) => x.id === up.asset.id)).toBe(false);
    const st = (await send("kind=status&category=banned")).json();
    expect((await api("GET", "/account-status-assets")).body.items.banned).toBe(st.asset.url);
    await api("PATCH", `/admin/avatars/${st.asset.id}`, { token: sa.token, body: { active: false } });
    expect((await api("GET", "/account-status-assets")).body.items.banned).toContain("/static/account-status/banned.webp");
    expect((await send("kind=status&category=nope")).statusCode).toBe(400);
  });
});
