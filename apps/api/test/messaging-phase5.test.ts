import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { api, makeUser, upload, readyMedia, fixture, pngBuffer } from "./helpers.js";
import { db, schema } from "../src/db/index.js";

async function withRole(role: string) {
  const u = await makeUser();
  await db.update(schema.users).set({ adminRole: role as "admin" }).where(eq(schema.users.id, u.id));
  return u;
}
async function mutual(a: { id: string; token: string }, b: { id: string; token: string }) {
  await api("POST", `/users/${b.id}/follow`, { token: a.token });
  await api("POST", `/users/${a.id}/follow`, { token: b.token });
}
async function dm(a: { id: string; token: string }, b: { id: string; token: string }) {
  await mutual(a, b);
  const c = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
  return c.body.conversation.id as string;
}

describe("الرسائل الصوتية", () => {
  it("تسجيل المتصفح (webm بلا صورة) وملف mp4 صوتي يُقبلان صوتاً ويُحوَّلان إلى m4a", async () => {
    const a = await makeUser();
    for (const [buf, name] of [[fixture("voice.webm"), "v.webm"], [fixture("voice-isom.mp4"), "v.mp4"], [fixture("voice-stream.webm"), "rec.webm"]] as const) {
      const m = await readyMedia(a.token, buf, name, "?purpose=voice");
      expect(m.kind).toBe("audio");
      expect(m.status).toBe("ready");
      expect(m.durationMs).toBeGreaterThan(900);
      expect(Object.keys(m.urls)).toContain("audio");
    }
  });

  it("ملف فيديو أو صورة لا يُقبل رسالةً صوتية", async () => {
    const a = await makeUser();
    const v = await upload(a.token, fixture("clip.mp4"), "c.mp4", "?purpose=voice");
    expect(v.status).toBe(400);
    const i = await upload(a.token, await pngBuffer(), "i.png", "?purpose=voice");
    expect(i.status).toBe(400);
  });

  it("الرسالة الصوتية تحمل الموجة، والمدة يحددها الخادم لا العميل، وتظهر مؤشراً في قائمة المحادثات", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const m = await readyMedia(a.token, fixture("voice.webm"), "v.webm", "?purpose=voice");
    const wave = Array.from({ length: 48 }, (_, i) => (i * 7) % 100);
    const r = await api("POST", `/conversations/${cid}/messages`, { token: a.token, body: { kind: "audio", mediaId: m.id, waveform: wave, clientId: "v1" } });
    expect(r.status).toBe(200);
    expect(r.body.message.meta.voice).toBe(true);
    expect(r.body.message.meta.waveform).toEqual(wave);
    expect(r.body.message.meta.durationMs).toBe(m.durationMs);
    expect(r.body.message.media.kind).toBe("audio");
    // المستلم يرى الرسالة والملف
    const list = await api("GET", `/conversations/${cid}/messages`, { token: b.token });
    expect(list.body.items[0].meta.voice).toBe(true);
    const inbox = await api("GET", "/conversations", { token: b.token });
    const row = inbox.body.items.find((c: { id: string }) => c.id === cid);
    expect(row.lastMessage.voice).toBe(true);
    expect(row.lastMessage.durationMs).toBe(m.durationMs);
    expect(row.unread).toBe(1);
    // إعادة التوجيه تحافظ على أنها رسالة صوتية بموجتها
    const fw = await api("POST", `/messages/${r.body.message.id}/forward`, { token: b.token, body: { conversationIds: [cid] } });
    expect(fw.status).toBe(200);
    expect(fw.body.messages[0].meta.voice).toBe(true);
    expect(fw.body.messages[0].meta.waveform).toEqual(wave);
    expect(fw.body.messages[0].forwarded).toBe(true);
  });

  it("الموجة مرفوضة لغير الصوت، وقيمها محدودة، والملف يجب أن يكون صوتاً", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const img = await readyMedia(a.token, await pngBuffer(), "i.png", "?purpose=message");
    expect((await api("POST", `/conversations/${cid}/messages`, { token: a.token, body: { kind: "image", mediaId: img.id, waveform: [1, 2] } })).status).toBe(400);
    expect((await api("POST", `/conversations/${cid}/messages`, { token: a.token, body: { kind: "audio", mediaId: img.id, waveform: [1, 2] } })).body.error.code).toBe("audio_required");
    const m = await readyMedia(a.token, fixture("voice.webm"), "v.webm", "?purpose=voice");
    expect((await api("POST", `/conversations/${cid}/messages`, { token: a.token, body: { kind: "audio", mediaId: m.id, waveform: [101] } })).status).toBe(400);
    expect((await api("POST", `/conversations/${cid}/messages`, { token: a.token, body: { kind: "audio", mediaId: m.id, waveform: Array(65).fill(1) } })).status).toBe(400);
    // ملف صوتي لشخص آخر لا يُرسل باسمك
    const c = await makeUser();
    expect((await api("POST", `/conversations/${cid}/messages`, { token: c.token, body: { kind: "audio", mediaId: m.id, waveform: [1] } })).status).toBeGreaterThanOrEqual(400);
  });
});

