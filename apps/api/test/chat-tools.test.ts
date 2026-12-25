import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { io as ioc, type Socket } from "socket.io-client";
import { eq, sql } from "drizzle-orm";
import { api, getApp, makeUser } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { initRealtime } from "../src/lib/realtime.js";
import { runJobsOnce } from "../src/jobs.js";
import { dndUsers } from "../src/modules/messages.js";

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

describe("استطلاعات المحادثة", () => {
  it("إنشاء استطلاع، تصويت لحظي، تغيير وسحب التصويت، ومنع الخيارات غير الصالحة", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const cid = await group(a, [b, c]);
    const r = await api("POST", `/conversations/${cid}/poll`, { token: a.token, body: { question: "أين نلتقي؟", options: ["المقهى", "الحديقة", "البيت"] } });
    expect(r.status).toBe(200);
    expect(r.body.message.kind).toBe("poll");
    expect(r.body.message.poll).toMatchObject({ question: "أين نلتقي؟", multiple: false, closed: false, totalVoters: 0, myVotes: [] });
    expect(r.body.message.poll.options.map((o: { text: string }) => o.text)).toEqual(["المقهى", "الحديقة", "البيت"]);
    const mid = r.body.message.id as string;

    const sa = await connect(a);
    const got = waitFor<any>(sa, "poll:update", (p) => p.messageId === mid);
    const v = await api("POST", `/messages/${mid}/vote`, { token: b.token, body: { options: [1] } });
    expect(v.status).toBe(200);
    expect(v.body.poll.myVotes).toEqual([1]);
    const ev = await got;
    expect(ev.poll.options[1].votes).toBe(1);
    expect(ev.poll.options[1].voters).toEqual([b.id]);
    expect(ev.poll.myVotes).toEqual([]); // عرض المستلم a: لم يصوّت

    expect((await api("POST", `/messages/${mid}/vote`, { token: c.token, body: { options: [0, 1] } })).status).toBe(400); // اختيار واحد فقط
    expect((await api("POST", `/messages/${mid}/vote`, { token: c.token, body: { options: [5] } })).status).toBe(400);
    await api("POST", `/messages/${mid}/vote`, { token: c.token, body: { options: [1] } });
    await api("POST", `/messages/${mid}/vote`, { token: b.token, body: { options: [2] } }); // تغيير
    let list = await api("GET", `/conversations/${cid}/messages`, { token: a.token });
    let p = list.body.items.find((m: { id: string }) => m.id === mid).poll;
    expect(p.options.map((o: { votes: number }) => o.votes)).toEqual([0, 1, 1]);
    expect(p.totalVoters).toBe(2);
    await api("POST", `/messages/${mid}/vote`, { token: b.token, body: { options: [] } }); // سحب
    list = await api("GET", `/conversations/${cid}/messages`, { token: b.token });
    p = list.body.items.find((m: { id: string }) => m.id === mid).poll;
    expect(p.totalVoters).toBe(1);
    expect(p.myVotes).toEqual([]);

    // المعاينة في القائمة والنوع، ولا إعادة توجيه للاستطلاع
    const inbox = await api("GET", "/conversations", { token: b.token });
    expect(inbox.body.items.find((x: { id: string }) => x.id === cid).lastMessage.kind).toBe("poll");
    const other = await dm(a, b);
    expect((await api("POST", `/messages/${mid}/forward`, { token: a.token, body: { conversationIds: [other] } })).status).toBe(400);
  });

  it("متعدد الخيارات، مجهول الهوية، والإغلاق (يدوياً من صاحبه فقط وبانتهاء المدة)", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const r = await api("POST", `/conversations/${cid}/poll`, { token: a.token, body: { question: "q", options: ["x", "y", "z"], multiple: true, anonymous: true, durationMin: 60 } });
    const mid = r.body.message.id as string;
    const v = await api("POST", `/messages/${mid}/vote`, { token: b.token, body: { options: [0, 2] } });
    expect(v.body.poll.myVotes).toEqual([0, 2]);
    expect(v.body.poll.options[0].voters).toBeUndefined(); // مجهول: لا أسماء
    expect((await api("POST", `/messages/${mid}/poll/close`, { token: b.token })).status).toBe(403);
    const cl = await api("POST", `/messages/${mid}/poll/close`, { token: a.token });
    expect(cl.body.poll.closed).toBe(true);
    expect((await api("POST", `/messages/${mid}/vote`, { token: b.token, body: { options: [1] } })).body.error?.code ?? "poll_closed").toBe("poll_closed");
    expect((await api("POST", `/messages/${mid}/vote`, { token: b.token, body: { options: [1] } })).status).toBe(400);

    const r2 = await api("POST", `/conversations/${cid}/poll`, { token: a.token, body: { question: "q2", options: ["x", "y"], durationMin: 5 } });
    await db.update(schema.chatPolls).set({ closesAt: sql`now() - interval '1 second'` }).where(eq(schema.chatPolls.messageId, r2.body.message.id));
    expect((await api("POST", `/messages/${r2.body.message.id}/vote`, { token: b.token, body: { options: [0] } })).status).toBe(400);
  });

  it("تحقق المدخلات: خيارات مكررة أو أقل من اثنين، وغير الأعضاء", async () => {
    const a = await makeUser(), b = await makeUser(), x = await makeUser();
    const cid = await dm(a, b);
    expect((await api("POST", `/conversations/${cid}/poll`, { token: a.token, body: { question: "q", options: ["نعم", "نعم "] } })).status).toBe(400);
    expect((await api("POST", `/conversations/${cid}/poll`, { token: a.token, body: { question: "q", options: ["one"] } })).status).toBe(400);
    expect((await api("POST", `/conversations/${cid}/poll`, { token: x.token, body: { question: "q", options: ["a", "b"] } })).status).toBeGreaterThanOrEqual(403);
    const r = await api("POST", `/conversations/${cid}/poll`, { token: a.token, body: { question: "q", options: ["a", "b"] } });
    expect((await api("POST", `/messages/${r.body.message.id}/vote`, { token: x.token, body: { options: [0] } })).status).toBe(403);
    // الحذف للجميع يخفي الاستطلاع
    await api("DELETE", `/messages/${r.body.message.id}?for=everyone`, { token: a.token });
    const list = await api("GET", `/conversations/${cid}/messages`, { token: b.token });
    expect(list.body.items.find((m: { id: string }) => m.id === r.body.message.id).poll).toBeNull();
    expect((await api("POST", `/messages/${r.body.message.id}/vote`, { token: b.token, body: { options: [0] } })).status).toBe(404);
  });
});

