/**
 * نواة المباريات الموحدة لكل الألعاب (بالأدوار والمتزامنة):
 * إنشاء المباراة، التحقق من كل حركة على الخادم، منع تكرار الحركة، سجل الحركات، المؤقتات،
 * أدوار الذكاء الاصطناعي، الانقطاع والعودة، الإيقاف المؤقت، اللاعب البديل، والإنهاء.
 * الحالة كلها في قاعدة البيانات؛ لا يُعتمد على بيانات الجهاز.
 */
import { markSeen, pickQuestions, recordAnswerStats, type QuizOptions } from "./quiz.js";
import { QUIZ_QUESTIONS } from "./party-games.js";
import { and, asc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, schema, type DBOrTx } from "../db/index.js";
import { badRequest, conflict, forbidden, notFound } from "./errors.js";
import { emitToRoom, emitToUser, isOnline } from "./realtime.js";
import { userCard } from "./social.js";
import { notify } from "./notify.js";
import {
  defaultMode, engineFor, forfeitState, hasEngine, initState, metaFor, nextTickAt, resultOf, seatRange, stateFor, teamOf, tickState,
  type BaseState, type GameMode, type MoveInput,
} from "./game-engines.js";
import { decideAsync } from "./game-ai-runner.js";
import { isAiLevel, type AiAction, type AiLevel } from "./game-ai.js";

const G = schema.games, GS = schema.gameSessions, GP = schema.gamePlayers, GM = schema.gameMoves, GE = schema.gameRoomEvents;

export type MatchKind = "friend" | "voice" | "room" | "match" | "ai" | "solo";
export interface SeatSpec { seat: number; userId?: string | null; ai?: AiLevel; state?: "joined" | "invited" }

export async function logEvent(o: { roomId?: string | null; sessionId?: string | null; actorId?: string | null; type: string; data?: Record<string, unknown> }, tx: DBOrTx = db) {
  await tx.insert(GE).values({ roomId: o.roomId ?? null, sessionId: o.sessionId ?? null, actorId: o.actorId ?? null, type: o.type, data: o.data ?? {} });
}

// ───────────────────────── الإنشاء والقراءة ─────────────────────────
export async function createMatch(o: {
  slug: string; hostId: string; kind: MatchKind; mode?: GameMode; seats: SeatSpec[];
  roomId?: string | null; voiceRoomId?: string | null; start: boolean; timeControl?: string | null; quiz?: QuizOptions | null;
}, tx?: DBOrTx) {
  if (!hasEngine(o.slug)) throw badRequest("not_multiplayer");
  const [g] = await (tx ?? db).select().from(G).where(and(eq(G.slug, o.slug), eq(G.active, true)));
  if (!g) throw notFound("game_not_found");
  const mode = o.mode ?? defaultMode(o.slug);
  const range = seatRange(o.slug, mode);
  const seats = [...o.seats].sort((a, b) => a.seat - b.seat);
  if (!range || seats.length < range[0] || seats.length > range[1] || seats.some((s, i) => s.seat !== i)) throw badRequest("invalid_seats");
  const humans = seats.filter((s) => s.userId);
  if (!humans.length || new Set(humans.map((h) => h.userId)).size !== humans.length) throw badRequest("invalid_players");
  const aiSeats: Record<string, string> = {};
  for (const s of seats) if (!s.userId) {
    if (!isAiLevel(s.ai) || !metaFor(o.slug)?.ai) throw badRequest("invalid_seats");
    aiSeats[String(s.seat)] = s.ai;
  }
  // التصنيف للمباريات بين البشر فقط؛ مباريات الذكاء الاصطناعي والفردية تُحفظ منفصلة
  const rated = !Object.keys(aiSeats).length && humans.length >= 2 && o.kind !== "solo";
  // الاختبار: أسئلة معتمدة من البنك لم يرها أي لاعب بعد (تُحفظ نسخة منها في حالة المباراة)
  const humanIds = humans.map((h) => h.userId!);
  let questions = o.slug === "quiz" ? await pickQuestions(humanIds, QUIZ_QUESTIONS, o.quiz ?? {}) : undefined;
  // تصنيف/صعوبة بلا أسئلة معتمدة كافية (أُرشفت مثلاً بعد ضبط الغرفة): نكمل من البنك كله بدل تعطيل اللعب
  if (questions && questions.length < 3) questions = [...questions, ...(await pickQuestions(humanIds, QUIZ_QUESTIONS - questions.length, {})).filter((q) => !questions!.some((x) => x.id && x.id === q.id))];
  const run = async (t: DBOrTx) => {
    const [s] = await t.insert(GS).values({
      gameId: g.id, hostId: o.hostId, voiceRoomId: o.voiceRoomId ?? null, roomId: o.roomId ?? null, mode, kind: o.kind, aiSeats, rated,
      state: initState(o.slug, seats.length, mode, { timeControl: o.timeControl, start: o.start, questions }) as unknown as Record<string, unknown>, status: o.start ? "playing" : "waiting", startedAt: o.start ? new Date() : null,
    }).returning();
    await t.insert(GP).values(humans.map((h) => ({ sessionId: s.id, userId: h.userId!, seat: h.seat, state: h.state ?? "joined", team: teamOf(mode, h.seat) })));
    await logEvent({ roomId: o.roomId, sessionId: s.id, actorId: o.hostId, type: "match_created", data: { game: o.slug, mode, kind: o.kind, seats: seats.length, ai: aiSeats } }, t);
    return s;
  };
  const s = tx ? await run(tx) : await db.transaction(run);
  if (questions) void markSeen(humanIds, questions).catch((e) => console.error("quiz seen failed", e));
  if (o.start && !tx) schedule(s.id, 0);
  return s;
}

