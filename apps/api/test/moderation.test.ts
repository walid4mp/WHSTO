import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { api, makeUser } from "./helpers.js";
import { db, schema } from "../src/db/index.js";

const post = async (token: string, body = "منشور اختبار") => (await api("POST", "/posts", { token, body: { type: "text", body } })).body.post.id as string;
const notifs = async (uid: string, type: string) => db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, uid), eq(schema.notifications.type, type)));
async function admin() {
  const a = await makeUser();
  await db.update(schema.users).set({ adminRole: "super_admin" }).where(eq(schema.users.id, a.id));
  return a;
}

describe("المرحلة 9: الحظر والتقييد والإخفاء والكتم والبلاغات ومركز المراجعة", () => {
  it("التقييد: تعليقاته تظهر له ولصاحب المنشور فقط حتى الموافقة، لا إشعارات ولا إشارات، رسائله طلبات، ولا يرى حالة الاتصال", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await api("POST", `/users/${a.id}/follow`, { token: b.token });
    await api("POST", `/users/${b.id}/follow`, { token: a.token });
    expect((await api("POST", `/users/${b.id}/restrict`, { token: a.token })).status).toBe(200);
    expect((await api("GET", `/users/${b.username}`, { token: a.token })).body.profile.restrictedByYou).toBe(true);
    const pid = await post(a.token);
    const cm = await api("POST", `/posts/${pid}/comments`, { token: b.token, body: { body: `تعليق مقيّد @${a.username}` } });
    expect(cm.status).toBe(200);
    expect(cm.body.comment.restricted).toBe(true);
    const ids = async (token: string) => (await api("GET", `/posts/${pid}/comments`, { token })).body.items.map((x: { id: string }) => x.id);
    expect(await ids(b.token)).toContain(cm.body.comment.id);
    expect(await ids(a.token)).toContain(cm.body.comment.id);
    expect(await ids(c.token)).not.toContain(cm.body.comment.id);
    expect(await notifs(a.id, "comment")).toHaveLength(0);
    expect(await notifs(a.id, "mention")).toHaveLength(0);
    await api("POST", `/posts/${pid}/react`, { token: b.token, body: { type: "like" } });
    expect(await notifs(a.id, "like")).toHaveLength(0);
    expect((await api("POST", `/comments/${cm.body.comment.id}/approve`, { token: c.token })).status).toBe(403);
    expect((await api("POST", `/comments/${cm.body.comment.id}/approve`, { token: a.token })).status).toBe(200);
    expect(await ids(c.token)).toContain(cm.body.comment.id);
    // الرسائل: طلب مراسلة رغم المتابعة المتبادلة
    const conv = await api("POST", "/conversations", { token: b.token, body: { type: "direct", userIds: [a.id] } });
    const [m] = await db.select().from(schema.conversationMembers).where(and(eq(schema.conversationMembers.conversationId, conv.body.conversation.id), eq(schema.conversationMembers.userId, a.id)));
    expect(m.isRequest).toBe(true);
    // الحالة: المقيَّد لا يرى «متصل/آخر ظهور»
    const prof = (await api("GET", `/users/${a.username}`, { token: b.token })).body.profile;
    expect(prof.online).toBeNull();
    expect(prof.lastSeenAt).toBeNull();
    expect((await api("GET", "/me/restricted", { token: a.token })).body.items.map((x: { id: string }) => x.id)).toEqual([b.id]);
    await api("DELETE", `/users/${b.id}/restrict`, { token: a.token });
    expect((await api("GET", `/users/${b.username}`, { token: a.token })).body.profile.restrictedByYou).toBe(false);
  });

  it("الكتم بنطاق، إخفاء منشور مع التراجع، والتحكم في التعليقات والإشارات", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await api("POST", `/users/${b.id}/follow`, { token: a.token });
    const bp = await post(b.token, "منشور ب");
    await api("POST", "/stories", { token: b.token, body: { type: "text", text: "قصة ب" } });
    const feed = async () => (await api("GET", "/feed/following", { token: a.token })).body.items.map((x: { id: string }) => x.id);
    const storyAuthors = async () => JSON.stringify((await api("GET", "/stories/feed", { token: a.token })).body);
    expect(await feed()).toContain(bp);
    expect(await storyAuthors()).toContain(b.id);
    // كتم القصص فقط
    expect((await api("PUT", `/users/${b.id}/mute`, { token: a.token, body: { posts: false, stories: true } })).status).toBe(200);
    expect(await feed()).toContain(bp);
    expect(await storyAuthors()).not.toContain(b.id);
    expect((await api("GET", `/users/${b.username}`, { token: a.token })).body.profile.mutedByYou).toEqual({ posts: false, stories: true });
    await api("PUT", `/users/${b.id}/mute`, { token: a.token, body: { posts: true, stories: false } });
    expect(await feed()).not.toContain(bp);
    expect(await storyAuthors()).toContain(b.id);
    await api("PUT", `/users/${b.id}/mute`, { token: a.token, body: { posts: false, stories: false } });
    expect((await api("GET", "/me/muted", { token: a.token })).body.items).toHaveLength(0);
    // إخفاء منشور
    await api("POST", `/posts/${bp}/hide`, { token: a.token });
    expect(await feed()).not.toContain(bp);
    expect((await api("GET", "/me/hidden-posts", { token: a.token })).body.items[0]).toMatchObject({ postId: bp, kind: "hidden" });
    await api("DELETE", `/posts/${bp}/hide`, { token: a.token });
    expect(await feed()).toContain(bp);
    // من يعلّق: لا أحد ← المتابعون
    await api("PATCH", "/me/settings", { token: b.token, body: { commentsFrom: "none" } });
    expect((await api("POST", `/posts/${bp}/comments`, { token: c.token, body: { body: "مرحبا" } })).status).toBe(403);
    await api("PATCH", "/me/settings", { token: b.token, body: { commentsFrom: "followers" } });
    expect((await api("POST", `/posts/${bp}/comments`, { token: c.token, body: { body: "مرحبا" } })).body.error.code).toBe("comments_restricted");
    expect((await api("POST", `/posts/${bp}/comments`, { token: a.token, body: { body: "تعليق متابع" } })).status).toBe(200);
    expect((await api("POST", `/posts/${bp}/comments`, { token: b.token, body: { body: "صاحب المنشور" } })).status).toBe(200);
    // من يشير إليّ: لا أحد
    await api("PATCH", "/me/settings", { token: c.token, body: { mentionsFrom: "none" } });
    const ap = await post(a.token);
    await api("POST", `/posts/${ap}/comments`, { token: b.token, body: { body: `@${c.username} انظر` } });
    expect(await notifs(c.id, "mention")).toHaveLength(0);
  });

  it("البلاغات: لا تكرار، أولوية حسب السبب وتعدد المبلّغين، لا بلاغ على محتواي، والرسائل لأعضاء المحادثة فقط", async () => {
    const owner = await makeUser(), r1 = await makeUser(), r2 = await makeUser(), r3 = await makeUser();
    const pid = await post(owner.token, "محتوى مخالف");
    const rep = (t: string, body: object) => api("POST", "/reports", { token: t, body });
    const first = await rep(r1.token, { targetType: "post", targetId: pid, reason: "spam" });
    expect(first.status).toBe(200);
    expect((await rep(r1.token, { targetType: "post", targetId: pid, reason: "spam" })).body.duplicate).toBe(true);
    expect((await rep(owner.token, { targetType: "post", targetId: pid, reason: "spam" })).status).toBe(400);
    await rep(r2.token, { targetType: "post", targetId: pid, reason: "scam" });
    await rep(r3.token, { targetType: "post", targetId: pid, reason: "spam" });
    const rows = await db.select().from(schema.reports).where(eq(schema.reports.targetId, pid));
    expect(rows).toHaveLength(3);
    expect(Math.min(...rows.map((r) => r.priority))).toBe(3); // 2 (احتيال) + مبلّغ ثالث
    expect(rows[0].ownerId).toBe(owner.id);
    expect(rows[0].snapshot).toMatchObject({ kind: "post", text: "محتوى مخالف" });
    expect((await rep(r1.token, { targetType: "user", targetId: owner.id, reason: "threat", aspect: "username" })).status).toBe(200);
    const [u] = await db.select().from(schema.reports).where(and(eq(schema.reports.targetId, owner.id), eq(schema.reports.reporterId, r1.id)));
    expect(u.priority).toBe(3);
    // رسالة من محادثة لست عضواً فيها
    const conv = await api("POST", "/conversations", { token: owner.token, body: { type: "direct", userIds: [r1.id] } });
    const msg = await api("POST", `/conversations/${conv.body.conversation.id}/messages`, { token: owner.token, body: { kind: "text", body: "رسالة" } });
    const mid = msg.body.message.id;
    expect((await rep(r2.token, { targetType: "message", targetId: mid, reason: "harassment" })).status).toBe(404);
    expect((await rep(r1.token, { targetType: "message", targetId: mid, reason: "harassment" })).status).toBe(200);
  });

  it("مركز المراجعة: حالات مجمّعة، تفاصيل، إزالة مع سجل وإشعار المبلّغين، تقييد الحساب، والاستئناف يعيد المحتوى ويرفع التقييد", async () => {
    const adm = await admin(), owner = await makeUser(), r1 = await makeUser(), r2 = await makeUser(), user = await makeUser();
    expect((await api("GET", "/admin/moderation/cases", { token: user.token })).status).toBe(403);
    const pid = await post(owner.token, "منشور سيُزال");
    await api("POST", "/reports", { token: r1.token, body: { targetType: "post", targetId: pid, reason: "hate", details: "تفاصيل" } });
    await api("POST", "/reports", { token: r2.token, body: { targetType: "post", targetId: pid, reason: "harassment" } });
    const list = await api("GET", "/admin/moderation/cases", { token: adm.token });
    const kase = list.body.items.find((x: { targetId: string }) => x.targetId === pid);
    expect(kase).toMatchObject({ targetType: "post", reports: 2, reporters: 2, priority: 2 });
    expect(kase.owner.id).toBe(owner.id);
    const det = await api("GET", `/admin/moderation/cases/post/${pid}`, { token: adm.token });
    expect(det.body).toMatchObject({ current: "published", snapshot: { text: "منشور سيُزال" } });
    expect(det.body.reports).toHaveLength(2);
    const res = await api("POST", `/admin/moderation/cases/post/${pid}/resolve`, { token: adm.token, body: { action: "remove_content", note: "خطاب كراهية" } });
    expect(res.body).toMatchObject({ ok: true, closed: 2 });
    expect((await db.select({ s: schema.posts.status }).from(schema.posts).where(eq(schema.posts.id, pid)))[0].s).toBe("removed");
    expect(await notifs(r1.id, "report_update")).toHaveLength(1);
    expect((await api("POST", `/admin/moderation/cases/post/${pid}/resolve`, { token: adm.token, body: { action: "dismiss", note: "مرة أخرى" } })).status).toBe(409);
    const mine = await api("GET", "/me/moderation", { token: owner.token });
    expect(mine.body.state).toBe("warned");
    const act = mine.body.items[0];
    expect(act).toMatchObject({ action: "remove_content", canAppeal: true });
    expect(JSON.stringify(mine.body)).not.toContain(adm.id);
    expect((await api("POST", `/me/moderation/${act.id}/appeal`, { token: owner.token, body: { text: "المنشور لا يخالف الإرشادات" } })).status).toBe(200);
    expect((await api("POST", `/me/moderation/${act.id}/appeal`, { token: owner.token, body: { text: "مرة ثانية للاستئناف" } })).status).toBe(409);
    const appeals = await api("GET", "/admin/moderation/appeals", { token: adm.token });
    expect(appeals.body.items.map((x: { id: string }) => x.id)).toContain(act.id);
    await api("POST", `/admin/moderation/appeals/${act.id}`, { token: adm.token, body: { decision: "accept", note: "قبول الاستئناف" } });
    expect((await db.select({ s: schema.posts.status }).from(schema.posts).where(eq(schema.posts.id, pid)))[0].s).toBe("published");
    expect((await api("GET", "/me/moderation", { token: owner.token })).body.items[0]).toMatchObject({ reversed: true, appeal: { status: "accepted" } });

    // تقييد الحساب: لا نشر ولا تعليقات، والتصفح مسموح
    await api("POST", "/reports", { token: r1.token, body: { targetType: "user", targetId: owner.id, reason: "spam" } });
    await api("POST", `/admin/moderation/cases/user/${owner.id}/resolve`, { token: adm.token, body: { action: "limit_user", note: "سبام متكرر", days: 3 } });
    expect((await api("POST", "/posts", { token: owner.token, body: { type: "text", body: "x" } })).body.error.code).toBe("account_limited");
    expect((await api("GET", "/feed/following", { token: owner.token })).status).toBe(200);
    const lim = await api("GET", "/me/moderation", { token: owner.token });
    expect(lim.body.state).toBe("limited");
    await api("POST", `/me/moderation/${lim.body.items[0].id}/appeal`, { token: owner.token, body: { text: "لم أرسل سبام، حسابي اختُرق" } });
    await api("POST", `/admin/moderation/appeals/${lim.body.items[0].id}`, { token: adm.token, body: { decision: "accept", note: "تم التحقق" } });
    expect((await api("POST", "/posts", { token: owner.token, body: { type: "text", body: "عدت" } })).status).toBe(200);
  });

  it("الإيقاف من الإدارة يُسجَّل، وصاحب الحساب الموقوف يستأنف بكلمة المرور دون تسجيل الدخول", async () => {
    const adm = await admin(), u = await makeUser();
    await api("POST", `/admin/users/${u.id}/status`, { token: adm.token, body: { action: "suspend", reason: "مخالفة متكررة", days: 3 } });
    expect([401, 403]).toContain((await api("GET", "/me/settings", { token: u.token })).status); // الإيقاف يُنهي الجلسات
    const li = await api("POST", "/auth/login", { body: { identifier: u.email, password: "Passw0rd!x" } });
    expect([li.status, li.body.error?.code]).toEqual([403, "account_suspended"]);
    expect((await api("POST", "/auth/appeal", { body: { identifier: u.email, password: "wrong-pass", text: "أرجو مراجعة الإيقاف" } })).status).toBe(401);
    const ap = await api("POST", "/auth/appeal", { body: { identifier: u.email, password: "Passw0rd!x", text: "أرجو مراجعة الإيقاف" } });
    expect(ap.status).toBe(200);
    await api("POST", `/admin/moderation/appeals/${ap.body.id}`, { token: adm.token, body: { decision: "accept", note: "رفع الإيقاف" } });
    const [row] = await db.select({ s: schema.users.status }).from(schema.users).where(eq(schema.users.id, u.id));
    expect(row.s).toBe("active");
  });
});
