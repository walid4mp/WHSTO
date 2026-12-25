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
const send = (u: U, cid: string, body: Record<string, unknown>) => api("POST", `/conversations/${cid}/messages`, { token: u.token, body });
const emitAck = <T = any>(s: Socket, ev: string, p: unknown) => new Promise<T>((res) => s.emit(ev, p, (r: T) => res(r)));

describe("الملاحظات المشتركة", () => {
  it("إنشاء وتحرير وتحديث لحظي وسجل التعديلات والتعارض", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const sb = await connect(b);
    const live = waitFor<any>(sb, "note:update", (n) => n.title === "قائمة السفر");
    const c = await api("POST", `/conversations/${cid}/notes`, { token: a.token, body: { title: "قائمة السفر", body: "جواز" } });
    expect(c.status).toBe(200);
    const note = c.body.note;
    expect(note.version).toBe(1);
    expect((await live).canEdit).toBe(true);
    // تحديث لحظي لتعديل الطرف الآخر
    const live2 = waitFor<any>(sb, "note:update", (n) => n.version === 2);
    const e1 = await api("PATCH", `/notes/${note.id}`, { token: b.token, body: { body: "جواز\nتذاكر", baseVersion: 1 } });
    expect(e1.status).toBe(200);
    expect((await live2).body).toBe("جواز\nتذاكر");
    // تعديل مبني على نسخة قديمة يُرفض ويعيد النسخة الحالية
    const stale = await api("PATCH", `/notes/${note.id}`, { token: a.token, body: { body: "ضياع", baseVersion: 1 } });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("note_conflict");
    expect(stale.body.error.details.note.version).toBe(2);
    const h = await api("GET", `/notes/${note.id}/history`, { token: a.token });
    expect(h.body.items.map((x: any) => x.version)).toEqual([2, 1]);
    expect(h.body.items[0].editor.id).toBe(b.id);
    expect(h.body.items[1].body).toBe("جواز");
    expect((await api("GET", `/conversations/${cid}/notes`, { token: b.token })).body.items).toHaveLength(1);
  });

  it("الصلاحيات: المنشئ وحده، المشرفون، غير الأعضاء، ومن غادر", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser(), x = await makeUser();
    const cid = await group(a, [b, c]);
    const n = (await api("POST", `/conversations/${cid}/notes`, { token: b.token, body: { title: "قواعد", body: "1", editPolicy: "creator" } })).body.note;
    // عضو آخر لا يعدّل ملاحظة «للمنشئ فقط»، ولا يغيّر صلاحياتها
    expect((await api("PATCH", `/notes/${n.id}`, { token: c.token, body: { body: "2", baseVersion: 1 } })).status).toBe(403);
    expect((await api("PATCH", `/notes/${n.id}`, { token: c.token, body: { editPolicy: "all", baseVersion: 1 } })).status).toBe(403);
    expect((await api("DELETE", `/notes/${n.id}`, { token: c.token })).status).toBe(403);
    expect((await api("GET", `/notes/${n.id}`, { token: c.token })).body.note.canEdit).toBe(false);
    // المالك (مشرف) يدير الصلاحيات؛ «المشرفون» يسمح للمالك ويمنع العضو
    const p = await api("PATCH", `/notes/${n.id}`, { token: a.token, body: { editPolicy: "admins", baseVersion: 1 } });
    expect(p.status).toBe(200);
    expect((await api("PATCH", `/notes/${n.id}`, { token: a.token, body: { body: "من المالك", baseVersion: 2 } })).status).toBe(200);
    expect((await api("PATCH", `/notes/${n.id}`, { token: c.token, body: { body: "x", baseVersion: 3 } })).status).toBe(403);
    // غير العضو لا يرى شيئاً
    expect((await api("GET", `/notes/${n.id}`, { token: x.token })).status).toBe(404);
    expect((await api("GET", `/conversations/${cid}/notes`, { token: x.token })).status).toBe(404);
    expect((await api("GET", `/notes/${n.id}/history`, { token: x.token })).status).toBe(404);
    // من غادر المجموعة يفقد الوصول
    await api("DELETE", `/conversations/${cid}/members/${c.id}`, { token: c.token });
    expect((await api("GET", `/notes/${n.id}`, { token: c.token })).status).toBe(404);
    // المنشئ يحذف
    expect((await api("DELETE", `/notes/${n.id}`, { token: b.token })).status).toBe(200);
    expect((await api("GET", `/notes/${n.id}`, { token: a.token })).status).toBe(404);
  });
});