export async function loadMatch(id: string, tx: DBOrTx = db) {
  const [s] = await tx.select({ s: GS, slug: G.slug }).from(GS).innerJoin(G, eq(G.id, GS.gameId)).where(eq(GS.id, id));
  if (!s) throw notFound();
  const players = await tx.select({ p: GP, user: userCard }).from(GP).innerJoin(schema.users, eq(schema.users.id, GP.userId)).where(eq(GP.sessionId, id)).orderBy(asc(GP.seat));
  return { ...s, players };
}
export type Loaded = Awaited<ReturnType<typeof loadMatch>>;
type PlayerRow = Loaded["players"][number];

/** من يتحكم بالمقعد الآن: البديل إن وُجد، وإلا صاحب المقعد */
export const controllerOf = (p: PlayerRow) => p.p.controllerId ?? p.p.userId;
export const seatOf = (x: Loaded, uid: string): number | null => x.players.find((p) => controllerOf(p) === uid)?.p.seat ?? null;
export const isParticipant = (x: Loaded, uid: string) => x.players.some((p) => p.p.userId === uid || p.p.controllerId === uid);

/** seat = null: نسخة المشاهد (لا أيدي مخفية ولا إجابات قبل كشفها) */
export function matchView(x: Loaded, seat: number | null) {
  const ai = Object.entries(x.s.aiSeats ?? {}).map(([s, level]) => ({ seat: Number(s), level }));
  return {
    ...x.s, state: stateFor(x.slug, x.s.state, seat), game: x.slug, mySeat: seat, ai,
    players: x.players.map((p) => ({
      ...p.user, seat: p.p.seat, state: p.p.state, score: p.p.score, team: p.p.team, result: p.p.result,
      online: isOnline(p.p.userId), disconnectedAt: p.p.disconnectedAt, absentDeadline: p.p.absentDeadline, controllerId: p.p.controllerId, aiTakeover: p.p.aiTakeover,
    })),
  };
}

/** سياسة المشاهدة لكل غرفة (تُحدَّث عند قراءة الغرفة أو تغيير إعداداتها): "off" = لا تُبث اللوحة للمشاهدين */
export const roomWatchPolicy = new Map<string, string>();

/** كل لاعب يستلم نسخته الخاصة، والمشاهدون (غرفة اللعب، الغرفة الصوتية، المتابعون) نسخة المشاهد */
export function broadcastMatch(x: Loaded) {
  for (const p of x.players) {
    const ctrl = controllerOf(p);
    emitToUser(ctrl, "game:update", matchView(x, p.p.seat));
    if (ctrl !== p.p.userId) emitToUser(p.p.userId, "game:update", matchView(x, null));
  }
  const spectator = matchView(x, null);
  if (x.s.voiceRoomId) emitToRoom(`voice:${x.s.voiceRoomId}`, "voice:game", spectator);
  if (x.s.roomId) emitToRoom(`groom:${x.s.roomId}`, "groom:match", roomWatchPolicy.get(x.s.roomId) === "off" ? { ...spectator, state: null } : spectator);
  emitToRoom(`gwatch:${x.s.id}`, "game:update", spectator);
}

// ───────────────────────── الحركات ─────────────────────────
const partyScore = (slug: string, state: Record<string, unknown>, seat: number): number => {
  if (slug === "quiz") return Number((state.scores as number[] | undefined)?.[seat] ?? 0);
  if (slug === "reflex") return Number((state.results as Record<string, { score: number }> | undefined)?.[seat]?.score ?? 0);
  return 0;
};

