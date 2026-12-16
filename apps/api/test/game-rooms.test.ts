/**
 * اختبارات نظام الألعاب الموحد (الغرف الدائمة، الطابور، المشاهدة، الدردشة، الصلاحيات، الذكاء الاصطناعي،
 * المطابقة، الانقطاع والعودة، الإحصائيات والإشعارات) عبر HTTP واتصالات Socket.IO حقيقية.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as ioc, type Socket } from "socket.io-client";
import { and, eq } from "drizzle-orm";
import { api, getApp, makeUser } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { initRealtime } from "../src/lib/realtime.js";

type U = Awaited<ReturnType<typeof makeUser>>;
let base = "";
const sockets: Socket[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  const a = await getApp();
  initRealtime(a.server);
  await a.listen({ port: 0, host: "127.0.0.1" });
  const addr = a.server.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}`;
  const nm = (x: string) => ({ ar: x, en: x, fr: x });
  await db.insert(schema.games).values(["tictactoe", "connect4", "chess", "domino", "reflex", "quiz"].map((slug) => ({ slug, name: nm(slug), minPlayers: 1, maxPlayers: 8 }))).onConflictDoNothing();
  await db.insert(schema.achievements).values(["first_win", "streak_5", "matches_10", "active_player", "game_pro", "room_champion"].map((slug) => ({ slug, name: nm(slug), description: nm("-"), icon: "trophy", xp: 50 }))).onConflictDoNothing();
});
afterAll(() => { for (const s of sockets) s.close(); });

async function connect(u: U) {
  const s = ioc(base, { path: "/realtime", auth: { token: u.token }, transports: ["websocket"], forceNew: true });
  sockets.push(s);
  await new Promise<void>((res, rej) => { s.once("connect", () => res()); s.once("connect_error", rej); });
  return s;
}
const subscribe = (s: Socket, roomId: string) => new Promise<{ ok: boolean; error?: string }>((res) => s.emit("game:subscribe", { roomId }, res));
/** انتظار حدث يحقق شرطاً (مع مهلة) */
function waitFor<T = any>(s: Socket, ev: string, pred: (x: T) => boolean = () => true, ms = 8000) {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => { s.off(ev, h); rej(new Error(`timeout waiting ${ev}`)); }, ms);
    const h = (x: T) => { if (pred(x)) { clearTimeout(t); s.off(ev, h); res(x); } };
    s.on(ev, h);
  });
}
async function until<T>(fn: () => Promise<T>, ok: (x: T) => boolean, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) { const x = await fn(); if (ok(x)) return x; if (Date.now() > end) throw new Error("until timeout: " + JSON.stringify(x).slice(0, 300)); await sleep(100); }
}
const room = (u: U, id: string) => api("GET", `/game-rooms/${id}`, { token: u.token });
async function makeRoom(owner: U, game: string, settings: Record<string, unknown> = {}, isPublic = false) {
  const r = await api("POST", "/game-rooms", { token: owner.token, body: { game, title: `غرفة ${game}`, isPublic, settings } });
  expect(r.status).toBe(200);
  return r.body;
}
async function member(owner: U, roomId: string, u: U) {
  await api("POST", `/game-rooms/${roomId}/invite`, { token: owner.token, body: { userId: u.id } });
  expect((await api("POST", `/game-rooms/${roomId}/invite/respond`, { token: u.token, body: { accept: true } })).status).toBe(200);
}
const notes = async (u: U, type: string) => db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, u.id), eq(schema.notifications.type, type)));
/** إنهاء مباراة إكس-أو بفوز المقعد 0 */
async function playTttWin(sessionId: string, bySeat: Record<number, U>) {
  for (const [seat, cell] of [[0, 0], [1, 3], [0, 1], [1, 4], [0, 2]] as const) {
    const r = await api("POST", `/game-sessions/${sessionId}/move`, { token: bySeat[seat].token, body: { cell } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
}

describe("نظام الألعاب الموحد", () => {
  it("1-4، 8، 9: غرفة خاصة بالدعوة والرمز، طابور مرتب، مباريات متتالية، والغرفة تبقى بعد المباراة", async () => {
    const owner = await makeUser(), b = await makeUser(), c = await makeUser(), d = await makeUser();
    const created = await makeRoom(owner, "tictactoe", { rotation: "winner_stays", autoStart: true });
    const id = created.room.id;
    expect(created.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(created.me.role).toBe("owner");
    expect(created.room.settings).toMatchObject({ mode: "1v1", seats: 2, joinPolicy: "request" });
    // غير العضو لا يرى غرفة خاصة
    expect((await room(d, id)).status).toBe(403);
    // 2) دعوة صديق → عضوية دائمة + إشعار
    await api("POST", `/game-rooms/${id}/invite`, { token: owner.token, body: { userId: b.id } });
    expect((await notes(b, "game_room_invite")).length).toBe(1);
    expect((await api("POST", `/game-rooms/${id}/invite/respond`, { token: b.token, body: { accept: true } })).body.me.role).toBe("member");
    expect((await notes(owner, "game_join_accepted")).length).toBe(1);
    // 3) الرمز: يظهر للأعضاء فقط، والانضمام به يُنشئ طلباً (سياسة الطلب) يقبله المالك
    expect((await room(b, id)).body.code).toBe(created.code);
    const byCode = await api("GET", `/game-rooms/code/${created.code}`, { token: c.token });
    expect(byCode.body.room.id).toBe(id);
    expect((await api("POST", `/game-rooms/${id}/join`, { token: c.token, body: { code: "WRONG1" } })).status).toBe(403);
    expect((await api("POST", `/game-rooms/${id}/join`, { token: c.token, body: { code: created.code } })).body.me.state).toBe("requested");
    expect((await room(owner, id)).body.requests.map((x: any) => x.id)).toContain(c.id);
    await api("POST", `/game-rooms/${id}/requests/${c.id}`, { token: owner.token, body: { accept: true } });
    expect((await room(c, id)).body.me.state).toBe("member");
    expect((await notes(c, "game_join_accepted")).length).toBe(1);

    // 8) الطابور: ترتيب الدخول محفوظ، والمالك يعيد الترتيب
    const [so, sb, sc] = [await connect(owner), await connect(b), await connect(c)];
    for (const s of [so, sb, sc]) expect((await subscribe(s, id)).ok).toBe(true);
    await api("PATCH", `/game-rooms/${id}`, { token: owner.token, body: { settings: { autoStart: false } } });
    for (const u of [b, c, owner]) expect((await api("POST", `/game-rooms/${id}/queue`, { token: u.token })).status).toBe(200);
    let q = (await room(owner, id)).body.room.queue;
    expect(q.map((x: any) => x.userId)).toEqual([b.id, c.id, owner.id]);
    expect((await api("POST", `/game-rooms/${id}/queue`, { token: b.token })).body.error.code).toBe("already_in_queue");
    expect((await api("POST", `/game-rooms/${id}/queue/${owner.id}`, { token: b.token, body: { toPos: 1 } })).status).toBe(403);
    await api("POST", `/game-rooms/${id}/queue/${owner.id}`, { token: owner.token, body: { toPos: 1 } });
    q = (await room(owner, id)).body.room.queue;
    expect(q.map((x: any) => x.userId)).toEqual([owner.id, b.id, c.id]);
    expect((await room(owner, id)).body.room.nextUp).toEqual([owner.id, b.id]);
    expect((await notes(owner, "game_turn_soon")).length).toBeGreaterThanOrEqual(1);

    // بدء المباراة: أول اثنين يلعبان، والثالث يبقى منتظراً ويرى اللوحة كمشاهد
    const matchSeen = waitFor(sc, "groom:match", (m: any) => m.status === "playing");
    const st = await api("POST", `/game-rooms/${id}/start`, { token: owner.token });
    expect(st.status).toBe(200);
    const sid = st.body.sessionId;
    expect((await matchSeen).mySeat).toBeNull();
    expect((await api("POST", `/game-rooms/${id}/start`, { token: owner.token })).body.error.code).toBe("match_in_progress");
    // 19) المشاهد لا يستطيع اللعب
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: c.token, body: { cell: 0 } })).status).toBe(403);
    expect((await notes(b, "game_match_started")).length).toBe(1);
    await api("PATCH", `/game-rooms/${id}`, { token: owner.token, body: { settings: { autoStart: true } } });
    // 9 + 4) الفائز يبقى، والخاسر لآخر الطابور، والمنتظر (c) ينتقل تلقائياً من المشاهدة إلى اللعب
    const s1 = (await api("GET", `/game-sessions/${sid}`, { token: owner.token })).body;
    const seatOf = (u: U) => s1.players.find((p: any) => p.id === u.id).seat;
    await playTttWin(sid, { [seatOf(owner)]: owner, [seatOf(b)]: b });
    const r2 = await until(() => room(owner, id), (r) => r.body.room.match?.status === "playing" && r.body.room.match.id !== sid, 8000);
    expect(r2.body.room.status).toBe("open");
    expect(r2.body.room.matchesPlayed).toBe(1);
    const players2 = r2.body.room.match.players.map((p: any) => p.id).sort();
    expect(players2).toEqual([owner.id, c.id].sort());
    expect(r2.body.room.queue.map((x: any) => x.userId)).toEqual([b.id]);
    expect(r2.body.room.members.find((m: any) => m.id === owner.id).wins).toBe(1);
  });

  it("5، 7: مشاهدون في غرفة عامة أثناء المباراة، والدردشة والرموز والتفاعلات والكتم", async () => {
    const owner = await makeUser(), p2 = await makeUser(), watcher = await makeUser(), outsider = await makeUser();
    const { room: r } = await makeRoom(owner, "connect4", { joinPolicy: "open", autoStart: false }, true);
    await api("POST", `/game-rooms/${r.id}/join`, { token: p2.token });
    const [so, s2, sw] = [await connect(owner), await connect(p2), await connect(watcher)];
    for (const s of [so, s2]) await subscribe(s, r.id);
    await api("POST", `/game-rooms/${r.id}/queue`, { token: owner.token });
    await api("POST", `/game-rooms/${r.id}/queue`, { token: p2.token });
    const sid = (await api("POST", `/game-rooms/${r.id}/start`, { token: owner.token })).body.sessionId;
    // 5) مشاهد من خارج الأعضاء ينضم أثناء المباراة ويستلم التحديثات اللحظية ويظهر في قائمة المشاهدين
    expect((await subscribe(sw, r.id)).ok).toBe(true);
    const snap = (await room(watcher, r.id)).body;
    expect(snap.room.spectators.map((x: any) => x.id)).toContain(watcher.id);
    expect(snap.code).toBeNull();
    const view = (await api("GET", `/game-sessions/${sid}`, { token: watcher.token })).body;
    expect(view.mySeat).toBeNull();
    const first = view.players.find((p: any) => p.seat === 0).id === owner.id ? owner : p2;
    const upd = waitFor(sw, "groom:match", (m: any) => m.moveSeq === 1);
    await api("POST", `/game-sessions/${sid}/move`, { token: first.token, body: { column: 3 } });
    expect((await upd).state.board.filter((x: any) => x !== null)).toHaveLength(1);
    // 7) نص، رسالة سريعة، رمز، تفاعل، كتم
    const got = waitFor(so, "groom:message", (m: any) => m.kind === "text");
    expect((await api("POST", `/game-rooms/${r.id}/messages`, { token: watcher.token, body: { body: "بالتوفيق 👏" } })).status).toBe(200);
    const msg = await got;
    expect(msg.user.id).toBe(watcher.id);
    expect((await api("POST", `/game-rooms/${r.id}/messages`, { token: p2.token, body: { kind: "quick", body: "gg" } })).status).toBe(200);
    expect((await api("POST", `/game-rooms/${r.id}/messages`, { token: p2.token, body: { kind: "quick", body: "anything" } })).status).toBe(400);
    expect((await api("POST", `/game-rooms/${r.id}/messages`, { token: p2.token, body: { kind: "emoji", body: "🔥" } })).status).toBe(200);
    const fl = waitFor(sw, "groom:emoji");
    await api("POST", `/game-rooms/${r.id}/emoji`, { token: owner.token, body: { emoji: "🎉" } });
    expect((await fl).emoji).toBe("🎉");
    const react = await api("POST", `/game-rooms/${r.id}/messages/${msg.id}/react`, { token: owner.token, body: { emoji: "❤️" } });
    expect(react.body.reactions["❤️"]).toEqual([owner.id]);
    expect((await api("POST", `/game-rooms/${r.id}/messages/${msg.id}/react`, { token: owner.token, body: { emoji: "❤️" } })).body.reactions).toEqual({});
    await api("POST", `/game-rooms/${r.id}/members/${p2.id}/mute`, { token: owner.token, body: { minutes: 10 } });
    expect((await api("POST", `/game-rooms/${r.id}/messages`, { token: p2.token, body: { body: "hi" } })).body.error.code).toBe("chat_muted");
    // تقييد الدردشة أثناء المباراة للاعبين فقط
    await api("PATCH", `/game-rooms/${r.id}`, { token: owner.token, body: { settings: { chat: "players_during_match" } } });
    expect((await api("POST", `/game-rooms/${r.id}/messages`, { token: watcher.token, body: { body: "hey" } })).body.error.code).toBe("chat_players_only");
    expect((await api("GET", `/game-rooms/${r.id}/messages`, { token: watcher.token })).body.items.length).toBeGreaterThanOrEqual(3);
    // المالك يغلق المشاهدة أمام غير الأعضاء: لا اشتراك جديد
    await api("PATCH", `/game-rooms/${r.id}`, { token: owner.token, body: { settings: { spectators: "members" } } });
    const so2 = await connect(outsider);
    expect((await subscribe(so2, r.id)).error).toBe("members_only");
  });

  it("6، 11، 12: طلب الميكروفون، مشرف بصلاحيات محددة، وغياب المالك ونقل الإدارة", async () => {
    const owner = await makeUser(), mod = await makeUser(), m2 = await makeUser();
    const { room: r } = await makeRoom(owner, "tictactoe", { autoStart: false, voice: "approval" });
    await member(owner, r.id, mod);
    await member(owner, r.id, m2);
    // 6) طلب الميكروفون: قبول ثم رفض
    expect((await api("POST", `/game-rooms/${r.id}/mic/request`, { token: m2.token })).body.mic).toBe("requested");
    expect((await api("POST", `/game-rooms/${r.id}/voice`, { token: m2.token })).body.canSpeak).toBe(false);
    expect((await api("POST", `/game-rooms/${r.id}/mic/${m2.id}`, { token: mod.token, body: { grant: true } })).status).toBe(403);
    await api("POST", `/game-rooms/${r.id}/mic/${m2.id}`, { token: owner.token, body: { grant: true } });
    // المشاهد (غير اللاعب) لا يتكلم إلا إن سمح المالك بكلام المشاهدين
    expect((await room(m2, r.id)).body.me.mic).toBe("granted");
    await api("PATCH", `/game-rooms/${r.id}`, { token: owner.token, body: { settings: { spectatorsCanSpeak: true } } });
    const v = await api("POST", `/game-rooms/${r.id}/voice`, { token: m2.token });
    expect(v.body.canSpeak).toBe(true);
    expect(v.body.rtc.token).toBeTruthy();
    await api("POST", `/game-rooms/${r.id}/mic/${m2.id}`, { token: owner.token, body: { grant: false } });
    expect((await api("POST", `/game-rooms/${r.id}/voice`, { token: m2.token })).body.canSpeak).toBe(false);
    // 12) مشرف بصلاحية الكتم فقط: يكتم ولا يطرد ولا يغيّر الإعدادات
    await api("POST", `/game-rooms/${r.id}/members/${mod.id}/role`, { token: owner.token, body: { role: "moderator", perms: ["mute"] } });
    expect((await api("POST", `/game-rooms/${r.id}/members/${mod.id}/role`, { token: mod.token, body: { role: "moderator", perms: ["kick"] } })).status).toBe(403);
    expect((await api("POST", `/game-rooms/${r.id}/members/${m2.id}/mute`, { token: mod.token, body: { minutes: 5 } })).status).toBe(200);
    expect((await api("POST", `/game-rooms/${r.id}/members/${m2.id}/kick`, { token: mod.token })).status).toBe(403);
    expect((await api("PATCH", `/game-rooms/${r.id}`, { token: mod.token, body: { title: "x" } })).status).toBe(403);
    expect((await api("POST", `/game-rooms/${r.id}/close`, { token: mod.token })).status).toBe(403);
    // 11) المالك يحدد مديراً بديلاً؛ عند غيابه يدير البديل الغرفة مؤقتاً دون أن يملكها
    await api("PATCH", `/game-rooms/${r.id}`, { token: owner.token, body: { settings: { successorId: mod.id } } });
    const so = await connect(owner), sm = await connect(mod), s2 = await connect(m2);
    for (const s of [so, sm, s2]) await subscribe(s, r.id);
    expect((await room(mod, r.id)).body.room.actingManagerId).toBe(owner.id);
    so.close();
    await until(() => room(mod, r.id), (x) => x.body.room.actingManagerId === mod.id);
    expect((await room(mod, r.id)).body.me.perms).toContain("kick");
    expect((await api("POST", `/game-rooms/${r.id}/members/${m2.id}/mute`, { token: mod.token, body: { minutes: 0 } })).status).toBe(200);
    expect((await api("POST", `/game-rooms/${r.id}/close`, { token: mod.token })).status).toBe(403);
    // خروج المالك نهائياً: تنتقل الملكية للمدير البديل وتبقى الغرفة مفتوحة
    expect((await api("POST", `/game-rooms/${r.id}/leave`, { token: owner.token })).body.error.code).toBe("owner_must_choose");
    expect((await api("POST", `/game-rooms/${r.id}/leave`, { token: owner.token, body: { ownerAction: "successor" } })).status).toBe(200);
    const after = (await room(mod, r.id)).body;
    expect(after.me.role).toBe("owner");
    expect(after.room.status).toBe("open");
    expect((await notes(mod, "game_room_owner")).length).toBe(1);
  });

  it("10: لعب ثنائي بأزواج (دومينو 2 ضد 2) والزوجان في الفريق نفسه", async () => {
    const [a, b, c, d] = [await makeUser(), await makeUser(), await makeUser(), await makeUser()];
    const { room: r } = await makeRoom(a, "domino", { mode: "2v2", autoStart: false, queueJoin: "pair" });
    for (const u of [b, c, d]) await member(a, r.id, u);
    for (const u of [a, b, c, d]) await subscribe(await connect(u), r.id);
    expect((await api("POST", `/game-rooms/${r.id}/queue`, { token: a.token })).body.error.code).toBe("partner_required");
    await api("POST", `/game-rooms/${r.id}/queue`, { token: a.token, body: { partnerId: b.id } });
    expect((await room(b, r.id)).body.me.partnerRequestFrom).toBe(a.id);
    await api("POST", `/game-rooms/${r.id}/queue/partner`, { token: b.token, body: { accept: true } });
    await api("POST", `/game-rooms/${r.id}/queue`, { token: c.token, body: { partnerId: d.id } });
    expect((await api("POST", `/game-rooms/${r.id}/start`, { token: a.token })).body.error.code).toBe("not_enough_players");
    await api("POST", `/game-rooms/${r.id}/queue/partner`, { token: d.token, body: { accept: true } });
    const sid = (await api("POST", `/game-rooms/${r.id}/start`, { token: a.token })).body.sessionId;
    const s = (await api("GET", `/game-sessions/${sid}`, { token: a.token })).body;
    expect(s.mode).toBe("2v2");
    const team = (u: U) => s.players.find((p: any) => p.id === u.id).team;
    expect(team(a)).toBe(team(b));
    expect(team(c)).toBe(team(d));
    expect(team(a)).not.toBe(team(c));
    // كل لاعب يرى يده فقط (7 قطع) ولا يرى يد شريكه
    expect(s.state.hand).toHaveLength(7);
    expect(s.state.handCounts).toEqual([7, 7, 7, 7]);
    expect(s.state.hands).toBeUndefined();
  });

  it("13، 14: انقطاع الشبكة وعودة اللاعب دون فقدان الحالة، ومنع تكرار الحركة", async () => {
    const a = await makeUser(), b = await makeUser();
    const { room: r } = await makeRoom(a, "tictactoe", { autoStart: false, absence: "forfeit", reconnectSec: 60 });
    await member(a, r.id, b);
    const sa = await connect(a), sb = await connect(b);
    await subscribe(sa, r.id); await subscribe(sb, r.id);
    await api("POST", `/game-rooms/${r.id}/queue`, { token: a.token });
    await api("POST", `/game-rooms/${r.id}/queue`, { token: b.token });
    const sid = (await api("POST", `/game-rooms/${r.id}/start`, { token: a.token })).body.sessionId;
    const x = (await api("GET", `/game-sessions/${sid}`, { token: a.token })).body;
    const first = x.mySeat === 0 ? a : b, second = first === a ? b : a;
    // 14) نفس الحركة تُرسل مرتين (إعادة إرسال بعد انقطاع) تُنفذ مرة واحدة فقط
    const m1 = await api("POST", `/game-sessions/${sid}/move`, { token: first.token, body: { cell: 4, clientMoveId: "move-abc-1", seq: 0 } });
    const m1b = await api("POST", `/game-sessions/${sid}/move`, { token: first.token, body: { cell: 4, clientMoveId: "move-abc-1", seq: 0 } });
    expect(m1.body.session.moveSeq).toBe(1);
    expect(m1b.status).toBe(200);
    expect(m1b.body.session.moveSeq).toBe(1);
    // حركة مبنية على حالة قديمة تُرفض
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: second.token, body: { cell: 0, seq: 0 } })).body.error.code).toBe("stale_move");
    // 13) انقطاع كامل للاعب الثاني: يظهر غير متصل ولا يخسر فوراً
    (second === a ? sa : sb).close();
    await until(() => api("GET", `/game-sessions/${sid}`, { token: first.token }), (y) => !!y.body.players.find((p: any) => p.id === second.id).disconnectedAt, 8000);
    const during = (await api("GET", `/game-sessions/${sid}`, { token: first.token })).body;
    expect(during.status).toBe("playing");
    expect(during.players.find((p: any) => p.id === second.id).absentDeadline).toBeTruthy();
    // يعود: يستعيد مقعده والحالة كما هي (اللوحة والتسلسل)
    const back = await connect(second);
    await until(() => api("GET", `/game-sessions/${sid}`, { token: second.token }), (y) => !y.body.players.find((p: any) => p.id === second.id).disconnectedAt);
    const restored = (await api("GET", `/game-sessions/${sid}`, { token: second.token })).body;
    expect(restored.moveSeq).toBe(1);
    expect(restored.state.board[4]).toBe(first === a ? x.players.find((p: any) => p.id === a.id).seat : x.players.find((p: any) => p.id === b.id).seat);
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: second.token, body: { cell: 0, seq: 1 } })).status).toBe(200);
    const evs = await db.select().from(schema.gameRoomEvents).where(eq(schema.gameRoomEvents.sessionId, sid));
    expect(evs.map((e) => e.type)).toEqual(expect.arrayContaining(["player_disconnected", "player_returned"]));
    expect((await notes(first, "game_player_back")).length).toBeGreaterThanOrEqual(1);
    // انتهاء مهلة العودة يطبّق سياسة الغرفة (هنا: خسارة الغائب)
    back.close();
    await until(() => api("GET", `/game-sessions/${sid}`, { token: first.token }), (y) => !!y.body.players.find((p: any) => p.id === second.id).absentDeadline, 8000);
    await db.update(schema.gamePlayers).set({ absentDeadline: new Date(Date.now() - 1000) }).where(and(eq(schema.gamePlayers.sessionId, sid), eq(schema.gamePlayers.userId, second.id)));
    const { sweepMatches, clearTimer } = await import("../src/lib/match.js");
    clearTimer(sid);
    await sweepMatches();
    const end = await until(() => api("GET", `/game-sessions/${sid}`, { token: first.token }), (y) => y.body.status === "finished");
    expect(end.body.winnerId).toBe(first.id);
    expect(end.body.state.reason).toBe("forfeit");
  });

  it("13 (تكملة): لاعب بديل ثم استعادة المقعد، وتولي الذكاء الاصطناعي مقعد الغائب، والهدايا، والطرد مع الحظر", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser(), outsider = await makeUser();
    const { room: r } = await makeRoom(a, "tictactoe", { autoStart: false, absence: "ai", aiLevel: "easy", reconnectSec: 60, gifts: true });
    await member(a, r.id, b);
    await member(a, r.id, c);
    const sa = await connect(a), sc = await connect(c);
    let sb = await connect(b);
    for (const s of [sa, sb, sc]) await subscribe(s, r.id);
    await api("POST", `/game-rooms/${r.id}/queue`, { token: a.token });
    await api("POST", `/game-rooms/${r.id}/queue`, { token: b.token });
    const sid = (await api("POST", `/game-rooms/${r.id}/start`, { token: a.token })).body.sessionId;
    const view = (await api("GET", `/game-sessions/${sid}`, { token: a.token })).body;
    const seatB = view.players.find((p: any) => p.id === b.id).seat as number, seatA = 1 - seatB;
    const get = () => api("GET", `/game-sessions/${sid}`, { token: a.token });
    const turnOf = async () => (await get()).body.state.turn as number;
    const moveAs = async (u: U, cell: number) => api("POST", `/game-sessions/${sid}/move`, { token: u.token, body: { cell } });
    if ((await turnOf()) === seatA) expect((await moveAs(a, 0)).status).toBe(200);
    // ب ينقطع: لا يمكن تعيين بديل للاعب متصل، ثم يعيّن المالك العضو ج بديلاً بعد الانقطاع
    expect((await api("POST", `/game-rooms/${r.id}/substitute`, { token: a.token, body: { seat: seatB, userId: c.id } })).body.error.code).toBe("player_connected");
    sb.close();
    await until(get, (y) => !!y.body.players.find((p: any) => p.id === b.id).disconnectedAt, 8000);
    expect((await api("POST", `/game-rooms/${r.id}/substitute`, { token: c.token, body: { seat: seatB, userId: c.id } })).status).toBe(403);
    const seatEv = waitFor(sc, "game:seat");
    expect((await api("POST", `/game-rooms/${r.id}/substitute`, { token: a.token, body: { seat: seatB, userId: c.id } })).status).toBe(200);
    expect((await seatEv).role).toBe("substitute");
    expect((await turnOf())).toBe(seatB);
    expect((await moveAs(b, 4)).body.error.code).toBe("seat_controlled_by_substitute");
    expect((await moveAs(c, 4)).status).toBe(200); // البديل يلعب مكان ب
    expect((await moveAs(a, 8)).status).toBe(200);
    // ب يعود ويستعيد مقعده: البديل يفقد التحكم فوراً
    sb = await connect(b);
    await subscribe(sb, r.id);
    const back = waitFor(sc, "game:seat", (e: any) => e.role === "spectator");
    expect((await api("POST", `/game-sessions/${sid}/reclaim`, { token: b.token })).status).toBe(200);
    await back;
    expect((await moveAs(c, 2)).status).toBe(403);
    // ب ينقطع مرة أخرى وتنتهي المهلة: سياسة الغرفة "ai" تجعل الذكاء الاصطناعي يكمل مكانه بحركة قانونية
    sb.close();
    await until(get, (y) => !!y.body.players.find((p: any) => p.id === b.id).absentDeadline, 8000);
    await db.update(schema.gamePlayers).set({ absentDeadline: new Date(Date.now() - 1000) }).where(and(eq(schema.gamePlayers.sessionId, sid), eq(schema.gamePlayers.userId, b.id)));
    const { sweepMatches, clearTimer } = await import("../src/lib/match.js");
    clearTimer(sid);
    await sweepMatches();
    await until(get, (y) => y.body.players.find((p: any) => p.id === b.id).aiTakeover === true);
    const aiMoved = await until(get, (y) => y.body.status !== "playing" || y.body.state.turn === seatA, 8000);
    const aiMoves = await db.select().from(schema.gameMoves).where(and(eq(schema.gameMoves.sessionId, sid), eq(schema.gameMoves.seat, seatB)));
    expect(aiMoves.some((m) => m.actorId === null)).toBe(true);
    expect(aiMoved.body.state.board.filter((x: any) => x === seatB).length).toBeGreaterThanOrEqual(2);
    const evs = (await db.select().from(schema.gameRoomEvents).where(eq(schema.gameRoomEvents.sessionId, sid))).map((e) => e.type);
    expect(evs).toEqual(expect.arrayContaining(["substitute", "seat_reclaimed", "ai_takeover"]));

    // الهدايا داخل الغرفة: خصم من المرسل، وتظهر لكل الحاضرين وتُحفظ في الدردشة
    const { applyTx } = await import("../src/lib/wallet.js");
    await db.transaction((tx) => applyTx(tx, { userId: a.id, currency: "coins", amount: 100, type: "admin_adjust", note: "test" }));
    const [g] = await db.insert(schema.gifts).values({ slug: `gr_${Date.now()}`, name: { ar: "كأس", en: "Cup", fr: "Coupe" }, category: "games", priceCoins: 10, diamondsValue: 5, iconUrl: "/gifts/cup.webp" }).returning();
    const giftSeen = waitFor(sc, "groom:gift");
    const sent = await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: c.id, quantity: 2, gameRoomId: r.id, idempotencyKey: `game-gift-${Date.now()}` } });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body.balance).toBe(80);
    expect((await giftSeen).quantity).toBe(2);
    const msgs = (await api("GET", `/game-rooms/${r.id}/messages`, { token: c.token })).body.items;
    expect(msgs.some((m: any) => m.kind === "gift")).toBe(true);
    expect((await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: outsider.id, gameRoomId: r.id, idempotencyKey: `game-gift-x-${Date.now()}` } })).body.error.code).toBe("receiver_not_in_room");
    await api("PATCH", `/game-rooms/${r.id}`, { token: a.token, body: { settings: { gifts: false } } });
    expect((await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: c.id, gameRoomId: r.id, idempotencyKey: `game-gift-off-${Date.now()}` } })).body.error.code).toBe("room_not_accepting_gifts");

    // الطرد مع الحظر: يُخرج فوراً ولا يستطيع العودة حتى يُرفع الحظر
    const kicked = waitFor(sc, "groom:kicked");
    expect((await api("POST", `/game-rooms/${r.id}/members/${c.id}/kick`, { token: a.token, body: { ban: true } })).status).toBe(200);
    expect((await kicked).reason).toBe("banned");
    expect((await api("POST", `/game-rooms/${r.id}/join`, { token: c.token, body: { code: (await room(a, r.id)).body.code } })).status).toBe(403);
    expect((await subscribe(sc, r.id)).ok).toBe(false);
    await api("POST", `/game-rooms/${r.id}/members/${c.id}/unban`, { token: a.token });
    await member(a, r.id, c);
    expect((await room(c, r.id)).body.me.state).toBe("member");
  });

  it("15، 17، 20: اللعب ضد الذكاء الاصطناعي في كل الألعاب، والنتائج منفصلة عن التصنيف", async () => {
    const u = await makeUser();
    // إكس-أو ضد الخبير: لا يخسر أبداً (Minimax كامل)، والحركات تمر بمحرك القواعد نفسه
    const s = (await api("POST", "/games/tictactoe/ai", { token: u.token, body: { level: "expert" } })).body.session;
    expect(s.kind).toBe("ai");
    expect(s.rated).toBe(false);
    let cur = s;
    for (let i = 0; i < 6 && cur.status === "playing"; i++) {
      const free = cur.state.board.findIndex((x: any) => x === null);
      const r = await api("POST", `/game-sessions/${s.id}/move`, { token: u.token, body: { cell: free } });
      expect(r.status).toBe(200);
      cur = r.body.session;
      if (cur.status !== "playing") break;
      cur = (await until(() => api("GET", `/game-sessions/${s.id}`, { token: u.token }), (x) => x.body.status !== "playing" || x.body.state.turn === 0, 6000)).body;
    }
    expect(cur.status).toBe("finished");
    expect(cur.winnerId).toBeNull(); // الخبير لم يخسر
    const stats = (await until(() => api("GET", "/me/game-stats", { token: u.token }), (x) => x.body.games.some((g: any) => g.game === "tictactoe"))).body;
    const ttt = stats.games.find((g: any) => g.game === "tictactoe");
    expect(ttt.aiMatches).toBe(1);
    expect(ttt.matches).toBe(0);
    // كل الألعاب: الذكاء الاصطناعي يلعب حركات قانونية تلقائياً
    for (const game of ["connect4", "chess", "domino"]) {
      const g = (await api("POST", `/games/${game}/ai`, { token: u.token, body: { level: "easy" } })).body.session;
      expect(g.status).toBe("playing");
      if (g.state.turn !== 0) await until(() => api("GET", `/game-sessions/${g.id}`, { token: u.token }), (x) => x.body.moveSeq >= 1, 8000);
      const moves = await db.select().from(schema.gameMoves).where(eq(schema.gameMoves.sessionId, g.id));
      expect(moves.every((m) => m.seat !== 0 || m.actorId === u.id)).toBe(true);
    }
    // الدومينو 2 ضد 2 مع ثلاثة لاعبين AI
    const d4 = (await api("POST", "/games/domino/ai", { token: u.token, body: { level: "medium", mode: "2v2" } })).body.session;
    expect(d4.ai.map((x: any) => x.seat)).toEqual([1, 2, 3]);
    // الاختبار السريع ضد لاعبَين AI: السؤال والإجابة على الخادم والنتيجة بعد الكشف
    const qz = (await api("POST", "/games/quiz/ai", { token: u.token, body: { level: "hard", aiCount: 2 } })).body.session;
    expect(qz.state.question.c).toBeNull(); // الإجابة الصحيحة مخفية أثناء السؤال
    await until(() => api("GET", `/game-sessions/${qz.id}`, { token: u.token }), (x) => x.body.state.phase === "question" && Date.now() >= x.body.state.qStart, 4000);
    expect((await api("POST", `/game-sessions/${qz.id}/move`, { token: u.token, body: { action: "answer", choice: 1 } })).status).toBe(200);
    expect((await api("POST", `/game-sessions/${qz.id}/move`, { token: u.token, body: { action: "answer", choice: 2 } })).body.error.code).toBe("already_answered");
    // انسحاب اللاعب من اختبار جماعي لا يحتسب له أي فوز
    await api("POST", `/game-sessions/${qz.id}/resign`, { token: u.token });
    // ردّة الفعل فردياً بمحرك الخادم: النتيجة المستحيلة تُرفض
    const rf = (await api("POST", "/games/reflex/solo", { token: u.token })).body.session;
    await sleep(150);
    expect((await api("POST", `/game-sessions/${rf.id}/move`, { token: u.token, body: { action: "submit", rounds: [20, 250, 250, 250, 250] } })).body.error.code).toBe("impossible_reaction");
    await sleep(1400);
    const fin = await api("POST", `/game-sessions/${rf.id}/move`, { token: u.token, body: { action: "submit", rounds: [250, 260, 240, 300, 0] } });
    expect(fin.body.session.status).toBe("finished");
    expect(fin.body.session.state.results[0].score).toBe(50 + 48 + 52 + 40 + 0);
    // 17) النتائج محفوظة في قاعدة البيانات (تبقى بعد إعادة تشغيل التطبيق)
    const lb = await api("GET", "/leaderboards?type=game&game=reflex&period=all");
    expect(lb.body.items.find((i: any) => i.user.id === u.id)?.value).toBe(190);
  });

  it("16، 17، 18: مطابقة عشوائية، تصنيف وإحصائيات دائمة، وإشعارات النتائج", async () => {
    const a = await makeUser(), b = await makeUser();
    const sa = await connect(a), sb = await connect(b);
    const t1 = await api("POST", "/matchmaking", { token: a.token, body: { game: "tictactoe" } });
    expect(t1.body.ticket.status).toBe("searching");
    expect((await api("DELETE", "/matchmaking", { token: a.token })).body.cancelled).toBe(1);
    await api("POST", "/matchmaking", { token: a.token, body: { game: "tictactoe" } });
    const found = waitFor(sa, "mm:found");
    const t2 = await api("POST", "/matchmaking", { token: b.token, body: { game: "tictactoe" } });
    expect(t2.body.ticket.status).toBe("matched");
    const sid = (await found).sessionId;
    expect(sid).toBe(t2.body.sessionId);
    const s = (await api("GET", `/game-sessions/${sid}`, { token: a.token })).body;
    expect(s.kind).toBe("match");
    expect(s.rated).toBe(true);
    const bySeat = { [s.players.find((p: any) => p.id === a.id).seat]: a, [s.players.find((p: any) => p.id === b.id).seat]: b };
    await playTttWin(sid, bySeat);
    const winner = bySeat[0], loser = bySeat[1];
    await until(() => notes(loser, "game_result"), (x) => x.length > 0);
    const ws = (await api("GET", "/me/game-stats", { token: winner.token })).body.games.find((g: any) => g.game === "tictactoe");
    expect(ws).toMatchObject({ matches: 1, wins: 1, losses: 0, points: 3, streak: 1, bestStreak: 1 });
    expect(ws.rating).toBeGreaterThan(1000);
    const ls = (await api("GET", "/me/game-stats", { token: loser.token })).body.games.find((g: any) => g.game === "tictactoe");
    expect(ls).toMatchObject({ matches: 1, losses: 1, lossStreak: 1 });
    expect(ls.rating).toBeLessThan(1000);
    expect((await notes(winner, "game_result"))[0].data).toMatchObject({ result: "win" });
    expect((await notes(loser, "game_result"))[0].data).toMatchObject({ result: "loss" });
    const ach = (await api("GET", "/achievements", { token: winner.token })).body.items;
    expect(ach.find((x: any) => x.slug === "first_win").earnedAt).toBeTruthy();
    const lb = await api("GET", "/leaderboards?type=rating&game=tictactoe&period=all");
    expect(lb.body.items.find((i: any) => i.user.id === winner.id)).toBeTruthy();
    // الإحصائيات لا تُحتسب مرتين حتى لو أعيد تشغيل المعالجة
    const { recordResults } = await import("../src/lib/game-stats.js");
    expect(await recordResults(sid)).toBeNull();
    expect((await api("GET", "/me/game-stats", { token: winner.token })).body.total.matches).toBe(1);
    void sb;
  });

  it("16ب: نافذة التصنيف تتسع مع الانتظار، وسؤال المنتظر الدوري يطابق دون انتظار المهمة الدورية", async () => {
    const a = await makeUser(), b = await makeUser();
    await connect(a); await connect(b);
    const [g] = await db.select({ id: schema.games.id }).from(schema.games).where(eq(schema.games.slug, "connect4"));
    // فرق التصنيف 300 أكبر من النافذة الابتدائية (100)، فلا مطابقة فورية
    await db.insert(schema.gameStats).values([{ userId: a.id, gameId: g.id, rating: 850 }, { userId: b.id, gameId: g.id, rating: 1150 }]);
    const ta = await api("POST", "/matchmaking", { token: a.token, body: { game: "connect4" } });
    expect(ta.body.ticket.status).toBe("searching");
    const tb = await api("POST", "/matchmaking", { token: b.token, body: { game: "connect4" } });
    expect(tb.body.ticket.status).toBe("searching");
    expect((await api("GET", "/matchmaking", { token: a.token })).body.ticket.status).toBe("searching");
    // بعد 25 ثانية من الانتظار تصبح النافذة 100 + 250 = 350 فتشمل الفرق
    await db.update(schema.matchmakingTickets).set({ createdAt: new Date(Date.now() - 25_000) }).where(eq(schema.matchmakingTickets.id, ta.body.ticket.id));
    const r = (await api("GET", "/matchmaking", { token: a.token })).body.ticket;
    expect(r.status).toBe("matched");
    expect(r.sessionId).toBeTruthy();
    const rb = (await api("GET", "/matchmaking", { token: b.token })).body.ticket;
    expect(rb).toMatchObject({ status: "matched", sessionId: r.sessionId });
    const s = (await api("GET", `/game-sessions/${r.sessionId}`, { token: b.token })).body;
    expect(s).toMatchObject({ kind: "match", rated: true });
    expect(s.players.map((p: any) => p.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("16ج: مهلة العودة في المطابقة السريعة تأتي من إعداد اللعبة في لوحة الإدارة", async () => {
    const a = await makeUser(), b = await makeUser(), admin = await makeUser();
    await db.update(schema.users).set({ adminRole: "moderator" }).where(eq(schema.users.id, admin.id));
    expect((await api("PATCH", "/admin/games/domino", { token: admin.token, body: { settings: { reconnectSec: 30 } } })).status).toBe(200);
    const sa = await connect(a); await connect(b);
    await api("POST", "/matchmaking", { token: a.token, body: { game: "domino" } });
    const sid = (await api("POST", "/matchmaking", { token: b.token, body: { game: "domino" } })).body.sessionId;
    expect(sid).toBeTruthy();
    sa.close();
    const y = await until(() => api("GET", `/game-sessions/${sid}`, { token: b.token }), (r) => !!r.body.players.find((p: any) => p.id === a.id).absentDeadline, 8000);
    const p = y.body.players.find((x: any) => x.id === a.id);
    const grace = (new Date(p.absentDeadline).getTime() - new Date(p.disconnectedAt).getTime()) / 1000;
    expect(grace).toBeGreaterThan(28);
    expect(grace).toBeLessThan(32);
    await api("PATCH", "/admin/games/domino", { token: admin.token, body: { settings: { reconnectSec: 90 } } });
    await api("POST", `/game-sessions/${sid}/resign`, { token: b.token, body: {} });
  });

  it("19 + الإدارة: صلاحيات، مكافحة الغش، حظر من الألعاب، تعطيل لعبة، وإغلاق غرفة مخالفة", async () => {
    const owner = await makeUser(), x = await makeUser(), admin = await makeUser();
    await db.update(schema.users).set({ adminRole: "moderator" }).where(eq(schema.users.id, admin.id));
    const { room: r } = await makeRoom(owner, "chess", { autoStart: false }, true);
    expect((await api("POST", `/game-rooms/${r.id}/start`, { token: x.token })).status).toBe(403);
    expect((await api("POST", `/game-rooms/${r.id}/queue`, { token: x.token })).body.error.code).toBe("members_only");
    expect((await api("PATCH", `/game-rooms/${r.id}`, { token: x.token, body: { title: "hack" } })).status).toBe(403);
    expect((await api("POST", "/admin/games/bans", { token: x.token, body: { userId: owner.id, reason: "test" } })).status).toBe(403);
    // بلاغ عن غرفة ثم إغلاقها من الإدارة
    expect((await api("POST", "/reports", { token: x.token, body: { targetType: "game_room", targetId: r.id, reason: "spam" } })).status).toBe(200);
    const ov = (await api("GET", "/admin/games/overview", { token: admin.token })).body;
    expect(ov.openReports).toBeGreaterThanOrEqual(1);
    expect((await api("GET", "/admin/games/rooms", { token: admin.token })).body.items.find((i: any) => i.id === r.id).reports).toBe(1);
    expect((await api("POST", `/admin/games/rooms/${r.id}/close`, { token: admin.token, body: { reason: "violation" } })).status).toBe(200);
    expect((await room(owner, r.id)).status).toBe(404);
    // حظر مستخدم من الألعاب
    await api("POST", "/admin/games/bans", { token: admin.token, body: { userId: x.id, days: 1, reason: "cheating" } });
    expect((await api("POST", "/games/chess/ai", { token: x.token, body: {} })).body.error.code).toBe("game_banned");
    expect((await api("POST", "/matchmaking", { token: x.token, body: { game: "chess" } })).body.error.code).toBe("game_banned");
    await api("DELETE", `/admin/games/bans/${x.id}`, { token: admin.token });
    expect((await api("POST", "/games/chess/ai", { token: x.token, body: {} })).status).toBe(200);
    // تعطيل لعبة مؤقتاً ومستويات AI
    await api("PATCH", "/admin/games/connect4", { token: admin.token, body: { settings: { aiLevels: ["easy", "medium"] } } });
    expect((await api("POST", "/games/connect4/ai", { token: x.token, body: { level: "expert" } })).body.error.code).toBe("ai_level_disabled");
    await api("PATCH", "/admin/games/connect4", { token: admin.token, body: { active: false } });
    expect((await api("POST", "/games/connect4/ai", { token: x.token, body: { level: "easy" } })).status).toBe(404);
    await api("PATCH", "/admin/games/connect4", { token: admin.token, body: { active: true, settings: { aiLevels: ["easy", "medium", "hard", "expert"] } } });
    expect((await api("GET", "/admin/games/events?type=room_closed", { token: admin.token })).body.items.some((e: any) => e.roomId === r.id)).toBe(true);
    // الإحصائيات تعدّ المباريات نفسها لا مشاركات اللاعبين
    const fin = await db.select({ id: schema.gameSessions.id }).from(schema.gameSessions).innerJoin(schema.games, eq(schema.games.id, schema.gameSessions.gameId)).where(and(eq(schema.games.slug, "tictactoe"), eq(schema.gameSessions.status, "finished")));
    const ttt = (await api("GET", "/admin/games/stats", { token: admin.token })).body.items.find((i: any) => i.slug === "tictactoe");
    expect(fin.length).toBeGreaterThan(0);
    expect(ttt.matches).toBe(fin.length);
    // قائمة المباريات: تصفية حسب النوع، ومقاعد الذكاء الاصطناعي ظاهرة
    const ai = (await api("GET", "/admin/games/sessions?kind=ai", { token: admin.token })).body.items;
    expect(ai.length).toBeGreaterThan(0);
    expect(ai.every((s: any) => s.kind === "ai" && Object.keys(s.aiSeats).length > 0)).toBe(true);
    // مدير المحتوى (صلاحية الألعاب) يرى المباريات، والدعم لا يراها
    const cm = await makeUser(), sup = await makeUser();
    await db.update(schema.users).set({ adminRole: "content_manager" }).where(eq(schema.users.id, cm.id));
    await db.update(schema.users).set({ adminRole: "support" }).where(eq(schema.users.id, sup.id));
    expect((await api("GET", "/admin/games/sessions", { token: cm.token })).status).toBe(200);
    expect((await api("GET", "/admin/games/sessions", { token: sup.token })).status).toBe(403);
  });

  it("19ب: قيود الإدارة على الغرفة تسري على المالك ولا يرفعها إلا الإدارة", async () => {
    const owner = await makeUser(), admin = await makeUser(), sup = await makeUser();
    await db.update(schema.users).set({ adminRole: "moderator" }).where(eq(schema.users.id, admin.id));
    await db.update(schema.users).set({ adminRole: "support" }).where(eq(schema.users.id, sup.id));
    const { room: r } = await makeRoom(owner, "tictactoe", {}, true);
    const say = (body: string) => api("POST", `/game-rooms/${r.id}/messages`, { token: owner.token, body: { kind: "text", body } });
    expect((await say("قبل القيد")).status).toBe(200);
    // الدعم لا يملك صلاحية التحكم، والطلب الفارغ مرفوض
    expect((await api("POST", `/admin/games/rooms/${r.id}/controls`, { token: sup.token, body: { chat: "off" } })).status).toBe(403);
    expect((await api("POST", `/admin/games/rooms/${r.id}/controls`, { token: admin.token, body: {} })).status).toBe(400);
    expect((await api("POST", `/admin/games/rooms/${r.id}/controls`, { token: admin.token, body: { chat: "off", gifts: false } })).status).toBe(200);
    // المالك نفسه لا يكتب، ولا يغيّر القيمة المقفلة، ويغيّر غيرها مع بقاء القيد
    expect((await say("أثناء القيد")).body.error.code).toBe("chat_locked");
    const undo = await api("PATCH", `/game-rooms/${r.id}`, { token: owner.token, body: { settings: { chat: "everyone" } } });
    expect(undo.status).toBe(403);
    expect(undo.body.error.code).toBe("admin_locked");
    expect(undo.body.error.details.keys).toEqual(["chat"]);
    expect((await api("PATCH", `/game-rooms/${r.id}`, { token: owner.token, body: { settings: { maxSpectators: 40, adminLocks: {} } } })).status).toBe(200);
    const st = (await room(owner, r.id)).body.room.settings;
    expect(st).toMatchObject({ chat: "off", gifts: false, maxSpectators: 40, adminLocks: { chat: "off", gifts: false } });
    expect((await api("GET", `/admin/games/events?type=admin_locked`, { token: admin.token })).body.items.some((e: any) => e.roomId === r.id)).toBe(true);
    // رفع القيود يعيد الإعداد للمالك
    expect((await api("POST", `/admin/games/rooms/${r.id}/controls`, { token: admin.token, body: { unlock: true } })).status).toBe(200);
    expect((await room(owner, r.id)).body.room.settings.adminLocks).toBeUndefined();
    expect((await api("PATCH", `/game-rooms/${r.id}`, { token: owner.token, body: { settings: { chat: "everyone" } } })).status).toBe(200);
    expect((await say("بعد رفع القيد")).status).toBe(200);
    const acts = await db.select({ action: schema.auditLogs.action }).from(schema.auditLogs).where(eq(schema.auditLogs.targetId, r.id));
    expect(acts.map((a) => a.action).sort()).toEqual(["game_room.controls", "game_room.unlock"]);
  });

  it("20: قائمة الألعاب تعرض قدرات كل لعبة وإعدادات الإدارة", async () => {
    const items = (await api("GET", "/games")).body.items as any[];
    const by = (slug: string) => items.find((g) => g.slug === slug);
    expect(by("domino").meta).toMatchObject({ modes: ["1v1", "2v2"], seats: { "1v1": [2, 2], "2v2": [4, 4] }, simultaneous: false, ai: true });
    expect(by("quiz").meta).toMatchObject({ modes: ["ffa"], seats: { ffa: [1, 8] }, simultaneous: true, solo: true });
    for (const slug of ["tictactoe", "connect4", "chess", "domino", "quiz", "reflex"]) expect(by(slug).features).toMatchObject({ ai: true, rooms: true, matchmaking: true });
  });

  it("20: الألعاب الحالية في الغرف — الاختبار الجماعي بين لاعبَين حتى النهاية", async () => {
    const a = await makeUser(), b = await makeUser();
    const { room: r } = await makeRoom(a, "quiz", { autoStart: false, seats: 4 });
    expect(r.settings).toMatchObject({ mode: "ffa", seats: 4 });
    await member(a, r.id, b);
    await subscribe(await connect(a), r.id); await subscribe(await connect(b), r.id);
    await api("POST", `/game-rooms/${r.id}/queue`, { token: a.token });
    await api("POST", `/game-rooms/${r.id}/queue`, { token: b.token });
    const sid = (await api("POST", `/game-rooms/${r.id}/start`, { token: a.token })).body.sessionId;
    for (let q = 0; q < 10; q++) {
      const s = (await until(() => api("GET", `/game-sessions/${sid}`, { token: a.token }), (x) => x.body.status !== "playing" || (x.body.state.idx === q && x.body.state.phase === "question" && Date.now() >= x.body.state.qStart), 6000)).body;
      if (s.status !== "playing") break;
      expect((await api("POST", `/game-sessions/${sid}/move`, { token: a.token, body: { action: "answer", choice: q % 4 } })).status).toBe(200);
      expect((await api("POST", `/game-sessions/${sid}/move`, { token: b.token, body: { action: "answer", choice: (q + 1) % 4 } })).status).toBe(200);
    }
    const end = (await until(() => api("GET", `/game-sessions/${sid}`, { token: a.token }), (x) => x.body.status === "finished", 8000)).body;
    expect(end.state.phase).toBe("done");
    const scores = end.state.scores as number[];
    const total = (await db.select().from(schema.gamePlayers).where(eq(schema.gamePlayers.sessionId, sid))).map((p) => p.score).sort();
    expect(total).toEqual([...scores].sort());
    // الغرفة باقية بعد المباراة ويُحتسب فيها عدد المباريات
    await until(() => room(a, r.id), (x) => x.body.room.matchesPlayed === 1);
    expect((await room(a, r.id)).body.room.status).toBe("open");
  });
});
