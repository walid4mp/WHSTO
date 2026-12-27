import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { api, makeUser } from "./helpers.js";
import { db, schema } from "../src/db/index.js";

async function withRole(role: string) {
  const u = await makeUser();
  await db.update(schema.users).set({ adminRole: role as "admin" }).where(eq(schema.users.id, u.id));
  return u;
}

describe("المدير العام: الملف الإداري، الأرقام، الصلاحيات، المحتوى، السجل", () => {
  it("الأرقام: الحقيقية منفصلة عن الزيادة الإدارية، المعروضة = المجموع، والتدقيق يحفظ القديم والجديد والسبب", async () => {
    const sa = await withRole("super_admin"), admin = await withRole("admin"), u = await makeUser(), f = await makeUser();
    await api("POST", `/users/${u.id}/follow`, { token: f.token });
    // المدير العادي لا يملك stats.adjust، ومحاولته تُسجَّل denied
    expect((await api("POST", "/admin/boosts", { token: admin.token, body: { type: "user", id: u.id, metric: "following", mode: "set", value: 5, reason: "test" } })).status).toBe(403);
    const den = await api("GET", `/admin/audit?actorId=${admin.id}&result=denied`, { token: sa.token });
    expect(den.body.items[0]).toMatchObject({ action: "permission.denied", targetId: "stats.adjust", result: "denied" });

    for (const [metric, value] of [["following", 7], ["posts", 3], ["points", 2500]] as const) {
      const r = await api("POST", "/admin/boosts", { token: sa.token, body: { type: "user", id: u.id, metric, mode: "set", value, reason: "تصحيح بيانات مهاجرة" } });
      expect(r.status).toBe(200);
      expect(r.body.target.boost).toBe(value);
    }
    const ov = await api("GET", `/admin/users/${u.id}/overview`, { token: sa.token });
    expect(ov.body.stats.followers).toEqual({ real: 1, boost: 0, shown: 1 });
    expect(ov.body.stats.following).toEqual({ real: 0, boost: 7, shown: 7 });
    expect(ov.body.stats.points).toMatchObject({ real: 0, boost: 2500 });
    expect(ov.body.stats.level).toEqual({ real: 1, shown: 6 }); // floor(sqrt(25))+1
    // العرض العام = المجموع، والعدد الحقيقي في قاعدة البيانات لم يُمس
    const pub = await api("GET", `/users/${u.username}`, { token: f.token });
    const prof = pub.body.profile;
    expect(prof).toMatchObject({ followingCount: 7, postCount: 3, level: 6 });
    expect(prof.statsAdjusted).toBeUndefined(); // السياسة الافتراضية: لا علامة
    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
    expect([row.followingCount, row.postCount, row.xp]).toEqual([0, 0, 0]);
    const log = await api("GET", `/admin/audit?targetId=${u.id}&action=stats.adjust`, { token: sa.token });
    expect(log.body.items[0]).toMatchObject({ actor: { id: sa.id }, reason: "تصحيح بيانات مهاجرة", result: "ok" });
    expect(log.body.items[0].before).toMatchObject({ boost: 0 });
    // سياسة الإفصاح: يقررها من يملك stats.adjust فقط، وعندها تظهر العلامة
    const cm = await withRole("content_manager");
    expect((await api("PUT", "/admin/social/settings/stats.policy", { token: cm.token, body: { discloseAdjusted: true } })).status).toBe(403);
    expect((await api("PUT", "/admin/social/settings/stats.policy", { token: sa.token, body: { discloseAdjusted: true } })).status).toBe(200);
    const pub2 = await api("GET", `/users/${u.username}`, { token: f.token });
    expect(pub2.body.profile.statsAdjusted).toBe(true);
    await api("PUT", "/admin/social/settings/stats.policy", { token: sa.token, body: { discloseAdjusted: false } });
    // لا يُسمح بمعروض سالب
    expect((await api("POST", "/admin/boosts", { token: sa.token, body: { type: "user", id: u.id, metric: "followers", mode: "set", value: -5, reason: "x x x" } })).status).toBe(400);
  });

  it("إعادة الحساب تصحح العدادات الحقيقية من مصادرها وتُسجَّل", async () => {
    const sa = await withRole("super_admin"), u = await makeUser(), f = await makeUser();
    await api("POST", `/users/${u.id}/follow`, { token: f.token });
    await db.update(schema.users).set({ followerCount: 99, postCount: 50 }).where(eq(schema.users.id, u.id)); // عدّاد تالف
    const r = await api("POST", `/admin/users/${u.id}/recount`, { token: sa.token, body: { reason: "عدّاد غير متطابق" } });
    expect(r.status).toBe(200);
    expect(r.body.after).toMatchObject({ followerCount: 1, postCount: 0 });
    expect(r.body.changed).toEqual(expect.arrayContaining(["followerCount", "postCount"]));
    const log = await api("GET", `/admin/audit?targetId=${u.id}&action=stats.recount`, { token: sa.token });
    expect(log.body.items[0].before).toMatchObject({ followerCount: 99 });
    const mod = await withRole("moderator");
    expect((await api("POST", `/admin/users/${u.id}/recount`, { token: mod.token, body: { reason: "x x x" } })).status).toBe(403);
  });

  it("تعديل البيانات المسموح بها يحفظ القديم والجديد، ولا أحد يعدّل المدير العام إلا مدير عام", async () => {
    const sa = await withRole("super_admin"), admin = await withRole("admin"), u = await makeUser();
    const r = await api("PATCH", `/admin/users/${u.id}/profile`, { token: admin.token, body: { displayName: "اسم مصحح", bio: "", removeAvatar: true, reason: "اسم مسيء" } });
    expect(r.status).toBe(200);
    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
    expect(row.displayName).toBe("اسم مصحح");
    const log = await api("GET", `/admin/audit?targetId=${u.id}&action=user.profile_edit`, { token: sa.token });
    expect(log.body.items[0]).toMatchObject({ reason: "اسم مسيء", after: { displayName: "اسم مصحح" } });
    expect(log.body.items[0].before.displayName).not.toBe("اسم مصحح");
    expect((await api("PATCH", `/admin/users/${sa.id}/profile`, { token: admin.token, body: { displayName: "x", reason: "x x x" } })).status).toBe(403);
    expect((await api("PATCH", `/admin/users/${u.id}/profile`, { token: admin.token, body: { reason: "x x x" } })).status).toBe(400);
  });

  it("الصلاحيات الخاصة المؤقتة: يمنحها المدير العام لموظف، تعمل فعلاً، تنتهي، وتُلغى، ولا تُمنح users.roles", async () => {
    const sa = await withRole("super_admin"), admin = await withRole("admin"), mod = await withRole("moderator"), plain = await makeUser(), t = await makeUser();
    // admin لا يملك users.roles ⇒ لا يمنح
    expect((await api("POST", `/admin/users/${mod.id}/grants`, { token: admin.token, body: { permission: "stats.adjust", reason: "x x x" } })).status).toBe(403);
    expect((await api("POST", `/admin/users/${plain.id}/grants`, { token: sa.token, body: { permission: "stats.adjust", reason: "x x x" } })).status).toBe(400); // ليس موظفاً
    expect((await api("POST", `/admin/users/${mod.id}/grants`, { token: sa.token, body: { permission: "users.roles", reason: "x x x" } })).status).toBe(403);
    expect((await api("POST", `/admin/users/${mod.id}/grants`, { token: sa.token, body: { permission: "users.ban", reason: "x x x" } })).status).toBe(400); // يملكها أصلاً
    expect((await api("POST", "/admin/boosts", { token: mod.token, body: { type: "user", id: t.id, mode: "set", value: 1, reason: "x x x" } })).status).toBe(403);
    const g = await api("POST", `/admin/users/${mod.id}/grants`, { token: sa.token, body: { permission: "stats.adjust", days: 3, reason: "حملة مؤقتة" } });
    expect(g.status).toBe(200);
    expect((await api("GET", "/admin/me", { token: mod.token })).body).toMatchObject({ granted: ["stats.adjust"] });
    expect((await api("POST", "/admin/boosts", { token: mod.token, body: { type: "user", id: t.id, mode: "set", value: 1, reason: "x x x" } })).status).toBe(200);
    // الانتهاء يوقفها
    await db.update(schema.adminGrants).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.adminGrants.id, g.body.grant.id));
    const { invalidateGrants } = await import("../src/lib/rbac.js"); invalidateGrants();
    expect((await api("POST", "/admin/boosts", { token: mod.token, body: { type: "user", id: t.id, mode: "set", value: 2, reason: "x x x" } })).status).toBe(403);
    // منح جديد ثم إلغاء
    const g2 = await api("POST", `/admin/users/${mod.id}/grants`, { token: sa.token, body: { permission: "stats.adjust", reason: "مرة أخرى" } });
    expect((await api("DELETE", `/admin/users/${mod.id}/grants/${g2.body.grant.id}`, { token: sa.token, body: { reason: "انتهت الحاجة" } })).status).toBe(200);
    expect((await api("POST", "/admin/boosts", { token: mod.token, body: { type: "user", id: t.id, mode: "set", value: 2, reason: "x x x" } })).status).toBe(403);
    const ov = await api("GET", `/admin/users/${mod.id}/overview`, { token: sa.token });
    expect(ov.body.grants.length).toBe(2);
    expect(ov.body.grants.every((x: { active: boolean }) => !x.active)).toBe(true);
    const log = await api("GET", `/admin/audit?targetId=${mod.id}&action=grant.`, { token: sa.token });
    expect(log.body.items.map((x: { action: string }) => x.action)).toEqual(["grant.revoke", "grant.add", "grant.add"]);
  });

  it("إدارة المحتوى والوسوم: قائمة، إزالة واستعادة فعلية، حجب وسم يخفيه من صفحته", async () => {
    const sa = await withRole("super_admin"), mod = await withRole("moderator"), u = await makeUser(), v = await makeUser();
    const tag = `tg${Date.now().toString(36)}`;
    const p = await api("POST", "/posts", { token: u.token, body: { type: "text", body: `منشور للاختبار #${tag}` } });
    const pid = p.body.post.id;
    const c = await api("POST", `/posts/${pid}/comments`, { token: v.token, body: { body: "تعليق للاختبار" } });
    const list = await api("GET", `/admin/content?type=post&author=${u.username}`, { token: mod.token });
    expect(list.body.items[0]).toMatchObject({ id: pid, status: "active", owner: { id: u.id } });
    expect((await api("POST", `/admin/content/post/${pid}/remove`, { token: mod.token, body: { reason: "مخالف" } })).status).toBe(200);
    expect((await api("GET", `/posts/${pid}`, { token: v.token })).status).toBe(404);
    expect((await api("POST", `/admin/content/post/${pid}/restore`, { token: mod.token, body: { reason: "خطأ" } })).status).toBe(200);
    expect((await api("GET", `/posts/${pid}`, { token: v.token })).status).toBe(200);
    expect((await api("POST", `/admin/content/comment/${c.body.comment.id}/remove`, { token: mod.token, body: { reason: "مسيء" } })).status).toBe(200);
    const cl = await api("GET", `/admin/content?type=comment&status=removed&author=${v.username}`, { token: mod.token });
    expect(cl.body.items[0].id).toBe(c.body.comment.id);
    // الوسوم
    const hs = await api("GET", `/admin/hashtags?q=${tag}`, { token: mod.token });
    expect(hs.body.items[0].tag).toBe(tag);
    expect((await api("GET", `/hashtags/${tag}/posts`, { token: v.token })).body.items.length).toBe(1);
    expect((await api("POST", `/admin/hashtags/${hs.body.items[0].id}`, { token: mod.token, body: { blocked: true, reason: "وسم مسيء" } })).status).toBe(200);
    expect((await api("GET", `/hashtags/${tag}/posts`, { token: v.token })).body.items.length).toBe(0);
    // المجموعات
    const plain = await makeUser();
    expect((await api("GET", "/admin/content?type=community", { token: plain.token })).status).toBe(403);
    const log = await api("GET", `/admin/audit?targetId=${pid}`, { token: sa.token });
    expect(log.body.items.map((x: { action: string }) => x.action)).toEqual(["post.restore", "post.remove"]);
    const [g] = await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.targetId, pid), eq(schema.auditLogs.action, "post.remove")));
    expect(g.reason).toBe("مخالف");
  });
});