async function finishInTx(tx: DBOrTx, s: typeof GS.$inferSelect, slug: string, state: BaseState, r: { winners: number[]; draw: boolean }) {
  const players = await tx.select().from(GP).where(eq(GP.sessionId, s.id));
  const winners = new Set(r.winners);
  const total = players.length + Object.keys(s.aiSeats ?? {}).length;
  const party = !!metaFor(slug)?.simultaneous;
  for (const p of players) {
    const result = total === 1 ? null : r.draw ? "draw" : winners.has(p.seat) ? "win" : "loss";
    const score = party ? partyScore(slug, state as unknown as Record<string, unknown>, p.seat) : result === "win" ? sql`${GP.score} + 1` : GP.score;
    await tx.update(GP).set({ result, score, disconnectedAt: null, absentDeadline: null }).where(and(eq(GP.sessionId, s.id), eq(GP.userId, p.userId)));
  }
  const winnerId = players.filter((p) => winners.has(p.seat)).sort((a, b) => a.seat - b.seat)[0]?.userId ?? null;
  await tx.update(GS).set({ status: "finished", finishedAt: new Date(), winnerId, pausedAt: null, pauseReason: null }).where(eq(GS.id, s.id));
  await logEvent({ roomId: s.roomId, sessionId: s.id, type: "match_finished", data: { winners: r.winners, draw: r.draw, reason: (state as { reason?: string }).reason ?? null } }, tx);
}

const finishHandlers: Array<(x: Loaded) => Promise<void>> = [];
/** تسجيل ما يحدث بعد انتهاء أي مباراة (الإحصائيات، تدوير الطابور في الغرف...) */
export const onMatchFinished = (h: (x: Loaded) => Promise<void>) => { finishHandlers.push(h); };

async function afterFinish(id: string) {
  clearTimer(id);
  aiPlans.delete(id);
  const { recordResults } = await import("./game-stats.js");
  await recordResults(id).catch((e) => console.error("game stats failed", e));
  const x = await loadMatch(id);
  if (x.slug === "quiz") await recordAnswerStats(x.s.state as never, x.players.map((p) => p.p.seat)).catch((e) => console.error("quiz stats failed", e));
  for (const h of finishHandlers) await h(x).catch((e) => console.error("match finish hook failed", e));
}

type Actor = { userId: string } | { aiSeat: number };
/**
 * تنفيذ حركة بعد التحقق الكامل على الخادم. clientMoveId يجعل إعادة إرسال الحركة نفسها (بعد انقطاع الشبكة) بلا أثر،
 * و seq (اختياري) يرفض حركة بُنيت على حالة قديمة.
 */
export async function applyMove(id: string, actor: Actor, move: MoveInput, o: { clientMoveId?: string; seq?: number } = {}) {
  const out = await db.transaction(async (tx) => {
    const [row] = await tx.select({ s: GS, slug: G.slug }).from(GS).innerJoin(G, eq(G.id, GS.gameId)).where(eq(GS.id, id)).for("update", { of: GS });
    if (!row) throw notFound();
    const s = row.s;
    if (o.clientMoveId) {
      const [dup] = await tx.select({ seq: GM.seq }).from(GM).where(and(eq(GM.sessionId, id), eq(GM.clientMoveId, o.clientMoveId)));
      if (dup) return { finished: false };
    }
    if (s.status !== "playing") throw conflict("game_not_playing");
    if (s.pausedAt) throw conflict("game_paused");
    if (!hasEngine(row.slug)) throw badRequest("not_multiplayer");
    if (o.seq !== undefined && o.seq !== s.moveSeq) throw conflict("stale_move", undefined, { seq: s.moveSeq });
    let seat: number;
    let actorId: string | null = null;
    if ("aiSeat" in actor) {
      seat = actor.aiSeat;
      if (s.aiSeats?.[String(seat)] === undefined) {
        const [p] = await tx.select().from(GP).where(and(eq(GP.sessionId, id), eq(GP.seat, seat)));
        if (!p?.aiTakeover) throw forbidden("not_ai_seat");
      }
    } else {
      const players = await tx.select().from(GP).where(eq(GP.sessionId, id));
      const p = players.find((x) => (x.controllerId ?? x.userId) === actor.userId);
      if (!p) throw forbidden(players.some((x) => x.userId === actor.userId) ? "seat_controlled_by_substitute" : "forbidden");
      if (p.state !== "joined") throw conflict("game_not_playing");
      seat = p.seat;
      actorId = actor.userId;
      // صاحب المقعد عاد وتحرك بنفسه: يستعيد مقعده من الذكاء الاصطناعي
      if (p.userId === actor.userId && (p.aiTakeover || p.disconnectedAt)) await tx.update(GP).set({ aiTakeover: false, disconnectedAt: null, absentDeadline: null }).where(and(eq(GP.sessionId, id), eq(GP.userId, p.userId)));
    }
    let next: BaseState;
    try { next = engineFor(row.slug).move(s.state as unknown as BaseState, seat, move); } catch (e) { throw badRequest((e as Error).message); }
    const seq = s.moveSeq + 1;
    await tx.insert(GM).values({ sessionId: id, seq, seat, actorId, move: move as Record<string, unknown>, clientMoveId: o.clientMoveId ?? null });
    await tx.update(GS).set({ state: next as unknown as Record<string, unknown>, moveSeq: seq }).where(eq(GS.id, id));
    const r = resultOf(row.slug, s.mode, next);
    if (r.done) await finishInTx(tx, s, row.slug, next, r);
    return { finished: r.done };
  });
  if (out.finished) await afterFinish(id);
  else schedule(id, 0);
  const x = await loadMatch(id);
  broadcastMatch(x);
  return x;
}

