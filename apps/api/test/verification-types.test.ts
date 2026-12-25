import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { api, makeUser, pngBuffer, readyMedia } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { runJobsOnce } from "../src/jobs.js";
import { invalidateVerificationTypes } from "../src/lib/verification.js";

async function withRole(role: string) {
  const u = await makeUser();
  await db.update(schema.users).set({ adminRole: role as "admin" }).where(eq(schema.users.id, u.id));
  return u;
}
const logOf = (id: string) => db.select().from(schema.verificationLog).where(eq(schema.verificationLog.userId, id)).orderBy(schema.verificationLog.createdAt);

describe("multi-type verification", () => {
  it("public types list carries badge, colour, description and benefits; admin-only types are not requestable", async () => {
    const r = await api("GET", "/verification/types");
    expect(r.status).toBe(200);
    const keys = r.body.items.map((t: { key: string }) => t.key);
    expect(keys).toEqual(expect.arrayContaining(["official", "public_figure", "creator", "influencer", "business", "whsto_special"]));
    const special = r.body.items.find((t: { key: string }) => t.key === "whsto_special");
    expect(special).toMatchObject({ requestable: false, icon: "crown" });
    expect(special.color).toMatch(/^#[0-9A-F]{6}$/i);
    expect(special.name.ar).toBeTruthy();

    // لا يمكن طلب نوع تمنحه الإدارة فقط
    const u = await makeUser();
    const m = await readyMedia(u.token, await pngBuffer(), "id.png", "?purpose=verification&private=true");
    const bad = await api("POST", "/verification", { token: u.token, body: { category: "whsto_special", legalName: "Test Person", country: "DZ", documents: [{ mediaId: m.id, kind: "id_card" }] } });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("invalid_verification_type");
    const ok = await api("POST", "/verification", { token: u.token, body: { category: "influencer", legalName: "Test Person", country: "DZ", documents: [{ mediaId: m.id, kind: "id_card" }] } });
    expect(ok.status).toBe(200);
  });

  it("admin grants directly with a duration and internal reason, changes type, revokes; every step is logged and permission-checked", async () => {
    const vm = await withRole("verification_manager"), sup = await withRole("support"), u = await makeUser();
    // صلاحيات: الدعم يرى ولا يمنح
    expect((await api("PUT", `/admin/users/${u.id}/verification`, { token: sup.token, body: { type: "creator", months: 3, reason: "اختبار" } })).status).toBe(403);
    expect((await api("PUT", `/admin/users/${u.id}/verification`, { token: vm.token, body: { type: "nope", months: null, reason: "اختبار" } })).status).toBe(400);

    const g = await api("PUT", `/admin/users/${u.id}/verification`, { token: vm.token, body: { type: "creator", months: 3, reason: "منشئ محتوى معروف" } });
    expect(g.body).toMatchObject({ ok: true, action: "grant" });
    let p = (await api("GET", `/users/${u.username}`, { token: u.token })).body.profile;
    expect(p.verifiedType).toBe("creator");
    expect(new Date(p.verifiedUntil).getTime()).toBeGreaterThan(Date.now() + 80 * 86400_000);
    expect(p.verifiedAt).toBeTruthy();

    expect((await api("PUT", `/admin/users/${u.id}/verification`, { token: vm.token, body: { type: "influencer", months: null, reason: "ترقية" } })).body.action).toBe("change");
    p = (await api("GET", `/users/${u.username}`, { token: u.token })).body.profile;
    expect(p).toMatchObject({ verifiedType: "influencer", verifiedUntil: null });

    // السبب الداخلي لا يصل إلى صاحب الحساب
    const n = await api("GET", "/notifications", { token: u.token });
    const vn = n.body.items.filter((x: { type: string }) => x.type === "verification");
    expect(vn.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(vn)).not.toContain("منشئ محتوى معروف");

    expect((await api("DELETE", `/admin/users/${u.id}/verification`, { token: vm.token, body: { reason: "انتحال" } })).status).toBe(200);
    expect((await api("DELETE", `/admin/users/${u.id}/verification`, { token: vm.token, body: { reason: "مرة ثانية" } })).status).toBe(409);
    p = (await api("GET", `/users/${u.username}`, { token: u.token })).body.profile;
    expect(p.verifiedType).toBeNull();

    const log = await logOf(u.id);
    expect(log.map((l) => l.action)).toEqual(["grant", "change", "revoke"]);
    expect(log[0]).toMatchObject({ typeKey: "creator", source: "admin", actorId: vm.id, reason: "منشئ محتوى معروف" });
    expect(log[1]).toMatchObject({ typeKey: "influencer", prevTypeKey: "creator" });
    const h = await api("GET", `/admin/users/${u.id}/verification`, { token: sup.token });
    expect(h.status).toBe(200);
    expect(h.body.log[0]).toMatchObject({ action: "revoke", actor: vm.username });
  });

  it("type benefits unlock decor through the perks system, and are removed when the type loses them or verification ends", async () => {
    const admin = await withRole("admin"), u = await makeUser();
    // نوع جديد من لوحة الإدارة دون تعديل الكود
    const key = `t_${Date.now().toString(36)}`;
    const c = await api("POST", "/admin/verification-types", { token: admin.token, body: {
      key, name: { ar: "نوع اختبار", en: "Test type" }, color: "#112233", icon: "mic",
      benefits: { avatarFrame: true, animatedAvatar: true, backgroundKinds: ["gradient"] }, requestable: false,
    } });
    expect(c.status).toBe(200);
    // مدير التوثيق لا يدير الأنواع
    const vm = await withRole("verification_manager");
    expect((await api("PATCH", `/admin/verification-types/${key}`, { token: vm.token, body: { color: "#000000" } })).status).toBe(403);

    // قبل التوثيق: لا خلفية
    expect((await api("PUT", "/me/profile-background", { token: u.token, body: { kind: "gradient", preset: "aurora" } })).status).toBe(403);
    await api("PUT", `/admin/users/${u.id}/verification`, { token: admin.token, body: { type: key, months: null, reason: "اختبار المزايا" } });
    const perks = (await api("GET", "/me/perks", { token: u.token })).body.perks;
    expect(perks).toMatchObject({ animatedAvatar: true, backgroundKinds: ["gradient"], fromVerification: { animatedAvatar: true, backgroundKinds: ["gradient"] } });
    expect((await api("PUT", "/me/profile-background", { token: u.token, body: { kind: "gradient", preset: "aurora" } })).status).toBe(200);

    // الإدارة تسحب الميزة من النوع: تُزال الخلفية فوراً من حاملي النوع
    expect((await api("PATCH", `/admin/verification-types/${key}`, { token: admin.token, body: { benefits: { avatarFrame: true } } })).status).toBe(200);
    let p = (await api("GET", `/users/${u.username}`, { token: u.token })).body.profile;
    expect(p.profileBg).toBeNull();

    // انتهاء التوثيق المؤقت عبر المهمة الدورية: يسقط النوع ويُسجَّل «expire»
    await api("PATCH", `/admin/verification-types/${key}`, { token: admin.token, body: { benefits: { backgroundKinds: ["gradient"] } } });
    await api("PUT", "/me/profile-background", { token: u.token, body: { kind: "gradient", preset: "aurora" } });
    await db.update(schema.users).set({ verifiedUntil: new Date(Date.now() - 1000) }).where(eq(schema.users.id, u.id));
    invalidateVerificationTypes();
    await runJobsOnce();
    p = (await api("GET", `/users/${u.username}`, { token: u.token })).body.profile;
    expect(p.verifiedType).toBeNull();
    expect(p.profileBg).toBeNull();
    expect((await logOf(u.id)).at(-1)).toMatchObject({ action: "expire", source: "system" });
  });

  it("approving a request can set a different type and duration; the request records the granted type", async () => {
    const vm = await withRole("verification_manager"), u = await makeUser();
    const [v] = await db.insert(schema.verificationRequests).values({ userId: u.id, category: "other", legalName: "Test Person", country: "DZ" }).returning();
    const r = await api("POST", `/admin/verifications/${v.id}/decide`, { token: vm.token, body: { decision: "approved", reason: "مؤسسة مسجلة", type: "business", validMonths: 12 } });
    expect(r.status).toBe(200);
    const [after] = await db.select().from(schema.verificationRequests).where(eq(schema.verificationRequests.id, v.id));
    expect(after).toMatchObject({ status: "approved", category: "business" });
    const p = (await api("GET", `/users/${u.username}`, { token: u.token })).body.profile;
    expect(p.verifiedType).toBe("business");
    expect(p.verifiedUntil).toBeTruthy();
    expect((await logOf(u.id))[0]).toMatchObject({ action: "grant", source: "request", requestId: v.id });
  });

  it("search boost ranks a verified match above an equally similar unverified one", async () => {
    const admin = await withRole("admin");
    const tag = `zq${Date.now().toString(36)}`;
    const a = await makeUser({ username: `${tag}a` }), b = await makeUser({ username: `${tag}b` });
    await api("PUT", `/admin/users/${b.id}/verification`, { token: admin.token, body: { type: "creator", months: null, reason: "اختبار البحث" } });
    const r = await api("GET", "/search/users", { token: admin.token, query: { q: tag } });
    const ids = r.body.items.map((x: { id: string }) => x.id);
    expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(a.id));
    expect(ids.indexOf(a.id)).toBeGreaterThanOrEqual(0);
  });
});