describe("خلفية ونغمة لكل محادثة، ونغمات المستخدم", () => {
  it("الخلفية خاصة بالعضو ولا تؤثر على الطرف الآخر أو محادثاته الأخرى", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const c1 = await dm(a, b), c2 = await dm(a, c);
    expect((await api("PATCH", `/conversations/${c1}/me`, { token: a.token, body: { background: "gradient:#5b2bd8,#f5b301", tone: "ding" } })).status).toBe(200);
    const mine = await api("GET", `/conversations/${c1}`, { token: a.token });
    expect(mine.body.conversation.me.background).toBe("gradient:#5b2bd8,#f5b301");
    expect(mine.body.conversation.me.tone).toBe("ding");
    expect((await api("GET", `/conversations/${c1}`, { token: b.token })).body.conversation.me.background).toBeNull();
    expect((await api("GET", `/conversations/${c2}`, { token: a.token })).body.conversation.me.background).toBeNull();
    // إعادة الافتراضي
    await api("PATCH", `/conversations/${c1}/me`, { token: a.token, body: { background: null } });
    expect((await api("GET", `/conversations/${c1}`, { token: a.token })).body.conversation.me.background).toBeNull();
    // قيم غير صالحة
    expect((await api("PATCH", `/conversations/${c1}/me`, { token: a.token, body: { background: "javascript:alert(1)" } })).status).toBe(400);
    expect((await api("PATCH", `/conversations/${c1}/me`, { token: a.token, body: { tone: "loud" } })).status).toBe(400);
  });

  it("خلفية صورة: من وسائطك فقط، وتُعاد برابط موقّع لك", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const img = await readyMedia(a.token, await pngBuffer(320, 640), "bg.png", "?purpose=message");
    expect((await api("PATCH", `/conversations/${cid}/me`, { token: a.token, body: { background: `media:${img.id}` } })).status).toBe(200);
    const g = await api("GET", `/conversations/${cid}`, { token: a.token });
    expect(g.body.conversation.me.backgroundUrl).toMatch(/\/v1\/media\//);
    // وسائط شخص آخر مرفوضة
    expect((await api("PATCH", `/conversations/${cid}/me`, { token: b.token, body: { background: `media:${img.id}` } })).status).toBe(400);
  });

  it("نغمة المكالمات ونغمة الرسائل والاهتزاز تُحفظ في الإعدادات", async () => {
    const a = await makeUser();
    const s0 = await api("GET", "/me/settings", { token: a.token });
    expect(s0.body.settings.ringtone).toBe("whsto");
    expect(s0.body.settings.messageTone).toBe("pop");
    const s = await api("PATCH", "/me/settings", { token: a.token, body: { ringtone: "chime", messageTone: "none", vibrate: false } });
    expect(s.body.settings).toMatchObject({ ringtone: "chime", messageTone: "none", vibrate: false });
    expect((await api("PATCH", "/me/settings", { token: a.token, body: { ringtone: "x.mp3" } })).status).toBe(400);
  });
});