/** بدء مباراة كانت تنتظر قبول المدعوين. الألعاب المؤقتة تبدأ ساعتها من لحظة البدء الفعلي */
export async function startMatch(id: string, tx: DBOrTx = db) {
  const [row] = await tx.select({ s: GS, slug: G.slug }).from(GS).innerJoin(G, eq(G.id, GS.gameId)).where(eq(GS.id, id));
  if (!row || row.s.status !== "waiting") return false;
  const players = await tx.select().from(GP).where(eq(GP.sessionId, id));
  if (players.some((p) => p.state !== "joined")) return false;
  const seats = players.length + Object.keys(row.s.aiSeats ?? {}).length;
  const state = metaFor(row.slug)?.simultaneous ? (initState(row.slug, seats) as unknown as Record<string, unknown>) : { ...row.s.state };
  // ساعة الشطرنج تبدأ من لحظة البدء الفعلي بعد قبول المدعوين
  if (state.clock && state.clockStart == null) state.clockStart = Date.now();
  const upd = await tx.update(GS).set({ status: "playing", startedAt: new Date(), state }).where(and(eq(GS.id, id), eq(GS.status, "waiting"))).returning({ id: GS.id });
  if (upd.length) await logEvent({ roomId: row.s.roomId, sessionId: id, type: "match_started" }, tx);
  return upd.length > 0;
}

/** انسحاب/إخراج مقعد: قبل البدء تُلغى المباراة، وأثناءها يفوز الخصم (أو يُستبعد اللاعب فقط في الألعاب المتزامنة) */
export async function forfeitSeat(id: string, seat: number, reason: string, actorId: string | null) {
  const out = await db.transaction(async (tx) => {
    const [row] = await tx.select({ s: GS, slug: G.slug }).from(GS).innerJoin(G, eq(G.id, GS.gameId)).where(eq(GS.id, id)).for("update", { of: GS });
    if (!row) throw notFound();
    const s = row.s;
    if (s.status === "waiting") {
      await tx.update(GS).set({ status: "abandoned", finishedAt: new Date() }).where(eq(GS.id, id));
      await logEvent({ roomId: s.roomId, sessionId: id, actorId, type: "match_cancelled", data: { seat, reason } }, tx);
      return { finished: false, changed: true };
    }
    if (s.status !== "playing") throw conflict("invalid_state");
    const players = await tx.select().from(GP).where(eq(GP.sessionId, id));
    const total = players.length + Object.keys(s.aiSeats ?? {}).length;
    const state = s.state as unknown as BaseState;
    const next = hasEngine(row.slug) && state && typeof state === "object" && "turn" in state ? forfeitState(row.slug, s.mode, total, state, seat) : { ...state, winnerSeat: null, winners: [] as number[], draw: false };
    const seq = s.moveSeq + 1;
    await tx.update(GS).set({ state: next as unknown as Record<string, unknown>, moveSeq: seq }).where(eq(GS.id, id));
    await logEvent({ roomId: s.roomId, sessionId: id, actorId, type: "seat_forfeit", data: { seat, reason } }, tx);
    const r = resultOf(row.slug, s.mode, next);
    if (r.done || total === 1) { await finishInTx(tx, s, row.slug, next, r.done ? r : { winners: [], draw: false }); return { finished: true, changed: true }; }
    return { finished: false, changed: true };
  });
  if (out.finished) await afterFinish(id);
  else schedule(id, 0);
  const x = await loadMatch(id);
  broadcastMatch(x);
  return x;
}

