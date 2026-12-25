import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { io as ioc, type Socket } from "socket.io-client";
import { api, getApp, makeUser } from "./helpers.js";
import { initRealtime } from "../src/lib/realtime.js";

type U = Awaited<ReturnType<typeof makeUser>>;
type St = { userId: string; online: boolean | null; story: { total: number; unseen: number } | null; live: { kind: string; id: string; role: string } | null };
let base = "";
const sockets: Socket[] = [];
beforeAll(async () => {
  const a = await getApp();
  initRealtime(a.server);
  await a.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(a.server.address() as { port: number }).port}`;
});
afterAll(() => { for (const s of sockets) s.close(); });
async function connect(u: U, active = true) {
  const s = ioc(base, { path: "/realtime", auth: { token: u.token, active }, transports: ["websocket"], forceNew: true });
  sockets.push(s);
  await new Promise<void>((res, rej) => { s.once("connect", () => res()); s.once("connect_error", rej); });
  return s;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const watch = (s: Socket, ids: string[]) => new Promise<St[]>((res) => s.emit("avatars:watch", { ids }, (r: { items: St[] }) => res(r.items)));
/** ينتظر تحديثاً لمستخدم يحقق الشرط */
function nextUpdate(s: Socket, uid: string, pred: (x: St) => boolean, ms = 4000) {
  return new Promise<St>((res, rej) => {
    const t = setTimeout(() => { s.off("avatars:update", h); rej(new Error("timeout avatars:update")); }, ms);
    const h = (p: { items: St[] }) => { const x = p.items.find((i) => i.userId === uid); if (x && pred(x)) { clearTimeout(t); s.off("avatars:update", h); res(x); } };
    s.on("avatars:update", h);
  });
}
const status = async (viewer: U, id: string) => (await api("POST", "/avatars/status", { token: viewer.token, body: { ids: [id] } })).body.items[0] as St;
async function friends(a: U, b: U) {
  await api("POST", `/users/${b.id}/follow`, { token: a.token });
  await api("POST", `/users/${a.id}/follow`, { token: b.token });
}
const story = (u: U, body: Record<string, unknown> = {}) => api("POST", "/stories", { token: u.token, body: { type: "text", text: `قصة ${Math.random()}`, background: "#123456", audience: "followers", ...body } });

describe("global avatar status", () => {
  it("online dot: foreground only, grace before offline, live updates through one shared subscription", async () => {
    const a = await makeUser(), b = await makeUser();
    await friends(a, b);
    const sb = await connect(b);
    const first = await watch(sb, [a.id]);
    expect(first).toEqual([{ userId: a.id, online: false, story: null, live: null }]);

    const goOnline = nextUpdate(sb, a.id, (x) => x.online === true);
    const sa = await connect(a);
    expect((await goOnline).online).toBe(true);
    expect((await status(b, a.id)).online).toBe(true);

    // الخلفية: لا يُعلن «غير متصل» إلا بعد المهلة، والعودة خلالها لا تُعلن شيئاً
    sa.emit("app:state", { active: false });
    await sleep(40);
    expect((await status(b, a.id)).online).toBe(true);
    const goOffline = nextUpdate(sb, a.id, (x) => x.online === false);
    expect((await goOffline).online).toBe(false);
    const back = nextUpdate(sb, a.id, (x) => x.online === true);
    sa.emit("app:state", { active: true });
    await back;

    // اتصال في الخلفية من البداية لا يجعله متصلاً
    sa.close();
    await nextUpdate(sb, a.id, (x) => x.online === false);
    await connect(a, false);
    await sleep(400);
    expect((await status(b, a.id)).online).toBe(false);
  });

  it("privacy: hidden online status and blocking hide everything, and update live", async () => {
    const a = await makeUser(), b = await makeUser();
    await friends(a, b);
    await connect(a);
    await story(a);
    const sb = await connect(b);
    expect((await watch(sb, [a.id]))[0]).toMatchObject({ online: true, story: { total: 1, unseen: 1 } });

    const hidden = nextUpdate(sb, a.id, (x) => x.online === null);
    await api("PATCH", "/me/settings", { token: a.token, body: { showOnline: false } });
    expect((await hidden).story).toEqual({ total: 1, unseen: 1 });
    await api("PATCH", "/me/settings", { token: a.token, body: { showOnline: true } });
    await nextUpdate(sb, a.id, (x) => x.online === true);

    const blocked = nextUpdate(sb, a.id, (x) => x.online === null && x.story === null);
    await api("POST", `/users/${b.id}/block`, { token: a.token });
    expect(await blocked).toEqual({ userId: a.id, online: null, story: null, live: null });
    expect(await status(b, a.id)).toEqual({ userId: a.id, online: null, story: null, live: null });
    // الملف الشخصي وقائمة الأصدقاء لا تكشف الحالة أيضاً
    expect((await api("GET", `/users/${a.username}`, { token: b.token })).body.user?.online ?? null).toBeNull();
  });

  it("story ring: new story updates immediately, viewing turns it grey for that viewer only, audience is respected", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser(), stranger = await makeUser();
    await friends(a, b); await friends(a, c);
    const sb = await connect(b), sc = await connect(c);
    await watch(sb, [a.id]); await watch(sc, [a.id]);

    const newB = nextUpdate(sb, a.id, (x) => x.story?.unseen === 1);
    const s1 = (await story(a)).body.story;
    expect((await newB).story).toEqual({ total: 1, unseen: 1 });
    const two = nextUpdate(sb, a.id, (x) => x.story?.total === 2);
    await story(a);
    expect((await two).story).toEqual({ total: 2, unseen: 2 });

    let cGot = false;
    const onC = (p: { items: St[] }) => { if (p.items.some((i) => i.userId === a.id && i.story?.unseen === 1)) cGot = true; };
    sc.on("avatars:update", onC);
    const seenOne = nextUpdate(sb, a.id, (x) => x.story?.unseen === 1);
    await api("POST", `/stories/${s1.id}/view`, { token: b.token });
    expect((await seenOne).story).toEqual({ total: 2, unseen: 1 });
    await sleep(500);
    sc.off("avatars:update", onC);
    expect(cGot).toBe(false);
    expect((await status(c, a.id)).story).toEqual({ total: 2, unseen: 2 });

    // جمهور المتابعين: الغريب لا يرى الحلقة ولا القصص
    expect((await status(stranger, a.id)).story).toBeNull();
    expect((await api("GET", `/users/${a.id}/stories`, { token: stranger.token })).body.group).toBeNull();
    const g = (await api("GET", `/users/${a.id}/stories`, { token: b.token })).body.group;
    expect(g.stories).toHaveLength(2);
    expect(g.hasUnseen).toBe(true);

    // حذف القصص يزيل الحلقة
    const gone = nextUpdate(sb, a.id, (x) => x.story === null);
    for (const st of g.stories) await api("DELETE", `/stories/${st.id}`, { token: a.token });
    await gone;
  });

  it("live ring: appears when broadcasting starts and disappears when it ends; private lives stay hidden", async () => {
    const host = await makeUser(), fan = await makeUser();
    await friends(host, fan);
    const sf = await connect(fan);
    await watch(sf, [host.id]);
    const id = (await api("POST", "/live", { token: host.token, body: { title: "بث" } })).body.live.id;
    const on = nextUpdate(sf, host.id, (x) => x.live !== null);
    expect((await api("POST", `/live/${id}/start`, { token: host.token })).status).toBe(200);
    expect((await on).live).toEqual({ kind: "video", id, role: "host" });
    const off = nextUpdate(sf, host.id, (x) => x.live === null);
    await api("POST", `/live/${id}/end`, { token: host.token });
    await off;

    const pid = (await api("POST", "/live", { token: host.token, body: { title: "خاص", isPrivate: true } })).body.live.id;
    await api("POST", `/live/${pid}/start`, { token: host.token });
    expect((await status(fan, host.id)).live).toBeNull();
    expect((await status(host, host.id)).live).toMatchObject({ id: pid });
    await api("POST", `/live/${pid}/end`, { token: host.token });
  });

  it("audio rooms: host and speakers on stage get the live ring, which clears when the room closes", async () => {
    const host = await makeUser(), viewer = await makeUser();
    await friends(host, viewer);
    const sv = await connect(viewer);
    await watch(sv, [host.id]);
    const rid = (await api("POST", "/rooms", { token: host.token, body: { title: "غرفة" } })).body.room.id;
    const on = nextUpdate(sv, host.id, (x) => x.live?.kind === "audio");
    await api("POST", `/rooms/${rid}/join`, { token: host.token });
    expect((await on).live).toEqual({ kind: "audio", id: rid, role: "host" });
    const off = nextUpdate(sv, host.id, (x) => x.live === null);
    await api("POST", `/rooms/${rid}/leave`, { token: host.token });
    await off;
  });

  it("watch list is bounded and ignores invalid ids", async () => {
    const a = await makeUser();
    const s = await connect(a);
    const ids = Array.from({ length: 600 }, () => crypto.randomUUID());
    expect(await watch(s, [...ids, "not-a-uuid"])).toHaveLength(500);
    expect((await api("POST", "/avatars/status", { token: a.token, body: { ids: ["x"] } })).status).toBe(400);
    expect((await api("POST", "/avatars/status", { body: { ids: [] } })).status).toBe(401);
  });
});
