import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { io as ioc, type Socket } from "socket.io-client";
import { eq, sql } from "drizzle-orm";
import { api, getApp, makeUser } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { initRealtime } from "../src/lib/realtime.js";
import { runJobsOnce } from "../src/jobs.js";
import { distanceM } from "../src/modules/locations.js";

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
async function dm(a: U, b: U) {
  await api("POST", `/users/${b.id}/follow`, { token: a.token });
  await api("POST", `/users/${a.id}/follow`, { token: b.token });
  return (await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } })).body.conversation.id as string;
}
const loc = (u: U, cid: string, body: Record<string, unknown>) => api("POST", `/conversations/${cid}/location`, { token: u.token, body });
const upd = (u: U, id: string, body: Record<string, unknown>) => api("POST", `/locations/${id}/update`, { token: u.token, body });
/** تجاوز حد التحديث الأدنى دون انتظار فعلي */
const age = (id: string) => db.update(schema.liveLocations).set({ updatedAt: sql`now() - interval '5 seconds'` }).where(eq(schema.liveLocations.messageId, id));

describe("مشاركة الموقع", () => {
  it("المسافة (هافرساين) صحيحة تقريباً", () => {
    expect(Math.round(distanceM(36.75, 3.06, 36.76, 3.06))).toBeGreaterThan(1100);
    expect(Math.round(distanceM(36.75, 3.06, 36.76, 3.06))).toBeLessThan(1120);
  });

  it("موقع ثابت: يُحفظ ويظهر للطرفين، ويُعاد توجيهه بإحداثياته، ومعاينة القائمة دون إحداثيات", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const r = await loc(a, cid, { lat: 36.7538, lng: 3.0588, accuracy: 12, label: "ساحة البريد" });
    expect(r.status).toBe(200);
    expect(r.body.message.kind).toBe("location");
    expect(r.body.message.location).toMatchObject({ live: false, lat: 36.7538, lng: 3.0588, accuracy: 12, label: "ساحة البريد" });
    const list = await api("GET", `/conversations/${cid}/messages`, { token: b.token });
    expect(list.body.items[0].location.lat).toBe(36.7538);
    const inbox = await api("GET", "/conversations", { token: b.token });
    const row = inbox.body.items.find((c: { id: string }) => c.id === cid);
    expect(row.lastMessage.kind).toBe("location");
    expect(JSON.stringify(row.lastMessage)).not.toContain("36.7538");
    const c2 = await dm(a, await makeUser());
    const f = await api("POST", `/messages/${r.body.message.id}/forward`, { token: a.token, body: { conversationIds: [c2] } });
    expect(f.status).toBe(200);
    expect(f.body.messages[0].location).toMatchObject({ lat: 36.7538, lng: 3.0588 });
    // قيم غير صالحة
    expect((await loc(a, cid, { lat: 91, lng: 0 })).status).toBe(400);
    expect((await loc(a, cid, { lat: 0, lng: 0, live: { durationSec: 10 } })).status).toBe(400);
    expect((await loc(a, cid, { lat: 0, lng: 0, live: { durationSec: 3 * 86400 } })).status).toBe(400);
    // غير العضو
    expect((await loc(await makeUser(), cid, { lat: 1, lng: 1 })).status).toBe(404);
  });

  it("موقع مباشر: تحديثات لحظية للأعضاء، حد أدنى للفاصل، وصاحبها فقط يحدّث ويوقف، والإيقاف يمسح الإحداثيات", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const sb = await connect(b);
    const r = await loc(a, cid, { lat: 36.7, lng: 3.0, accuracy: 20, live: { durationSec: 900 } });
    expect(r.status).toBe(200);
    const id = r.body.message.id as string;
    expect(r.body.message.location).toMatchObject({ live: true, active: true, lat: 36.7, durationSec: 900 });
    expect(new Date(r.body.message.location.expiresAt).getTime() - Date.now()).toBeGreaterThan(890_000);
    // لا يُعاد توجيه الموقع المباشر
    expect((await api("POST", `/messages/${id}/forward`, { token: a.token, body: { conversationIds: [cid] } })).status).toBe(400);
    // تحديث أسرع من الحد الأدنى يُتجاهل
    const t = await upd(a, id, { lat: 36.71, lng: 3.01 });
    expect(t.body.throttled).toBe(true);
    await age(id);
    const ev = waitFor(sb, "location:update", (x: { messageId: string }) => x.messageId === id);
    expect((await upd(a, id, { lat: 36.71, lng: 3.01, accuracy: 8, heading: 90 })).status).toBe(200);
    expect(await ev).toMatchObject({ lat: 36.71, lng: 3.01, accuracy: 8, heading: 90, userId: a.id });
    // غير صاحبها
    expect((await upd(b, id, { lat: 1, lng: 1 })).status).toBe(403);
    expect((await api("POST", `/locations/${id}/stop`, { token: b.token })).status).toBe(403);
    // خريطة المحادثة
    const map = await api("GET", `/conversations/${cid}/locations`, { token: b.token });
    expect(map.body.items).toHaveLength(1);
    expect(map.body.items[0]).toMatchObject({ messageId: id, lat: 36.71, mine: false });
    expect((await api("GET", `/conversations/${cid}/locations`, { token: (await makeUser()).token })).status).toBe(404);
    // الإيقاف
    const st = waitFor(sb, "location:stopped", (x: { messageId: string }) => x.messageId === id);
    expect((await api("POST", `/locations/${id}/stop`, { token: a.token })).status).toBe(200);
    expect(await st).toMatchObject({ reason: "stopped" });
    const [row] = await db.select().from(schema.liveLocations).where(eq(schema.liveLocations.messageId, id));
    expect(row.lat).toBeNull();
    expect(row.lng).toBeNull();
    expect(row.stoppedAt).not.toBeNull();
    await age(id);
    expect((await upd(a, id, { lat: 1, lng: 1 })).status).toBe(410);
    const list = await api("GET", `/conversations/${cid}/messages`, { token: b.token });
    expect(list.body.items.find((m: { id: string }) => m.id === id).location).toMatchObject({ live: true, active: false, lat: null, lng: null });
    expect((await api("GET", `/conversations/${cid}/locations`, { token: b.token })).body.items).toHaveLength(0);
  });

  it("مشاركة جديدة توقف السابقة، والانتهاء الزمني يمسح الإحداثيات عبر المهمة الدورية", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const r1 = await loc(a, cid, { lat: 10, lng: 10, live: { durationSec: 3600 } });
    const r2 = await loc(a, cid, { lat: 11, lng: 11, live: { durationSec: 3600 } });
    const [x1] = await db.select().from(schema.liveLocations).where(eq(schema.liveLocations.messageId, r1.body.message.id));
    expect(x1.stoppedAt).not.toBeNull();
    expect(x1.lat).toBeNull();
    await db.update(schema.liveLocations).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(schema.liveLocations.messageId, r2.body.message.id));
    // قبل المهمة: لا تظهر الإحداثيات المنتهية في الردود
    const before = await api("GET", `/conversations/${cid}/messages`, { token: b.token });
    expect(before.body.items.find((m: { id: string }) => m.id === r2.body.message.id).location.lat).toBeNull();
    await runJobsOnce(undefined, { force: true });
    const [x2] = await db.select().from(schema.liveLocations).where(eq(schema.liveLocations.messageId, r2.body.message.id));
    expect(x2.stoppedAt).not.toBeNull();
    expect(x2.lat).toBeNull();
    // موقع ثابت في رسالة منتهية المدة: تُمسح إحداثياته مع المحتوى
    const st = await api("POST", `/conversations/${cid}/location`, { token: a.token, body: { lat: 8.25, lng: 8.25 } });
    await db.update(schema.messages).set({ expiresAt: sql`now() - interval '1 second'` }).where(eq(schema.messages.id, st.body.message.id));
    await runJobsOnce(undefined, { force: true });
    const [sm] = await db.select().from(schema.messages).where(eq(schema.messages.id, st.body.message.id));
    expect(JSON.stringify(sm.meta)).not.toContain("8.25");
  });

  it("حذف الرسالة أو الحظر يوقف المشاركة", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const r = await loc(a, cid, { lat: 5, lng: 5, live: { durationSec: 3600 } });
    const id = r.body.message.id;
    expect((await api("DELETE", `/messages/${id}?for=everyone`, { token: a.token })).status).toBe(200);
    const [d] = await db.select().from(schema.liveLocations).where(eq(schema.liveLocations.messageId, id));
    expect(d.lat).toBeNull();
    // الموقع الثابت المحذوف: لا تبقى إحداثياته
    const st = await loc(a, cid, { lat: 7.5, lng: 7.5 });
    await api("DELETE", `/messages/${st.body.message.id}?for=everyone`, { token: a.token });
    const [sm] = await db.select().from(schema.messages).where(eq(schema.messages.id, st.body.message.id));
    expect(JSON.stringify(sm.meta)).not.toContain("7.5");
    await age(id);
    expect((await upd(a, id, { lat: 5.1, lng: 5.1 })).status).toBe(410);
    const r2 = await loc(a, cid, { lat: 5, lng: 5, live: { durationSec: 3600 } });
    await api("POST", `/users/${a.id}/block`, { token: b.token });
    await age(r2.body.message.id);
    expect((await upd(a, r2.body.message.id, { lat: 5.1, lng: 5.1 })).status).toBe(410);
    const [x] = await db.select().from(schema.liveLocations).where(eq(schema.liveLocations.messageId, r2.body.message.id));
    expect(x.lat).toBeNull();
  });

  it("تنبيهات الوصول والمغادرة تُحسب من التحديثات (مع هامش عند الحافة)", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const dest = { lat: 36.75, lng: 3.06, radius: 200, label: "البيت" };
    const r = await loc(a, cid, { lat: 36.70, lng: 3.06, live: { durationSec: 3600, dest } });
    const id = r.body.message.id;
    const notes = async () => (await api("GET", `/conversations/${cid}/messages`, { token: b.token })).body.items.filter((m: { kind: string; body: string }) => m.kind === "system" && m.body.startsWith("loc_")).map((m: { body: string }) => m.body);
    await age(id); await upd(a, id, { lat: 36.7505, lng: 3.06 }); // داخل النطاق
    expect(await notes()).toEqual(["loc_arrived"]);
    await age(id); await upd(a, id, { lat: 36.7519, lng: 3.06 }); // ~211م: داخل هامش 20%، لا مغادرة
    expect(await notes()).toEqual(["loc_arrived"]);
    await age(id); await upd(a, id, { lat: 36.76, lng: 3.06 }); // ~1.1كم: مغادرة
    const n = await notes();
    expect(n).toContain("loc_left");
    expect(n).toHaveLength(2);
    // البداية داخل الوجهة لا تُطلق تنبيه وصول
    const r2 = await loc(a, cid, { lat: 36.75, lng: 3.06, live: { durationSec: 3600, dest } });
    await age(r2.body.message.id); await upd(a, r2.body.message.id, { lat: 36.7501, lng: 3.06 });
    expect(await notes()).toHaveLength(2);
  });
});