// ───────────────────────── الإيقاف المؤقت والبديل ─────────────────────────
const TIME_KEYS: Record<string, string[]> = { quiz: ["qStart", "deadline", "revealUntil"], reflex: ["deadline"], chess: ["clockStart"] };

export async function pauseMatch(id: string, reason: string, actorId: string | null) {
  const [s] = await db.update(GS).set({ pausedAt: new Date(), pauseReason: reason }).where(and(eq(GS.id, id), eq(GS.status, "playing"), isNull(GS.pausedAt))).returning();
  if (!s) return false;
  clearTimer(id);
  await logEvent({ roomId: s.roomId, sessionId: id, actorId, type: "match_paused", data: { reason } });
  broadcastMatch(await loadMatch(id));
  return true;
}
export async function resumeMatch(id: string, actorId: string | null) {
  const ok = await db.transaction(async (tx) => {
    const [row] = await tx.select({ s: GS, slug: G.slug }).from(GS).innerJoin(G, eq(G.id, GS.gameId)).where(eq(GS.id, id)).for("update", { of: GS });
    if (!row || row.s.status !== "playing" || !row.s.pausedAt) return false;
    // الوقت المتوقف لا يُحتسب على اللاعبين في الأسئلة المؤقتة
    const delta = Date.now() - row.s.pausedAt.getTime();
    const state = { ...(row.s.state as Record<string, unknown>) };
    for (const k of TIME_KEYS[row.slug] ?? []) if (typeof state[k] === "number") state[k] = (state[k] as number) + delta;
    await tx.update(GS).set({ pausedAt: null, pauseReason: null, state }).where(eq(GS.id, id));
    await logEvent({ roomId: row.s.roomId, sessionId: id, actorId, type: "match_resumed", data: { pausedMs: delta } }, tx);
    return true;
  });
  if (!ok) return false;
  schedule(id, 0);
  broadcastMatch(await loadMatch(id));
  return true;
}

/** لاعب بديل بموافقة المالك لمقعد لاعب منقطع. متحكم واحد فقط في أي لحظة (عمود واحد يُحدَّث داخل قفل) */
export async function substituteSeat(id: string, seat: number, subId: string, actorId: string) {
  await db.transaction(async (tx) => {
    const [s] = await tx.select().from(GS).where(eq(GS.id, id)).for("update");
    if (!s || s.status !== "playing") throw conflict("game_not_playing");
    const players = await tx.select().from(GP).where(eq(GP.sessionId, id));
    const p = players.find((x) => x.seat === seat);
    if (!p) throw notFound("seat_not_found");
    if (!p.disconnectedAt) throw conflict("player_connected");
    if (players.some((x) => x.userId === subId || x.controllerId === subId)) throw conflict("already_playing");
    await tx.update(GP).set({ controllerId: subId, aiTakeover: false, absentDeadline: null }).where(and(eq(GP.sessionId, id), eq(GP.userId, p.userId)));
    if (s.pausedAt && s.pauseReason === "absent") await tx.update(GS).set({ pausedAt: null, pauseReason: null }).where(eq(GS.id, id));
    await logEvent({ roomId: s.roomId, sessionId: id, actorId, type: "substitute", data: { seat, userId: p.userId, substituteId: subId } }, tx);
  });
  emitToUser(subId, "game:seat", { sessionId: id, seat, role: "substitute" });
  schedule(id, 0);
  const x = await loadMatch(id);
  broadcastMatch(x);
  return x;
}
/** اللاعب الأصلي يستعيد مقعده: البديل أو الذكاء الاصطناعي يفقد التحكم فوراً */
export async function reclaimSeat(id: string, uid: string) {
  const r = await db.transaction(async (tx) => {
    const [s] = await tx.select().from(GS).where(eq(GS.id, id)).for("update");
    if (!s) throw notFound();
    const [p] = await tx.select().from(GP).where(and(eq(GP.sessionId, id), eq(GP.userId, uid)));
    if (!p) throw forbidden();
    if (s.status !== "playing") return { prev: null, changed: false };
    await tx.update(GP).set({ controllerId: null, aiTakeover: false, disconnectedAt: null, absentDeadline: null }).where(and(eq(GP.sessionId, id), eq(GP.userId, uid)));
    if (p.controllerId || p.aiTakeover) await logEvent({ roomId: s.roomId, sessionId: id, actorId: uid, type: "seat_reclaimed", data: { seat: p.seat, from: p.controllerId ?? "ai" } }, tx);
    return { prev: p.controllerId, changed: true };
  });
  if (r.prev) emitToUser(r.prev, "game:seat", { sessionId: id, role: "spectator" });
  schedule(id, 0);
  const x = await loadMatch(id);
  broadcastMatch(x);
  return x;
}