describe("تعديل الأرقام المعروضة (مدير عام)", () => {
  it("يُضاف للعرض فقط، العدد الحقيقي لا يتغير، ويُسجَّل في التدقيق؛ ولا يملكه المدير العادي", async () => {
    const sa = await withRole("super_admin"), ad = await withRole("admin"), u = await makeUser(), f = await makeUser();
    await api("POST", `/users/${u.id}/follow`, { token: f.token });
    const prof = async () => (await api("GET", `/users/${u.username}`, { token: f.token })).body.profile.followerCount;
    expect(await prof()).toBe(1);
    expect((await api("POST", "/admin/boosts", { token: ad.token, body: { type: "user", id: u.username, mode: "add", value: 500, reason: "test" } })).status).toBe(403);
    expect((await api("GET", `/admin/boosts/target?type=user&id=${u.username}`, { token: ad.token })).status).toBe(403);
    const r = await api("POST", "/admin/boosts", { token: sa.token, body: { type: "user", id: `@${u.username}`, mode: "add", value: 500, reason: "حملة إطلاق" } });
    expect(r.status).toBe(200);
    expect(r.body.target).toMatchObject({ real: 1, boost: 500, shown: 501 });
    expect(await prof()).toBe(501);
    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
    expect(row.followerCount).toBe(1); // الحقيقي كما هو
    // شروط صانع المحتوى تبقى على العدد الحقيقي
    const log = await api("GET", "/admin/boosts/log", { token: sa.token });
    const e = log.body.items.find((x: { targetId: string }) => x.targetId === u.id);
    expect(e.after).toMatchObject({ boost: 500, reason: "حملة إطلاق" });
    expect(e.before).toMatchObject({ boost: 0 });
    // التراجع
    await api("POST", "/admin/boosts", { token: sa.token, body: { type: "user", id: u.id, mode: "set", value: 0, reason: "تراجع" } });
    expect(await prof()).toBe(1);
    // لا يمكن أن يصبح سالباً، والسبب إلزامي
    expect((await api("POST", "/admin/boosts", { token: sa.token, body: { type: "user", id: u.id, mode: "add", value: -5, reason: "x y z" } })).status).toBe(400);
    expect((await api("POST", "/admin/boosts", { token: sa.token, body: { type: "user", id: u.id, mode: "add", value: 5 } })).status).toBe(400);
  });

  it("مشاهدات المنشور/Reel والقصة: الزيادة تظهر في العدد المعروض", async () => {
    const sa = await withRole("super_admin"), u = await makeUser();
    const p = await api("POST", "/posts", { token: u.token, body: { type: "text", body: "عداد", visibility: "public" } });
    const pid = p.body.post.id;
    await api("POST", "/admin/boosts", { token: sa.token, body: { type: "post", id: `https://whsto.com/post/${pid}`, mode: "set", value: 12000, reason: "اختبار" } });
    const g = await api("GET", `/posts/${pid}`, { token: u.token });
    expect(g.body.post.counts.views).toBe(12000);
    const [row] = await db.select().from(schema.posts).where(eq(schema.posts.id, pid));
    expect(row.viewCount).toBe(0);
    const st = await api("POST", "/stories", { token: u.token, body: { type: "text", text: "قصة", background: "#5b2bd8" } });
    expect(st.status).toBe(200);
    const sid = st.body.story.id;
    expect((await api("POST", "/admin/boosts", { token: sa.token, body: { type: "story", id: sid, mode: "add", value: 300, reason: "اختبار" } })).status).toBe(200);
    expect((await api("GET", `/stories/${sid}/insights`, { token: u.token })).body.viewCount).toBe(300);
    expect((await api("GET", "/admin/boosts/target?type=post&id=00000000-0000-0000-0000-000000000000", { token: sa.token })).status).toBe(404);
  });
});
