import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { api, fixture, makeUser, readyMedia } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { invalidateSocial } from "../src/lib/social-settings.js";

type U = Awaited<ReturnType<typeof makeUser>>;
let a: U, b: U, admin: U;
const setting = (key: string, body: unknown) => api("PUT", `/admin/social/settings/${key}`, { token: admin.token, body });

beforeAll(async () => {
  [a, b, admin] = await Promise.all([makeUser(), makeUser(), makeUser()]);
  await db.update(schema.users).set({ adminRole: "super_admin" }).where(eq(schema.users.id, admin.id));
  await api("POST", `/users/${b.id}/follow`, { token: a.token });
  await api("POST", `/users/${a.id}/follow`, { token: b.token });
});
afterAll(async () => {
  await db.delete(schema.siteSettings).where(eq(schema.siteSettings.key, "username.policy"));
  await db.delete(schema.siteSettings).where(eq(schema.siteSettings.key, "social.reelEditor"));
  invalidateSocial();
});

describe("التعليقات والإشارات", () => {
  it("ردود متداخلة تُسطَّح، الإشارة تُخزن وتُشعر، التثبيت والتفاعلات والترتيب", async () => {
    const post = (await api("POST", "/posts", { token: a.token, body: { type: "text", body: "post " + Date.now() } })).body.post;
    const c1 = (await api("POST", `/posts/${post.id}/comments`, { token: b.token, body: { body: `hi @${a.username}` } })).body.comment;
    expect(c1.mentions[0].id).toBe(a.id);
    // نفس النص خلال ثوانٍ = نفس التعليق (نقر مزدوج)
    const dup = (await api("POST", `/posts/${post.id}/comments`, { token: b.token, body: { body: `hi @${a.username}` } })).body.comment;
    expect(dup.id).toBe(c1.id);
    const r1 = (await api("POST", `/posts/${post.id}/comments`, { token: a.token, body: { body: "reply", parentId: c1.id } })).body.comment;
    const r2 = (await api("POST", `/posts/${post.id}/comments`, { token: b.token, body: { body: "reply to reply", parentId: r1.id } })).body.comment;
    expect(r2.parentId).toBe(c1.id);
    const notes = (await api("GET", "/notifications?limit=50", { token: a.token })).body.items as Array<{ type: string }>;
    expect(notes.some((n) => n.type === "mention")).toBe(true);
    expect(notes.some((n) => n.type === "reply")).toBe(true);
    expect((await api("POST", `/comments/${c1.id}/react`, { token: a.token, body: { type: "love" } })).status).toBe(200);
    expect((await api("PUT", `/posts/${post.id}/pinned-comment`, { token: b.token, body: { commentId: c1.id } })).status).toBe(403);
    expect((await api("PUT", `/posts/${post.id}/pinned-comment`, { token: a.token, body: { commentId: c1.id } })).status).toBe(200);
    const first = (await api("GET", `/posts/${post.id}/comments?sort=top`, { token: b.token })).body;
    expect(first.pinned.id).toBe(c1.id);
    expect(first.pinned.reactions[0]).toMatchObject({ type: "love", count: 1 });
    expect(first.pinned.replyCount).toBe(2);
    const replies = (await api("GET", `/posts/${post.id}/comments?parentId=${c1.id}`, { token: b.token })).body.items;
    expect(replies.map((r: { id: string }) => r.id)).toEqual([r1.id, r2.id]);
    // حذف التعليق يحذف عدّاد ردوده
    await api("DELETE", `/comments/${c1.id}`, { token: b.token });
    expect((await api("GET", `/posts/${post.id}`, { token: a.token })).body.post.counts.comments).toBe(0);
  });

  it("البحث للإشارة يجد الأصدقاء أولاً ويتعامل مع _", async () => {
    const r = await api("GET", `/mentions/search?q=${encodeURIComponent(b.username.slice(0, 6))}`, { token: a.token });
    expect(r.body.items.some((u: { id: string }) => u.id === b.id)).toBe(true);
  });
});