// ───────────────────────── الانقطاع والعودة ─────────────────────────
/** مهلة العودة وسياسة الغياب لكل نوع مباراة (الغرف حسب إعدادات مالكها) */
async function absenceFor(s: typeof GS.$inferSelect): Promise<{ sec: number | null; policy: "forfeit" | "ai" | "wait"; aiLevel: AiLevel }> {
  if (s.kind === "room" && s.roomId) {
    const [r] = await db.select({ settings: schema.gameRooms.settings }).from(schema.gameRooms).where(eq(schema.gameRooms.id, s.roomId));
    const st = (r?.settings ?? {}) as { reconnectSec?: number; absence?: "forfeit" | "ai" | "wait"; aiLevel?: AiLevel };
    return { sec: st.reconnectSec ?? 120, policy: st.absence ?? "forfeit", aiLevel: isAiLevel(st.aiLevel) ? st.aiLevel : "medium" };
  }
  if (s.kind === "match") {
    // مهلة العودة في المطابقة السريعة من إعدادات اللعبة في لوحة الإدارة (الافتراضي 90 ثانية)
    const [g] = await db.select({ settings: schema.games.settings }).from(schema.games).where(eq(schema.games.id, s.gameId));
    const sec = (g?.settings as { reconnectSec?: number } | null)?.reconnectSec;
    return { sec: sec ?? 90, policy: "forfeit", aiLevel: "medium" };
  }
  // مباريات الأصدقاء والغرف الصوتية ومباريات الذكاء الاصطناعي تنتظر العودة دون خسارة تلقائية
  return { sec: null, policy: "wait", aiLevel: "medium" };
}

const flap = new Map<string, NodeJS.Timeout>();
/** انقطع كل اتصال اللاعب: يظهر غير متصل، وتبدأ مهلة العودة. لا خسارة فورية */
export function playerOffline(uid: string) {
  clearTimeout(flap.get(uid));
  // مهلة قصيرة تتجاهل تقطع الشبكة اللحظي (تبديل Wi-Fi/بيانات)
  const t = setTimeout(() => { flap.delete(uid); if (!isOnline(uid)) void markDisconnected(uid).catch(() => {}); }, 3_000);
  t.unref?.();
  flap.set(uid, t);
}
export async function markDisconnected(uid: string) {
  const rows = await db.select({ s: GS, p: GP }).from(GP).innerJoin(GS, eq(GS.id, GP.sessionId))
    .where(and(eq(GS.status, "playing"), or(and(eq(GP.userId, uid), isNull(GP.disconnectedAt), isNull(GP.controllerId)), eq(GP.controllerId, uid))));
  for (const { s, p } of rows) {
    if (p.controllerId === uid) {
      // البديل انقطع: يعود المقعد لصاحبه (الغائب) وتستمر سياسة الغياب
      await db.update(GP).set({ controllerId: null }).where(and(eq(GP.sessionId, s.id), eq(GP.userId, p.userId)));
      const a = await absenceFor(s);
      await db.update(GP).set({ absentDeadline: a.sec ? new Date(Date.now() + a.sec * 1000) : null }).where(and(eq(GP.sessionId, s.id), eq(GP.userId, p.userId)));
      await logEvent({ roomId: s.roomId, sessionId: s.id, actorId: uid, type: "substitute_disconnected", data: { seat: p.seat } });
    } else {
      const a = await absenceFor(s);
      const deadline = a.sec ? new Date(Date.now() + a.sec * 1000) : null;
      await db.update(GP).set({ disconnectedAt: new Date(), absentDeadline: deadline }).where(and(eq(GP.sessionId, s.id), eq(GP.userId, uid), isNull(GP.disconnectedAt)));
      await logEvent({ roomId: s.roomId, sessionId: s.id, actorId: uid, type: "player_disconnected", data: { seat: p.seat, deadline, policy: a.policy } });
    }
    schedule(s.id, 0);
    broadcastMatch(await loadMatch(s.id));
  }
}
/** عاد اللاعب: يستعيد مقعده مباشرة (إلا إن كان بديل يلعب مكانه فيستعيده بطلب صريح) */
export async function markReturned(uid: string) {
  clearTimeout(flap.get(uid));
  flap.delete(uid);
  const rows = await db.select({ s: GS, p: GP }).from(GP).innerJoin(GS, eq(GS.id, GP.sessionId))
    .where(and(eq(GP.userId, uid), eq(GS.status, "playing"), or(isNotNull(GP.disconnectedAt), eq(GP.aiTakeover, true))));
  for (const { s, p } of rows) {
    if (p.controllerId) {
      emitToUser(uid, "game:seat", { sessionId: s.id, seat: p.seat, role: "can_reclaim" });
      continue;
    }
    await db.update(GP).set({ disconnectedAt: null, absentDeadline: null, aiTakeover: false }).where(and(eq(GP.sessionId, s.id), eq(GP.userId, uid)));
    await logEvent({ roomId: s.roomId, sessionId: s.id, actorId: uid, type: "player_returned", data: { seat: p.seat } });
    if (s.pausedAt && s.pauseReason === "absent") {
      const [still] = await db.select({ x: sql`1` }).from(GP).where(and(eq(GP.sessionId, s.id), isNotNull(GP.disconnectedAt)));
      if (!still) await resumeMatch(s.id, uid);
    }
    const x = await loadMatch(s.id);
    for (const o of x.players) if (o.p.userId !== uid) await notify({ userId: o.p.userId, type: "game_player_back", actorId: uid, entityType: "game_session", entityId: s.id, data: { game: x.slug } });
    schedule(s.id, 0);
    broadcastMatch(x);
  }
}