describe("الرسائل المجدولة", () => {
  it("جدولة، رؤيتها لصاحبها فقط، تعديل، إلغاء، والإرسال في وقتها عبر المهام", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    expect((await api("POST", `/conversations/${cid}/scheduled`, { token: a.token, body: { body: "مبكر", sendAt: new Date(Date.now() + 5000).toISOString() } })).status).toBe(400);
    expect((await api("POST", `/conversations/${cid}/scheduled`, { token: a.token, body: { body: "بعيد", sendAt: new Date(Date.now() + 400 * 86400_000).toISOString() } })).status).toBe(400);
    const s1 = await api("POST", `/conversations/${cid}/scheduled`, { token: a.token, body: { body: "صباح الخير", sendAt: inMin(10) } });
    expect(s1.status).toBe(200);
    expect(s1.body.item.status).toBe("pending");
    const s2 = await api("POST", `/conversations/${cid}/scheduled`, { token: a.token, body: { body: "ستُلغى", sendAt: inMin(20) } });
    expect((await api("GET", `/conversations/${cid}/scheduled`, { token: a.token })).body.items).toHaveLength(2);
    expect((await api("GET", `/conversations/${cid}/scheduled`, { token: b.token })).body.items).toHaveLength(0); // لا يرى مجدولات غيره
    // لا تظهر في المحادثة قبل وقتها
    expect((await api("GET", `/conversations/${cid}/messages`, { token: b.token })).body.items.some((m: { body: string }) => m.body === "صباح الخير")).toBe(false);
    // تعديل وإلغاء: صاحبها فقط
    expect((await api("PATCH", `/scheduled/${s1.body.item.id}`, { token: b.token, body: { body: "x" } })).status).toBe(404);
    expect((await api("PATCH", `/scheduled/${s1.body.item.id}`, { token: a.token, body: { body: "صباح النور" } })).body.item.body).toBe("صباح النور");
    expect((await api("DELETE", `/scheduled/${s2.body.item.id}`, { token: b.token })).status).toBe(404);
    expect((await api("DELETE", `/scheduled/${s2.body.item.id}`, { token: a.token })).status).toBe(200);

    // حان الوقت: المهمة ترسلها مرة واحدة فقط
    await db.update(schema.scheduledMessages).set({ sendAt: sql`now() - interval '1 second'` }).where(eq(schema.scheduledMessages.conversationId, cid));
    const sb = await connect(b);
    const got = waitFor<any>(sb, "message:new", (m) => m.conversationId === cid && m.body === "صباح النور");
    await runJobsOnce(undefined, { force: true });
    await got;
    await runJobsOnce(undefined, { force: true });
    const msgs = (await api("GET", `/conversations/${cid}/messages`, { token: b.token })).body.items;
    expect(msgs.filter((m: { body: string }) => m.body === "صباح النور")).toHaveLength(1);
    expect(msgs.some((m: { body: string }) => m.body === "ستُلغى")).toBe(false);
    const [row] = await db.select().from(schema.scheduledMessages).where(eq(schema.scheduledMessages.id, s1.body.item.id));
    expect(row.status).toBe("sent");
    expect(row.sentMessageId).toBeTruthy();
    expect((await api("GET", `/conversations/${cid}/scheduled`, { token: a.token })).body.items).toHaveLength(0);
  });

  it("تفشل بوضوح إن حُظر المرسل قبل وقتها، ويمكن الإرسال الآن", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const s = await api("POST", `/conversations/${cid}/scheduled`, { token: a.token, body: { body: "لن تصل", sendAt: inMin(5) } });
    await api("POST", `/users/${a.id}/block`, { token: b.token });
    const now = await api("POST", `/scheduled/${s.body.item.id}/send`, { token: a.token });
    expect(now.body.item.status).toBe("failed");
    expect(now.body.item.error).toBe("blocked");
    expect((await api("GET", `/conversations/${cid}/messages`, { token: a.token })).body.items.some((m: { body: string }) => m.body === "لن تصل")).toBe(false);
    // الفاشلة تبقى ظاهرة لصاحبها ليعدّلها أو يلغيها
    expect((await api("GET", `/conversations/${cid}/scheduled`, { token: a.token })).body.items[0].status).toBe("failed");
    await api("DELETE", `/users/${a.id}/block`, { token: b.token });
    const ok = await api("POST", `/scheduled/${s.body.item.id}/send`, { token: a.token });
    expect(ok.body.item.status).toBe("sent");
  });

  it("غير العضو لا يستطيع الجدولة", async () => {
    const a = await makeUser(), b = await makeUser(), x = await makeUser();
    const cid = await dm(a, b);
    expect((await api("POST", `/conversations/${cid}/scheduled`, { token: x.token, body: { body: "hi", sendAt: inMin(5) } })).status).toBe(403);
  });
});