describe("المسودة المشتركة الحية", () => {
  it("لا مشاركة دون تفعيل صريح، النص لمن انضم فقط، المزامنة، والإيقاف الفوري", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser(), x = await makeUser();
    const cid = await group(a, [b, c]);
    const [sa, sb, sc, sx] = await Promise.all([connect(a), connect(b), connect(c), connect(x)]);
    // الكتابة في الصندوق الخاص لا تنشئ مسودة ولا ترسل نصاً
    sa.emit("typing", { conversationId: cid, typing: true });
    expect((await api("GET", `/conversations/${cid}/draft`, { token: b.token })).body.draft.active).toBe(false);
    // غير العضو لا يبدأ ولا ينضم
    expect((await emitAck(sx, "draft:start", { conversationId: cid })).error).toBe("forbidden");
    const statusB = waitFor<any>(sb, "draft:status", (p) => p.active);
    const st = await emitAck(sa, "draft:start", { conversationId: cid });
    expect(st.version).toBe(0);
    expect((await statusB).startedBy).toBe(a.id);
    // لم ينضم بعد: يعرف أنها نشطة لكن لا يرى نصها
    const noText = never(sb, "draft:state", 900);
    const e1 = await emitAck(sa, "draft:edit", { conversationId: cid, text: "مرحباً", baseVersion: 0, cursor: 6 });
    expect(e1.version).toBe(1);
    expect(await noText).toBe(true);
    const peek = (await api("GET", `/conversations/${cid}/draft`, { token: b.token })).body.draft;
    expect(peek.active).toBe(true);
    expect(peek.text).toBeUndefined();
    // من لم ينضم لا يكتب
    expect((await emitAck(sb, "draft:edit", { conversationId: cid, text: "x", baseVersion: 1 })).error).toBe("not_joined");
    // الانضمام: يرى النص والكاتب والمؤشر، ثم مزامنة تعديلاته عند الآخر
    const j = await emitAck(sb, "draft:join", { conversationId: cid });
    expect(j.text).toBe("مرحباً");
    expect(j.writer).toBe(a.id);
    expect(j.cursors[a.id]).toBe(6);
    const toA = waitFor<any>(sa, "draft:state", (s) => s.version === 2);
    expect((await emitAck(sb, "draft:edit", { conversationId: cid, text: "مرحباً جميعاً", baseVersion: 1, cursor: 13 })).version).toBe(2);
    const s2 = await toA;
    expect(s2.text).toBe("مرحباً جميعاً");
    expect(s2.writer).toBe(b.id);
    // تعديل على نسخة قديمة: يُرفض ويُعاد النص الحالي
    const stale = await emitAck(sa, "draft:edit", { conversationId: cid, text: "قديم", baseVersion: 1 });
    expect(stale.error).toBe("stale");
    expect(stale.state.text).toBe("مرحباً جميعاً");
    // المؤشر يصل لمن انضم
    const cur = waitFor<any>(sb, "draft:cursor", (p) => p.userId === a.id);
    sa.emit("draft:cursor", { conversationId: cid, cursor: 3 });
    expect((await cur).cursor).toBe(3);
    // c لم ينضم: لا يتلقى النص أبداً
    const cNever = never(sc, "draft:state", 600);
    await emitAck(sa, "draft:edit", { conversationId: cid, text: "سري", baseVersion: 2 });
    expect(await cNever).toBe(true);
    // الإيقاف الفوري من أي مشارك يمسح النص للجميع
    const endA = waitFor<any>(sa, "draft:status", (p) => !p.active);
    const endC = waitFor<any>(sc, "draft:status", (p) => !p.active);
    expect((await emitAck(sb, "draft:end", { conversationId: cid })).ended).toBe(true);
    expect((await endA).endedBy).toBe(b.id);
    await endC;
    expect((await api("GET", `/conversations/${cid}/draft`, { token: a.token })).body.draft.active).toBe(false);
    expect((await emitAck(sa, "draft:edit", { conversationId: cid, text: "بعد الإيقاف", baseVersion: 3 })).error).toBe("not_joined");
  });

  it("خروج كل المشاركين أو انقطاعهم ينهي المسودة، ومن غادر المجموعة لا يكتب", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const cid = await group(a, [b, c]);
    const [sa, sb] = await Promise.all([connect(a), connect(b)]);
    await emitAck(sa, "draft:start", { conversationId: cid });
    await emitAck(sb, "draft:join", { conversationId: cid });
    // b يغادر المجموعة: لا يكتب بعدها
    await api("DELETE", `/conversations/${cid}/members/${b.id}`, { token: b.token });
    expect((await emitAck(sb, "draft:edit", { conversationId: cid, text: "x", baseVersion: 0 })).error).toBe("forbidden");
    // انقطاع آخر مشارك ينهي المسودة
    const sc = await connect(c);
    const ended = waitFor<any>(sc, "draft:status", (p) => !p.active, 6000);
    sa.close();
    await ended;
    expect((await api("GET", `/conversations/${cid}/draft`, { token: c.token })).body.draft.active).toBe(false);
  });
});