// ───────────────────────── المؤقتات وأدوار الذكاء الاصطناعي ─────────────────────────
const timers = new Map<string, NodeJS.Timeout>();
const running = new Set<string>();
/** طلب فحص وصل أثناء تنفيذ خطوة: تُعاد الخطوة فور انتهائها بالحالة الجديدة بدل مؤقت مبني على حالة قديمة */
const pending = new Set<string>();
/** خطة الذكاء الاصطناعي للدور الحالي في الألعاب بالأدوار: تُحسب مرة واحدة ثم تُنفذ بعد "وقت التفكير" */
const aiPlans = new Map<string, { seq: number; seat: number; level: AiLevel; d: AiAction | null }>();
export function clearTimer(id: string) { clearTimeout(timers.get(id)); timers.delete(id); }
function setTimer(id: string, delayMs: number) {
  clearTimer(id);
  const t = setTimeout(() => { timers.delete(id); void wake(id); }, Math.max(0, Math.min(delayMs, 2_147_000_000)));
  t.unref?.();
  timers.set(id, t);
}
/** إعادة فحص المباراة بعد أي تغيير في حالتها (حركة، انسحاب، عودة لاعب...) */
export function schedule(id: string, delayMs: number) {
  if (running.has(id)) { pending.add(id); return; }
  setTimer(id, delayMs);
}
async function wake(id: string) {
  if (running.has(id)) { pending.add(id); return; }
  running.add(id);
  pending.delete(id);
  try { await step(id); } catch (e) { console.error("match step failed", id, e); if (!pending.has(id)) setTimer(id, 5_000); }
  finally { running.delete(id); if (pending.delete(id)) setTimer(id, 0); }
}