describe("الكتابة والحالة والخصوصية", () => {
  it("إخفاء «يكتب الآن» يمنع بث المؤشر", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const sa = await connect(a), sb = await connect(b);
    let got = waitFor<any>(sb, "typing", (p) => p.conversationId === cid);
    sa.emit("typing", { conversationId: cid, typing: true });
    expect((await got).userId).toBe(a.id);
    expect((await api("PATCH", "/me/settings", { token: a.token, body: { showTyping: false } })).body.settings.showTyping).toBe(false);
    const quiet = never(sb, "typing");
    sa.emit("typing", { conversationId: cid, typing: true });
    expect(await quiet).toBe(true);
    // b لم يغيّر إعداده: مؤشره يصل
    got = waitFor<any>(sa, "typing", (p) => p.conversationId === cid);
    sb.emit("typing", { conversationId: cid, typing: true });
    expect((await got).userId).toBe(b.id);
  });

  it("حالة مشغول/عدم الإزعاج بنص ومدة، تظهر للطرف الآخر وتنتهي تلقائياً، وعدم الإزعاج يوقف إشعار الهاتف فقط", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const s = await api("PATCH", "/me/settings", { token: a.token, body: { presenceStatus: "dnd", presenceText: "في اجتماع", presenceMinutes: 60 } });
    expect(s.body.settings).toMatchObject({ presenceStatus: "dnd", presenceText: "في اجتماع" });
    expect(new Date(s.body.settings.presenceUntil).getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
    const conv = await api("GET", `/conversations/${cid}`, { token: b.token });
    expect(conv.body.conversation.members.find((m: { id: string }) => m.id === a.id).status).toEqual({ mode: "dnd", text: "في اجتماع" });
    expect((await dndUsers([a.id, b.id])).has(a.id)).toBe(true);
    // الرسالة تصل، والإشعار (المخزن) لا يُنشأ للمستلم في وضع عدم الإزعاج
    const before = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, a.id));
    await api("POST", `/conversations/${cid}/messages`, { token: b.token, body: { body: "مرحبا" } });
    const after = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, a.id));
    expect(after.filter((n) => n.type === "message").length).toBe(before.filter((n) => n.type === "message").length);
    expect((await api("GET", `/conversations/${cid}/messages`, { token: a.token })).body.items[0].body).toBe("مرحبا");
    // انتهاء المدة: تعود الحالة تلقائياً
    await db.update(schema.userSettings).set({ presenceUntil: sql`now() - interval '1 second'` }).where(eq(schema.userSettings.userId, a.id));
    expect((await dndUsers([a.id])).has(a.id)).toBe(false);
    const conv2 = await api("GET", `/conversations/${cid}`, { token: b.token });
    expect(conv2.body.conversation.members.find((m: { id: string }) => m.id === a.id).status).toBeUndefined();
    // العودة إلى التلقائي تمسح المدة
    const back = await api("PATCH", "/me/settings", { token: a.token, body: { presenceStatus: "auto", presenceText: null } });
    expect(back.body.settings).toMatchObject({ presenceStatus: "auto", presenceText: null, presenceUntil: null });
    expect((await api("PATCH", "/me/settings", { token: a.token, body: { presenceStatus: "away" } })).status).toBe(400);
  });
});
