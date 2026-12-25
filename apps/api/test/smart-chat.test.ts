import { describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import { api, getApp, makeUser, readyMedia, fixture, pngBuffer } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { runJobsOnce } from "../src/jobs.js";

type U = { id: string; token: string };
async function dm(a: U, b: U) {
  await api("POST", `/users/${b.id}/follow`, { token: a.token });
  await api("POST", `/users/${a.id}/follow`, { token: b.token });
  const c = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
  return c.body.conversation.id as string;
}
const send = (u: U, cid: string, body: Record<string, unknown>) => api("POST", `/conversations/${cid}/messages`, { token: u.token, body });
const open = (u: U, id: string, key: string) => api("POST", `/messages/${id}/open`, { token: u.token, body: { key } });
const fetchUrl = async (url: string) => (await getApp()).inject({ method: "GET", url: url.replace(/^https?:\/\/[^/]+/, "") });

describe("الرسائل المحمية (المؤقتة)", () => {
  it("مرة واحدة: المحتوى لا يظهر في القائمة أو الإشعار أو البحث، ويُفتح مرة واحدة فقط", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const r = await send(a, cid, { body: "سر للغاية xyzsecret", clientId: "e1", ephemeral: { viewLimit: 1 } });
    expect(r.status).toBe(200);
    expect(r.body.message.body).toBeNull();
    expect(r.body.message.ephemeral).toMatchObject({ viewLimit: 1, remaining: 1, contentKind: "text" });
    const list = await api("GET", `/conversations/${cid}/messages`, { token: b.token });
    expect(JSON.stringify(list.body)).not.toContain("xyzsecret");
    const inbox = await api("GET", "/conversations", { token: b.token });
    const row = inbox.body.items.find((c: { id: string }) => c.id === cid);
    expect(row.lastMessage.body).toBeNull();
    expect(row.lastMessage.ephemeral).toBe(true);
    expect((await api("GET", "/messages/search?q=xyzsecret", { token: b.token })).body.items).toHaveLength(0);
    expect((await api("GET", `/conversations/${cid}/messages?q=xyzsecret`, { token: b.token })).body.items).toHaveLength(0);
    const [n] = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, b.id));
    expect(JSON.stringify(n?.data ?? {})).not.toContain("xyzsecret");

    const o = await open(b, r.body.message.id, "key-aaaa-1");
    expect(o.status).toBe(200);
    expect(o.body.content.body).toBe("سر للغاية xyzsecret");
    expect(o.body).toMatchObject({ opens: 1, remaining: 0, viewSeconds: 10 });
    // نفس الطلب يُعاد (انقطاع أثناء الفتح): يعيد المحتوى دون استهلاك
    const again = await open(b, r.body.message.id, "key-aaaa-1");
    expect(again.status).toBe(200);
    expect(again.body.opens).toBe(1);
    // محاولة جديدة بمفتاح آخر: انتهت
    const third = await open(b, r.body.message.id, "key-bbbb-2");
    expect(third.status).toBe(410);
    expect(third.body.error.code).toBe("view_limit_reached");
    // المرسل يرى أنها فُتحت، وتُحذف بعد مهلة العرض
    const mine = await api("GET", `/conversations/${cid}/messages`, { token: a.token });
    expect(mine.body.items[0].ephemeral.openedBy[0]).toMatchObject({ userId: b.id, opens: 1 });
    const [row2] = await db.select().from(schema.messages).where(eq(schema.messages.id, r.body.message.id));
    expect(row2.expiresAt).not.toBeNull();
    expect(row2.expiresAt!.getTime() - Date.now()).toBeLessThan(80_000);
  });

  it("طلبات فتح متزامنة لا تتجاوز الحد (العدّاد ذرّي في الخادم)", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const r = await send(a, cid, { body: "مرتان", ephemeral: { viewLimit: 2 } });
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => open(b, r.body.message.id, `parallel-key-${i}`)));
    expect(results.filter((x) => x.status === 200)).toHaveLength(2);
    expect(results.filter((x) => x.status === 410)).toHaveLength(6);
    const [v] = await db.select().from(schema.messageViews).where(eq(schema.messageViews.messageId, r.body.message.id));
    expect(v.opens).toBe(2);
  });

  it("غير الأعضاء لا يفتحون الرسالة، والمحمية لا تُعدَّل ولا يُعاد توجيهها", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const cid = await dm(a, b);
    const r = await send(a, cid, { body: "خاص", ephemeral: { viewLimit: 3 } });
    expect((await open(c, r.body.message.id, "outsider-1")).status).toBe(404);
    expect((await api("PATCH", `/messages/${r.body.message.id}`, { token: a.token, body: { body: "x" } })).status).toBe(403);
    expect((await api("POST", `/messages/${r.body.message.id}/forward`, { token: b.token, body: { conversationIds: [cid] } })).body.error.code).toBe("cannot_forward");
    // رسالة عادية لا تُفتح بهذا المسار
    const plain = await send(a, cid, { body: "عادية" });
    expect((await open(b, plain.body.message.id, "plain-key-1")).body.error.code).toBe("not_protected");
    // الملصقات والهدايا لا تُحمى
    expect((await send(a, cid, { kind: "gif", gifUrl: "https://media.giphy.com/media/x/giphy.gif", ephemeral: { viewLimit: 1 } })).status).toBe(200);
  });

  it("صورة محمية: الرابط قصير الصلاحية وبلا تخزين، والرابط العادي بلا توقيع مرفوض", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const img = await readyMedia(a.token, await pngBuffer(), "p.png", "?purpose=message");
    const r = await send(a, cid, { kind: "image", mediaId: img.id, ephemeral: { viewLimit: 1, viewSeconds: 5 } });
    expect(r.body.message.media).toBeNull();
    expect(r.body.message.ephemeral.contentKind).toBe("image");
    expect((await fetchUrl(`/v1/media/${img.id}/md`)).statusCode).toBe(403);
    const o = await open(b, r.body.message.id, "img-key-01");
    const url = Object.values(o.body.content.media.urls)[0] as string;
    const exp = Number(new URL(url).searchParams.get("exp"));
    expect(exp - Date.now() / 1000).toBeLessThanOrEqual(121);
    const res = await fetchUrl(url);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    // تزوير علامة «بلا تخزين» يُبطل التوقيع
    expect((await fetchUrl(url.replace("&ns=1", ""))).statusCode).toBe(403);
    expect(o.body.viewSeconds).toBe(5);
  });

  it("صوت يُسمع مرة واحدة: الموجة لا تُرسل، والمدة من الخادم", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const m = await readyMedia(a.token, fixture("voice.webm"), "v.webm", "?purpose=voice");
    const r = await send(a, cid, { kind: "audio", mediaId: m.id, waveform: [10, 20, 30], ephemeral: { viewLimit: 1 } });
    expect(r.status).toBe(200);
    expect(r.body.message.ephemeral.contentKind).toBe("voice");
    expect(r.body.message.ephemeral.durationMs).toBe(m.durationMs);
    const o = await open(b, r.body.message.id, "voice-key-1");
    expect(o.body.content.meta.voice).toBe(true);
    expect(o.body.content.media.urls.audio).toBeTruthy();
    // مهلة الحذف تكفي لسماع المقطع كاملاً
    const [row] = await db.select().from(schema.messages).where(eq(schema.messages.id, r.body.message.id));
    expect(row.expiresAt!.getTime() - Date.now()).toBeGreaterThan(50_000);
  });

  it("انتهاء بعد أول فتح، وانتهاء بمؤقت: يُحذف المحتوى فعلياً ويختفي من المحادثة", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const r = await send(a, cid, { body: "بعد الفتح", ephemeral: { expireAfterOpenSec: 30 } });
    expect(r.body.message.ephemeral.viewLimit).toBeNull();
    await open(b, r.body.message.id, "after-open-1");
    await open(b, r.body.message.id, "after-open-2"); // بلا حد للمرات حتى الانتهاء
    const [row] = await db.select().from(schema.messages).where(eq(schema.messages.id, r.body.message.id));
    expect(Math.round((row.expiresAt!.getTime() - Date.now()) / 1000)).toBeLessThanOrEqual(30);
    const t = await send(a, cid, { body: "مؤقت", ttlSec: 10 });
    expect(new Date(t.body.message.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(10_500);
    // نحاكي مرور الوقت: تنتهي الرسالتان ويُحذف محتواهما ويختفيان من المحادثة
    await db.execute(sql`UPDATE messages SET expires_at = now() - interval '1 second' WHERE id IN (${r.body.message.id}, ${t.body.message.id})`);
    expect((await open(b, r.body.message.id, "after-open-3")).status).toBe(410);
    await runJobsOnce(undefined, { force: true });
    const gone = await db.select().from(schema.messages).where(eq(schema.messages.id, r.body.message.id));
    expect(gone[0].body).toBeNull();
    expect(gone[0].deletedAt).not.toBeNull();
    expect(await db.select().from(schema.messageViews).where(eq(schema.messageViews.messageId, r.body.message.id))).toHaveLength(0);
    const list = await api("GET", `/conversations/${cid}/messages`, { token: b.token });
    expect(list.body.items.map((m: { id: string }) => m.id)).not.toContain(r.body.message.id);
    expect(list.body.items.map((m: { id: string }) => m.id)).not.toContain(t.body.message.id);
  });

  it("الرد على رسالة محمية لا يكشف نصها", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const r = await send(a, cid, { body: "quote-secret", ephemeral: { viewLimit: 1 } });
    const rep = await send(b, cid, { body: "ok", replyToId: r.body.message.id });
    expect(rep.body.message.replyTo).toMatchObject({ body: null, protected: true });
  });

  it("المجموعة: الحد لكل عضو، وتُحذف بعد أن يستنفده الجميع", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await api("POST", `/users/${a.id}/follow`, { token: b.token });
    await api("POST", `/users/${a.id}/follow`, { token: c.token });
    await api("POST", `/users/${b.id}/follow`, { token: a.token });
    await api("POST", `/users/${c.id}/follow`, { token: a.token });
    const g = await api("POST", "/conversations", { token: a.token, body: { type: "group", userIds: [b.id, c.id], title: "g" } });
    const cid = g.body.conversation.id;
    const r = await send(a, cid, { body: "للمجموعة", ephemeral: { viewLimit: 1 } });
    expect((await open(b, r.body.message.id, "group-b-1")).status).toBe(200);
    let [row] = await db.select().from(schema.messages).where(eq(schema.messages.id, r.body.message.id));
    expect(row.expiresAt).toBeNull(); // c لم يفتحها بعد
    expect((await open(c, r.body.message.id, "group-c-1")).status).toBe(200);
    [row] = await db.select().from(schema.messages).where(eq(schema.messages.id, r.body.message.id));
    expect(row.expiresAt).not.toBeNull();
  });

  it("إبلاغ تصوير الشاشة: ملاحظة واحدة للمرسل، ولا شيء للرسائل العادية", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const r = await send(a, cid, { body: "s", ephemeral: { viewLimit: 1 } });
    await api("POST", `/messages/${r.body.message.id}/screenshot`, { token: b.token });
    await api("POST", `/messages/${r.body.message.id}/screenshot`, { token: b.token });
    const list = await api("GET", `/conversations/${cid}/messages`, { token: a.token });
    const notes = list.body.items.filter((m: { kind: string; body: string }) => m.kind === "system" && m.body === "screenshot");
    expect(notes).toHaveLength(1);
    expect(notes[0].meta).toMatchObject({ userId: b.id, messageId: r.body.message.id });
    const plain = await send(a, cid, { body: "p" });
    await api("POST", `/messages/${plain.body.message.id}/screenshot`, { token: b.token });
    const c = await makeUser();
    expect((await api("POST", `/messages/${r.body.message.id}/screenshot`, { token: c.token })).status).toBe(404);
  });

  it("قيم غير صالحة مرفوضة", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    expect((await send(a, cid, { body: "x", ephemeral: { viewLimit: 0 } })).status).toBe(400);
    expect((await send(a, cid, { body: "x", ephemeral: { viewLimit: 1, viewSeconds: 1 } })).status).toBe(400);
    expect((await send(a, cid, { body: "x", ttlSec: 5 })).status).toBe(400);
    expect((await send(a, cid, { body: "x", ttlSec: 8 * 86400 })).status).toBe(400);
  });
});