describe("قفل المحادثات", () => {
  it("تعيين الرمز، قفل محادثة، إخفاء المعاينة والإشعار والبحث، والفتح برمز قصير العمر", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    await send(b, cid, { body: "رسالة سرية جداً" });
    // لا قفل قبل تعيين رمز
    expect((await api("POST", `/conversations/${cid}/lock`, { token: a.token, body: { locked: true } })).body.error.code).toBe("chat_lock_not_set");
    expect((await api("PUT", "/me/chat-lock", { token: a.token, body: { pin: "12" } })).status).toBe(400);
    expect((await api("PUT", "/me/chat-lock", { token: a.token, body: { pin: "4826" } })).status).toBe(200);
    // التجزئة لا تُعاد في الإعدادات
    const st = (await api("GET", "/me/settings", { token: a.token })).body.settings;
    expect(st.chatLockEnabled).toBe(true);
    expect(st.chatLockHash).toBeUndefined();
    const [row] = await db.select({ h: schema.userSettings.chatLockHash }).from(schema.userSettings).where(eq(schema.userSettings.userId, a.id));
    expect(row.h).not.toContain("4826");
    expect(row.h!.startsWith("$argon2")).toBe(true);
    expect((await api("POST", `/conversations/${cid}/lock`, { token: a.token, body: { locked: true } })).body.locked).toBe(true);
    // القائمة بلا معاينة، والرسائل والبحث محجوبة دون رمز فتح
    const item = (await api("GET", "/conversations", { token: a.token })).body.items.find((x: any) => x.id === cid);
    expect(item.locked).toBe(true);
    expect(item.lastMessage.body).toBeNull();
    expect(item.lastMessage.locked).toBe(true);
    expect((await api("GET", `/conversations/${cid}/messages`, { token: a.token })).status).toBe(423);
    expect((await api("GET", "/messages/search", { token: a.token, query: { q: "سرية" } })).body.items).toHaveLength(0);
    // الطرف الآخر لا يتأثر
    expect((await api("GET", `/conversations/${cid}/messages`, { token: b.token })).status).toBe(200);
    // إشعار رسالة جديدة في محادثة مقفلة: بلا محتوى
    await send(b, cid, { body: "رسالة ثانية سرية" });
    const [n] = await db.select().from(schema.notifications).where(eq(schema.notifications.userId, a.id)).orderBy(sql`created_at desc`).limit(1);
    expect((n.data as any).preview).toBe("locked");
    // رمز خاطئ، ثم صحيح
    const bad = await api("POST", `/conversations/${cid}/unlock`, { token: a.token, body: { pin: "0000" } });
    expect(bad.body.error.code).toBe("wrong_pin");
    expect(bad.body.error.details.remaining).toBe(4);
    const ok = await api("POST", `/conversations/${cid}/unlock`, { token: a.token, body: { pin: "4826" } });
    expect(ok.body.token).toBeTruthy();
    const msgs = await api("GET", `/conversations/${cid}/messages`, { token: a.token, headers: { "x-chat-unlock": ok.body.token } });
    expect(msgs.status).toBe(200);
    expect(msgs.body.items.some((m: any) => m.body === "رسالة سرية جداً")).toBe(true);
    // رمز فتح لمحادثة أخرى أو لمستخدم آخر لا يصلح
    const other = await dm(a, await makeUser());
    expect((await api("GET", `/conversations/${cid}/messages`, { token: a.token, headers: { "x-chat-unlock": "bogus" } })).status).toBe(423);
    await api("POST", `/conversations/${other}/lock`, { token: a.token, body: { locked: true } });
    expect((await api("GET", `/conversations/${other}/messages`, { token: a.token, headers: { "x-chat-unlock": ok.body.token } })).status).toBe(423);
    // إلغاء قفل المحادثة يحتاج الرمز
    expect((await api("POST", `/conversations/${cid}/lock`, { token: a.token, body: { locked: false } })).body.error.code).toBe("pin_required");
    expect((await api("POST", `/conversations/${cid}/lock`, { token: a.token, body: { locked: false, pin: "4826" } })).body.locked).toBe(false);
    expect((await api("GET", `/conversations/${cid}/messages`, { token: a.token })).status).toBe(200);
  });

  it("خمس محاولات خاطئة تحظر مؤقتاً، وتغيير الرمز يحتاج الحالي، والإزالة بكلمة المرور تفتح كل شيء", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    await api("PUT", "/me/chat-lock", { token: a.token, body: { pin: "1357" } });
    await api("POST", `/conversations/${cid}/lock`, { token: a.token, body: { locked: true } });
    for (let i = 0; i < 4; i++) expect((await api("POST", `/conversations/${cid}/unlock`, { token: a.token, body: { pin: "9999" } })).body.error.code).toBe("wrong_pin");
    const fifth = await api("POST", `/conversations/${cid}/unlock`, { token: a.token, body: { pin: "9999" } });
    expect(fifth.status).toBe(429);
    expect(fifth.body.error.code).toBe("pin_locked_out");
    // حتى الرمز الصحيح مرفوض أثناء الحظر
    expect((await api("POST", `/conversations/${cid}/unlock`, { token: a.token, body: { pin: "1357" } })).status).toBe(429);
    expect((await api("GET", "/me/chat-lock", { token: a.token })).body.lockedOutUntil).toBeTruthy();
    // تغيير الرمز يحتاج الحالي
    expect((await api("PUT", "/me/chat-lock", { token: a.token, body: { pin: "2468" } })).body.error.code).toBe("current_pin_required");
    // الإزالة بكلمة مرور خاطئة ثم صحيحة: تُفتح كل المحادثات
    expect((await api("DELETE", "/me/chat-lock", { token: a.token, body: { password: "wrong-pass" } })).body.error.code).toBe("wrong_password");
    expect((await api("DELETE", "/me/chat-lock", { token: a.token, body: { password: "Passw0rd!x" } })).body.enabled).toBe(false);
    expect((await api("GET", "/conversations", { token: a.token })).body.items.find((x: any) => x.id === cid).locked).toBe(false);
    expect((await api("GET", `/conversations/${cid}/messages`, { token: a.token })).status).toBe(200);
  });
});