async function step(id: string): Promise<void> {
  const x = await loadMatch(id).catch(() => null);
  if (!x || x.s.status !== "playing" || x.s.pausedAt) return;
  const now = Date.now();
  const state = x.s.state as unknown as BaseState;
  const wakeAt: number[] = [];

  // 1) ساعة الألعاب المؤقتة (انتهاء وقت السؤال، الكشف، نهاية السباق)
  const due = nextTickAt(x.slug, state);
  if (due !== null && due <= now) {
    const finished = await db.transaction(async (tx) => {
      const [row] = await tx.select().from(GS).where(eq(GS.id, id)).for("update");
      if (!row || row.status !== "playing" || row.pausedAt) return null;
      const next = tickState(x.slug, row.state as unknown as BaseState, Date.now());
      if (!next) return false;
      await tx.update(GS).set({ state: next as unknown as Record<string, unknown> }).where(eq(GS.id, id));
      const r = resultOf(x.slug, row.mode, next);
      if (r.done) await finishInTx(tx, row, x.slug, next, r);
      return r.done;
    });
    if (finished) await afterFinish(id);
    if (finished !== null) broadcastMatch(await loadMatch(id));
    if (!finished) schedule(id, 0);
    return;
  }
  if (due !== null) wakeAt.push(due);

  // 2) انتهاء مهلة عودة لاعب منقطع: تطبيق سياسة الغرفة المعلنة
  for (const p of x.players) {
    if (!p.p.disconnectedAt || !p.p.absentDeadline || p.p.controllerId) continue;
    if (p.p.absentDeadline.getTime() > now) { wakeAt.push(p.p.absentDeadline.getTime()); continue; }
    const a = await absenceFor(x.s);
    await db.update(GP).set({ absentDeadline: null }).where(and(eq(GP.sessionId, id), eq(GP.userId, p.p.userId)));
    if (a.policy === "forfeit") { await forfeitSeat(id, p.p.seat, "absent", null); return; }
    if (a.policy === "ai") {
      await db.update(GP).set({ aiTakeover: true }).where(and(eq(GP.sessionId, id), eq(GP.userId, p.p.userId)));
      await logEvent({ roomId: x.s.roomId, sessionId: id, type: "ai_takeover", data: { seat: p.p.seat } });
    } else {
      await pauseMatch(id, "absent", null);
      return;
    }
    broadcastMatch(await loadMatch(id));
    return schedule(id, 0);
  }

  // 3) مقاعد الذكاء الاصطناعي (الأصلية أو التي تولاها مكان لاعب غائب)
  const roomLevel = x.s.kind === "room" ? (await absenceFor(x.s)).aiLevel : "medium";
  const aiSeats: Array<[number, AiLevel]> = [
    ...Object.entries(x.s.aiSeats ?? {}).map(([s, l]) => [Number(s), (isAiLevel(l) ? l : "medium")] as [number, AiLevel]),
    ...x.players.filter((p) => p.p.aiTakeover && !p.p.controllerId).map((p) => [p.p.seat, roomLevel] as [number, AiLevel]),
  ];
  const party = !!metaFor(x.slug)?.simultaneous;
  for (const [seat, level] of aiSeats) {
    let d: AiAction | null;
    if (party) d = await decideAsync(x.slug, state, seat, level, `${id}:${(state as { idx?: number }).idx ?? 0}`);
    else {
      if (state.turn !== seat) continue;
      const plan = aiPlans.get(id);
      if (plan && plan.seq === x.s.moveSeq && plan.seat === seat && plan.level === level) d = plan.d;
      else {
        d = await decideAsync(x.slug, state, seat, level, `${id}:${x.s.moveSeq}`);
        aiPlans.set(id, { seq: x.s.moveSeq, seat, level, d });
      }
    }
    if (!d) continue;
    if (d.at > Date.now()) { wakeAt.push(d.at); continue; }
    try {
      await applyMove(id, { aiSeat: seat }, d.move, { seq: x.s.moveSeq });
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== "stale_move" && code !== "game_not_playing") console.error("ai move rejected", x.slug, seat, (e as Error).message);
    }
    return; // applyMove يعيد الجدولة
  }
  if (wakeAt.length && !pending.has(id)) setTimer(id, Math.min(...wakeAt) - Date.now());
}

/** بعد إعادة تشغيل الخادم: استئناف كل المباريات الجارية (المؤقتات في الذاكرة) */
export async function resumeMatches() {
  const rows = await db.select({ id: GS.id }).from(GS).where(and(eq(GS.status, "playing"), isNull(GS.pausedAt), gte(GS.createdAt, new Date(Date.now() - 7 * 86400_000)))).limit(1000);
  rows.forEach((r, i) => { if (!timers.has(r.id)) schedule(r.id, 500 + i * 50); });
  return rows.length;
}
/** مهمة دورية احتياطية: أي مباراة جارية بلا مؤقت تُفحص (تحمي من فقدان مؤقت أو خطأ عابر) */
export async function sweepMatches() {
  const rows = await db.select({ id: GS.id }).from(GS).where(and(eq(GS.status, "playing"), isNull(GS.pausedAt))).limit(1000);
  let n = 0;
  for (const r of rows) if (!timers.has(r.id) && !running.has(r.id)) { schedule(r.id, 0); n++; }
  const live = new Set(rows.map((r) => r.id));
  for (const k of aiPlans.keys()) if (!live.has(k)) aiPlans.delete(k);
  return n;
}
/** ألعاب يتابعها المستخدم مباشرة (مشاهدة) */
export async function activeSessionIds(uid: string) {
  const rows = await db.select({ id: GP.sessionId }).from(GP).innerJoin(GS, eq(GS.id, GP.sessionId)).where(and(or(eq(GP.userId, uid), eq(GP.controllerId, uid)), inArray(GS.status, ["waiting", "playing"])));
  return rows.map((r) => r.id);
}