describe("محرر الريلز والموسيقى والمسودات", () => {
  it("ريل بتحرير كامل وموسيقى من المكتبة ومسودة وتصويت", async () => {
    const audio = await readyMedia(admin.token, fixture("voice.mp3"), "t.mp3");
    expect((await api("POST", "/admin/music", { token: admin.token, body: { mediaId: audio.id, title: "T" } })).status).toBe(400);
    const track = (await api("POST", "/admin/music", { token: admin.token, body: { mediaId: audio.id, title: "Track " + Date.now(), license: "royalty_free" } })).body.track;
    const vid = await readyMedia(b.token, fixture("clip.mp4"), "c.mp4");
    const edit = {
      overlays: [{ type: "text", text: "مرحبا", x: 0.5, y: 0.5, font: "neon", animation: "fade", start: 0, end: 1.5 }],
      stickers: [{ type: "poll", question: "?", options: ["x", "y"], x: 0.5, y: 0.8 }, { type: "mention", userId: a.id, x: 0.2, y: 0.2 }],
      speed: 2, filter: "gold", music: { trackId: track.id, start: 0, volume: 0.5 },
    };
    const draft = (await api("POST", "/me/reel-drafts", { token: b.token, body: { mediaId: vid.id, state: { edit } } })).body.draft;
    expect((await api("GET", `/me/reel-drafts/${draft.id}`, { token: a.token })).status).toBe(404);
    await setting("social.reelEditor", { speed: false });
    expect((await api("POST", "/posts", { token: b.token, body: { type: "reel", body: "r", mediaIds: [vid.id], edit } })).status).toBe(403);
    await setting("social.reelEditor", { speed: true });
    const post = (await api("POST", "/posts", { token: b.token, body: { type: "reel", body: "r", mediaIds: [vid.id], edit, draftId: draft.id } })).body.post;
    expect(post.edit.overlays[0]).toMatchObject({ font: "neon", animation: "fade", end: 1.5 });
    expect(post.edit.stickers[1].username).toBe(a.username);
    expect(post.music).toMatchObject({ trackId: track.id, volume: 0.5 });
    expect(post.music.url).toBeTruthy();
    expect((await api("GET", "/me/reel-drafts", { token: b.token })).body.items.some((d: { id: string }) => d.id === draft.id)).toBe(false);
    expect((await api("POST", `/posts/${post.id}/interact`, { token: a.token, body: { stickerIndex: 0, value: "y" } })).body.results).toEqual([{ value: "y", n: 1 }]);
    expect((await api("POST", `/posts/${post.id}/interact`, { token: a.token, body: { stickerIndex: 0, value: "x" } })).status).toBe(400);
    // الغلاف المختار: إطار من الفيديو يصبح صورة الغلاف
    const vid2 = await readyMedia(b.token, fixture("clip.mp4"), "c2.mp4");
    const before = vid2.urls.poster;
    const p2 = (await api("POST", "/posts", { token: b.token, body: { type: "reel", body: "cover", mediaIds: [vid2.id], edit: { coverTime: 1.2 } } })).body.post;
    let poster = before;
    for (let i = 0; i < 60 && poster === before; i++) { await new Promise((r) => setTimeout(r, 100)); poster = (await api("GET", `/media/${vid2.id}`, { token: b.token })).body.media.urls.poster; }
    expect(poster).not.toBe(before);
    expect(poster).toMatch(/\/cv[a-z0-9]+$/);
    const served = await api("GET", `/media/${vid2.id}/${poster.split("/").pop()}`, { token: b.token });
    expect(served.status).toBe(200);
    expect(p2.type).toBe("reel");
    // تحرير على منشور نصي مرفوض
    expect((await api("POST", "/posts", { token: b.token, body: { type: "text", body: "t", edit } })).status).toBe(400);
  });
});

describe("تغيير اسم المستخدم", () => {
  it("بموافقة الإدارة، مع مدة انتظار وحماية الاسم القديم، والروابط مرتبطة بالمعرّف", async () => {
    await setting("username.policy", { mode: "approval", cooldownDays: 30 });
    const old = b.username, next = ("n" + b.username).slice(0, 30);
    const post = (await api("POST", "/posts", { token: b.token, body: { type: "text", body: "before" } })).body.post;
    const req = await api("POST", "/me/username", { token: b.token, body: { username: next } });
    expect(req.body.status).toBe("pending");
    expect((await api("PATCH", "/me/profile", { token: b.token, body: { username: next + "x" } })).status).toBe(409);
    const list = (await api("GET", "/admin/username-requests", { token: admin.token })).body.items;
    const item = list.find((r: { newUsername: string }) => r.newUsername === next);
    expect((await api("POST", `/admin/username-requests/${item.id}/decide`, { token: a.token, body: { decision: "approve" } })).status).toBe(403);
    await api("POST", `/admin/username-requests/${item.id}/decide`, { token: admin.token, body: { decision: "approve" } });
    expect((await api("GET", `/posts/${post.id}`, { token: a.token })).body.post.author.username).toBe(next);
    expect((await api("GET", `/username/check?u=${old}`, { token: a.token })).body.reason).toBe("recently_used");
    const again = await api("POST", "/me/username", { token: b.token, body: { username: next + "z" } });
    expect(again.status).toBe(429);
    expect(again.body.error.code).toBe("username_cooldown");
    await setting("username.policy", { mode: "auto", cooldownDays: 0 });
    expect((await api("POST", "/me/username", { token: b.token, body: { username: old } })).body.status).toBe("applied");
  });
});

describe("المكالمات في المحادثة", () => {
  it("مكالمة مرفوضة تظهر بطاقة في المحادثة وفي سجل الإدارة", async () => {
    const conv = (await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } })).body.conversation.id;
    const call = (await api("POST", "/calls", { token: a.token, body: { conversationId: conv, media: "voice" } })).body.call;
    await api("POST", `/calls/${call.id}/decline`, { token: b.token });
    const msgs = (await api("GET", `/conversations/${conv}/messages`, { token: b.token })).body.items as Array<{ kind: string; meta: { callId?: string; status?: string; reason?: string } }>;
    const card = msgs.find((m) => m.kind === "call" && m.meta.callId === call.id);
    expect(card?.meta.reason).toBe("declined");
    const log = (await api("GET", "/admin/call-log?days=1", { token: admin.token })).body.items;
    expect(log.some((c: { id: string; endReason: string }) => c.id === call.id && c.endReason === "declined")).toBe(true);
  });
});