describe("الرسائل المؤقتة الافتراضية", () => {
  it("المؤقت الافتراضي يُطبق على المحادثات الجديدة التي يبدؤها المستخدم فقط", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const old = await dm(a, b);
    expect((await api("PATCH", "/me/settings", { token: a.token, body: { defaultDisappearingSeconds: 10 } })).status).toBe(400);
    const s = await api("PATCH", "/me/settings", { token: a.token, body: { defaultDisappearingSeconds: 86400 } });
    expect(s.body.settings.defaultDisappearingSeconds).toBe(86400);
    // محادثة قائمة لا تتغير
    expect((await api("GET", `/conversations/${old}`, { token: a.token })).body.conversation.disappearingSeconds).toBeNull();
    const fresh = await dm(a, c);
    expect((await api("GET", `/conversations/${fresh}`, { token: a.token })).body.conversation.disappearingSeconds).toBe(86400);
    const m = (await send(a, fresh, { body: "تختفي" })).body.message;
    expect(new Date(m.expiresAt).getTime() - Date.now()).toBeGreaterThan(86000_000);
    const g = await group(a, [b]);
    expect((await api("GET", `/conversations/${g}`, { token: a.token })).body.conversation.disappearingSeconds).toBe(86400);
    // محادثة يبدؤها الطرف الآخر تتبع إعداده هو
    const d = await makeUser();
    const byOther = await dm(d, a);
    expect((await api("GET", `/conversations/${byOther}`, { token: a.token })).body.conversation.disappearingSeconds).toBeNull();
    // الإيقاف
    expect((await api("PATCH", "/me/settings", { token: a.token, body: { defaultDisappearingSeconds: 0 } })).body.settings.defaultDisappearingSeconds).toBeNull();
  });
});
