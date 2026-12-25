import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { io as ioc, type Socket } from "socket.io-client";
import { eq, sql } from "drizzle-orm";
import { api, getApp, makeUser } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { initRealtime } from "../src/lib/realtime.js";

type U = Awaited<ReturnType<typeof makeUser>>;
let base = "";
const sockets: Socket[] = [];
beforeAll(async () => {
  const a = await getApp();
  initRealtime(a.server);
  await a.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(a.server.address() as { port: number }).port}`;
});
afterAll(() => { for (const s of sockets) s.close(); });
async function connect(u: U) {
  const s = ioc(base, { path: "/realtime", auth: { token: u.token }, transports: ["websocket"], forceNew: true });
  sockets.push(s);
  await new Promise<void>((res, rej) => { s.once("connect", () => res()); s.once("connect_error", rej); });
  return s;
}
function waitFor<T = any>(s: Socket, ev: string, pred: (x: T) => boolean = () => true, ms = 6000) {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => { s.off(ev, h); rej(new Error(`timeout ${ev}`)); }, ms);
    const h = (x: T) => { if (pred(x)) { clearTimeout(t); s.off(ev, h); res(x); } };
    s.on(ev, h);
  });
}
const never = (s: Socket, ev: string, ms = 800) => new Promise<boolean>((res) => {
  const h = () => { clearTimeout(t); res(false); };
  const t = setTimeout(() => { s.off(ev, h); res(true); }, ms);
  s.once(ev, h);
});
async function dm(a: U, b: U) {
  await api("POST", `/users/${b.id}/follow`, { token: a.token });
  await api("POST", `/users/${a.id}/follow`, { token: b.token });
  return (await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } })).body.conversation.id as string;
}
async function group(owner: U, others: U[]) {
  for (const o of others) { await api("POST", `/users/${o.id}/follow`, { token: owner.token }); await api("POST", `/users/${owner.id}/follow`, { token: o.token }); }
  return (await api("POST", "/conversations", { token: owner.token, body: { type: "group", title: "g", userIds: others.map((o) => o.id) } })).body.conversation.id as string;
}
const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString();


const send = (u: U, cid: string, body: Record<string, unknown>) => api("POST", `/conversations/${cid}/messages`, { token: u.token, body });
const notifs = async (uid: string) => (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, uid)));

describe("سلاسل الردود", () => {
  it("الرد في سلسلة: عدد الردود، الإخفاء من المحادثة الرئيسية، وتنبيه المشاركين فقط", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const cid = await group(a, [b, c]);
    const root = (await send(a, cid, { body: "متى الاجتماع؟" })).body.message;
    const before = (await notifs(c.id)).length;
    const unreadBefore = (await api("GET", "/conversations", { token: c.token })).body.items.find((x: any) => x.id === cid).unread;
    const sa = await connect(a);
    const got = waitFor<any>(sa, "message:new", (m) => m.threadRootId === root.id);
    const r1 = await send(b, cid, { body: "الساعة 5", threadRootId: root.id });
    expect(r1.status).toBe(200);
    expect(r1.body.message.threadRootId).toBe(root.id);
    const live = await got;
    expect(live.alert.muted).toBe(false); // صاحب الرسالة الأصلية مشارك في السلسلة

    // المحادثة الرئيسية لا تعرض رد السلسلة، والأصلية تحمل العدد
    const main = (await api("GET", `/conversations/${cid}/messages`, { token: c.token })).body.items;
    expect(main.find((m: any) => m.id === r1.body.message.id)).toBeUndefined();
    const rootView = main.find((m: any) => m.id === root.id);
    expect(rootView.thread).toMatchObject({ count: 1 });
    expect(rootView.thread.participants).toContain(b.id);

    // قائمة المحادثات: لا يُحسب غير مقروء ولا يصير معاينة
    const conv = (await api("GET", "/conversations", { token: c.token })).body.items.find((x: any) => x.id === cid);
    expect(conv.lastMessage.id).toBe(root.id);
    expect(conv.unread).toBe(unreadBefore);

    // c ليس مشاركاً: لا إشعار؛ a (صاحب الأصلية) يحصل على إشعار
    expect((await notifs(c.id)).length).toBe(before);
    await send(c, cid, { body: "موافق", threadRootId: root.id });
    const r3 = await send(b, cid, { body: "ممتاز", threadRootId: root.id });
    expect(r3.status).toBe(200);
    const cn = (await notifs(c.id)).filter((n) => (n.data as any)?.threadRootId === root.id);
    expect(cn.length).toBe(1); // صار مشاركاً بعد رده

    const th = await api("GET", `/messages/${root.id}/thread`, { token: c.token });
    expect(th.status).toBe(200);
    expect(th.body.root.id).toBe(root.id);
    expect(th.body.items.map((m: any) => m.body)).toEqual(["الساعة 5", "موافق", "ممتاز"]);
    expect(th.body.root.thread.count).toBe(3);

    // البحث داخل المحادثة يجد ردود السلاسل
    const found = (await api("GET", `/conversations/${cid}/messages?q=${encodeURIComponent("ممتاز")}`, { token: a.token })).body.items;
    expect(found[0]?.threadRootId).toBe(root.id);
  });

  it("رفض السلاسل غير الصالحة وغير الأعضاء", async () => {
    const a = await makeUser(), b = await makeUser(), x = await makeUser();
    const cid = await dm(a, b), other = await dm(a, x);
    const root = (await send(a, cid, { body: "أصل" })).body.message;
    const reply = (await send(b, cid, { body: "رد", threadRootId: root.id })).body.message;
    expect((await send(a, cid, { body: "سلسلة داخل سلسلة", threadRootId: reply.id })).body.error.code).toBe("invalid_thread");
    expect((await send(a, other, { body: "محادثة أخرى", threadRootId: root.id })).body.error.code).toBe("invalid_thread");
    const prot = (await send(a, cid, { body: "سر", ephemeral: { viewLimit: 1 } })).body.message;
    expect((await send(b, cid, { body: "رد", threadRootId: prot.id })).body.error.code).toBe("invalid_thread");
    expect((await send(b, cid, { body: "رد محمي", threadRootId: root.id, ephemeral: { viewLimit: 1 } })).body.error.code).toBe("invalid_thread");
    expect((await api("GET", `/messages/${root.id}/thread`, { token: x.token })).status).toBe(404);
    expect((await api("GET", `/messages/${reply.id}/thread`, { token: a.token })).body.error.code).toBe("invalid_thread");
  });
});

describe("حفظ الرسائل", () => {
  it("حفظ وإلغاء، القائمة الخاصة، والاختفاء عند الحذف أو المغادرة", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const cid = await group(a, [b, c]);
    const m1 = (await send(a, cid, { body: "عنوان المكان" })).body.message;
    const m2 = (await send(c, cid, { body: "رقم الهاتف" })).body.message;
    expect((await api("POST", `/messages/${m1.id}/bookmark`, { token: b.token })).body.bookmarked).toBe(true);
    expect((await api("POST", `/messages/${m1.id}/bookmark`, { token: b.token })).status).toBe(200); // تكرار آمن
    await api("POST", `/messages/${m2.id}/bookmark`, { token: b.token });
    let list = (await api("GET", "/me/saved-messages", { token: b.token })).body.items;
    expect(list.map((x: any) => x.body)).toEqual(["رقم الهاتف", "عنوان المكان"]);
    expect(list[0].conversation.id).toBe(cid);
    expect(list[0].bookmarked).toBe(true);
    // خاص بكل مستخدم
    expect((await api("GET", "/me/saved-messages", { token: a.token })).body.items).toEqual([]);
    const seen = (await api("GET", `/conversations/${cid}/messages`, { token: a.token })).body.items.find((m: any) => m.id === m1.id);
    expect(seen.bookmarked).toBe(false);

    // حذف للجميع: يختفي من المحفوظات
    await api("DELETE", `/messages/${m2.id}?for=everyone`, { token: c.token });
    list = (await api("GET", "/me/saved-messages", { token: b.token })).body.items;
    expect(list.map((x: any) => x.id)).toEqual([m1.id]);
    // إلغاء
    await api("DELETE", `/messages/${m1.id}/bookmark`, { token: b.token });
    expect((await api("GET", "/me/saved-messages", { token: b.token })).body.items).toEqual([]);
    // المغادرة: المحفوظ لا يظهر بعد ذلك
    await api("POST", `/messages/${m1.id}/bookmark`, { token: c.token });
    await api("DELETE", `/conversations/${cid}/members/${c.id}`, { token: c.token });
    expect((await api("GET", "/me/saved-messages", { token: c.token })).body.items).toEqual([]);
  });

  it("لا تُحفظ الرسائل المحمية ولا رسائل محادثة لست عضواً فيها", async () => {
    const a = await makeUser(), b = await makeUser(), x = await makeUser();
    const cid = await dm(a, b);
    const prot = (await send(a, cid, { body: "سر", ephemeral: { viewLimit: 1 } })).body.message;
    expect((await api("POST", `/messages/${prot.id}/bookmark`, { token: b.token })).body.error.code).toBe("cannot_bookmark");
    const m = (await send(a, cid, { body: "عادي" })).body.message;
    expect((await api("POST", `/messages/${m.id}/bookmark`, { token: x.token })).status).toBe(404);
  });
});

describe("فلترة الرسائل حسب النوع", () => {
  it("روابط، مواقع، استطلاعات، ولا تظهر الرسائل المحمية", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    await send(a, cid, { body: "شاهد https://example.com/x" });
    await send(a, cid, { body: "نص عادي" });
    await send(a, cid, { body: "سر https://secret.example", ephemeral: { viewLimit: 1 } });
    await api("POST", `/conversations/${cid}/location`, { token: a.token, body: { lat: 36.7, lng: 3.05, accuracy: 10 } });
    await api("POST", `/conversations/${cid}/poll`, { token: a.token, body: { question: "س؟", options: ["أ", "ب"] } });
    const get = async (type: string) => (await api("GET", `/conversations/${cid}/messages?type=${type}`, { token: b.token })).body.items;
    expect((await get("link")).map((m: any) => m.body)).toEqual(["شاهد https://example.com/x"]);
    expect((await get("location")).map((m: any) => m.kind)).toEqual(["location"]);
    expect((await get("poll")).map((m: any) => m.kind)).toEqual(["poll"]);
    expect(await get("media")).toEqual([]);
    expect((await api("GET", `/conversations/${cid}/messages?type=bogus`, { token: b.token })).status).toBe(400);
  });
});

describe("مؤشر الكتابة", () => {
  it("عدة كاتبين، والتوقف عند الإرسال وعند انقطاع الاتصال", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const cid = await group(a, [b, c]);
    const sa = await connect(a), sb = await connect(b), sc = await connect(c);
    let gotB = waitFor<any>(sa, "typing", (p) => p.userId === b.id && p.typing);
    let gotC = waitFor<any>(sa, "typing", (p) => p.userId === c.id && p.typing);
    sb.emit("typing", { conversationId: cid, typing: true });
    sc.emit("typing", { conversationId: cid, typing: true });
    await Promise.all([gotB, gotC]);
    // الإرسال يوقف مؤشر b لدى الآخرين
    gotB = waitFor<any>(sa, "typing", (p) => p.userId === b.id && p.typing === false);
    await send(b, cid, { body: "مرحبا" });
    await gotB;
    // انقطاع c يوقف مؤشره
    gotC = waitFor<any>(sa, "typing", (p) => p.userId === c.id && p.typing === false);
    sc.close();
    await gotC;
    // إيقاف بلا كتابة سابقة لا يُرسل شيئاً
    const quiet = never(sa, "typing");
    sb.emit("typing", { conversationId: cid, typing: false });
    expect(await quiet).toBe(true);
  });
});

describe("حالة «متاح للمكالمات»", () => {
  it("تظهر للطرف الآخر", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    expect((await api("PATCH", "/me/settings", { token: a.token, body: { presenceStatus: "calls", presenceMinutes: 60 } })).status).toBe(200);
    const conv = (await api("GET", `/conversations/${cid}`, { token: b.token })).body;
    const peer = (conv.conversation?.members ?? conv.members ?? []).find((m: any) => m.id === a.id);
    expect(peer?.status?.mode).toBe("calls");
  });
});
