import type { FastifyInstance } from "fastify";
import { QUIZ_DIFFICULTIES, QUIZ_LANGS, type QuizOptions } from "../lib/quiz.js";
import { TIME_CONTROLS, type TimeControl } from "../lib/chess.js";
import { z } from "zod";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, optionalAuth, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { userCard, addXp, isBlockedEither } from "../lib/social.js";
import { emitToUser } from "../lib/realtime.js";
import { notify } from "../lib/notify.js";
import { applyTx } from "../lib/wallet.js";
import { requirePermission } from "../lib/rbac.js";
import { adminAudit as audit } from "../lib/audit.js";
import { defaultMode, hasEngine, isTurnBased, metaFor, seatRange, stateFor, type GameMode } from "../lib/game-engines.js";
import { AI_LEVELS } from "../lib/game-ai.js";
import { applyMove, broadcastMatch, createMatch, forfeitSeat, isParticipant, loadMatch, matchView, reclaimSeat, schedule, seatOf, startMatch, type SeatSpec } from "../lib/match.js";
import { statsFor } from "../lib/game-stats.js";
import { canWatchRoom } from "../lib/game-rooms.js";
import { awardAchievement } from "../lib/achievements.js";

const G = schema.games, GS = schema.gameSessions, GP = schema.gamePlayers, CP = schema.competitions, CE = schema.competitionEntries;
const zL = z.object({ ar: z.string().min(1).max(200), en: z.string().min(1).max(200), fr: z.string().min(1).max(200) });
const zLLong = z.object({ ar: z.string().min(1).max(4000), en: z.string().min(1).max(4000), fr: z.string().min(1).max(4000) });

/** هل المستخدم محظور من الألعاب بقرار إداري؟ */
export async function assertNotGameBanned(uid: string) {
  const [b] = await db.select().from(schema.gameBans).where(and(eq(schema.gameBans.userId, uid), or(isNull(schema.gameBans.until), gt(schema.gameBans.until, new Date()))));
  if (b) throw forbidden("game_banned", b.reason);
}

/**
 * ينشئ مباراة مع أصدقاء ويدعوهم (كل لعبة بقواعدها: ثنائي، فريقان 2 ضد 2 في الدومينو، أو جماعي في الاختبار وردّة الفعل).
 * voiceRoomId يربطها بغرفة صوتية ليتابعها الحاضرون كمشاهدين.
 */
/** خيارات الاختبار: تصنيف (slug) وصعوبة ولغة؛ كلها اختيارية */
const quizOpts = z.object({ category: z.string().regex(/^[a-z0-9_-]{1,40}$/).optional(), difficulty: z.enum(QUIZ_DIFFICULTIES).optional(), lang: z.enum(QUIZ_LANGS).optional() }).optional();

export async function createTurnSession(uid: string, slug: string, opponentId: string | string[], voiceRoomId: string | null = null, o: { mode?: GameMode; partnerId?: string; timeControl?: TimeControl; quiz?: QuizOptions } = {}) {
  if (!hasEngine(slug)) throw badRequest("not_multiplayer");
  const opponents = Array.isArray(opponentId) ? opponentId : [opponentId];
  const mode = o.mode ?? defaultMode(slug);
  if (!seatRange(slug, mode)) throw badRequest("invalid_mode");
  let seats: SeatSpec[];
  if (mode === "2v2") {
    if (!o.partnerId || opponents.length !== 2) throw badRequest("invalid_players");
    seats = [{ seat: 0, userId: uid, state: "joined" }, { seat: 1, userId: opponents[0], state: "invited" }, { seat: 2, userId: o.partnerId, state: "invited" }, { seat: 3, userId: opponents[1], state: "invited" }];
  } else seats = [{ seat: 0, userId: uid, state: "joined" }, ...opponents.map((id, i) => ({ seat: i + 1, userId: id, state: "invited" as const }))];
  const others = seats.filter((x) => x.seat !== 0).map((x) => x.userId!);
  if (others.includes(uid)) throw forbidden();
  for (const other of others) if (await isBlockedEither(uid, other)) throw forbidden();
  await assertNotGameBanned(uid);
  const s = await createMatch({ slug, hostId: uid, kind: voiceRoomId ? "voice" : "friend", mode, seats, voiceRoomId, start: false, timeControl: o.timeControl, quiz: o.quiz });
  for (const other of others) {
    await notify({ userId: other, type: "game_invite", actorId: uid, entityType: "game_session", entityId: s.id, data: { game: slug, voiceRoomId, mode } });
    emitToUser(other, "game:invite", { sessionId: s.id, game: slug, from: uid, voiceRoomId, mode });
  }
  return s;
}

/** هل المستخدم حاضر الآن في الغرفة الصوتية (شرط مشاهدة ألعابها)؟ */
async function presentInRoom(roomId: string, uid: string) {
  const [m] = await db.select({ role: schema.voiceRoomMembers.role }).from(schema.voiceRoomMembers)
    .where(and(eq(schema.voiceRoomMembers.roomId, roomId), eq(schema.voiceRoomMembers.userId, uid), isNotNull(schema.voiceRoomMembers.joinedAt), isNull(schema.voiceRoomMembers.leftAt)));
  return !!m && m.role !== "banned";
}

export { awardAchievement };

/** النتيجة الحية لكل مشارك تُحسب من البيانات الحقيقية فقط */
async function liveScores(c: typeof CP.$inferSelect) {
  const base = sql`FROM competition_entries e WHERE e.competition_id = ${c.id} AND NOT e.disqualified`;
  let q;
  switch (c.metric) {
    case "post_likes": // إعجابات المنشور المشارك خلال فترة المسابقة (بدون إعجاب صاحبه)
      q = sql`SELECT e.user_id, (SELECT count(*) FROM reactions r WHERE r.target_type = 'post' AND r.target_id = e.post_id AND r.user_id <> e.user_id AND r.created_at BETWEEN ${c.startsAt} AND ${c.endsAt})::bigint AS score ${base}`; break;
    case "gifts_received":
      q = sql`SELECT e.user_id, COALESCE((SELECT sum(g.coins_spent) FROM gift_transactions g WHERE g.receiver_id = e.user_id AND g.created_at BETWEEN ${c.startsAt} AND ${c.endsAt}), 0)::bigint AS score ${base}`; break;
    case "game_score":
      q = sql`SELECT e.user_id, COALESCE((SELECT max(s.score) FROM game_scores s JOIN games gm ON gm.id = s.game_id WHERE gm.slug = ${c.gameSlug} AND s.user_id = e.user_id AND NOT s.flagged AND s.created_at BETWEEN ${c.startsAt} AND ${c.endsAt}), 0)::bigint AS score ${base}`; break;
    case "hashtag_posts":
      q = sql`SELECT e.user_id, (SELECT count(*) FROM posts p JOIN post_hashtags ph ON ph.post_id = p.id JOIN hashtags h ON h.id = ph.hashtag_id WHERE h.tag = ${c.hashtag} AND p.author_id = e.user_id AND p.status = 'published' AND p.created_at BETWEEN ${c.startsAt} AND ${c.endsAt})::bigint AS score ${base}`; break;
    default: throw badRequest("unknown_metric");
  }
  const rows = (await db.execute(sql`SELECT x.user_id AS "userId", x.score::text AS score FROM (${q}) x ORDER BY x.score DESC, x.user_id LIMIT 500`)).rows as Array<{ userId: string; score: string }>;
  return rows.map((r) => ({ userId: r.userId, score: Number(r.score) }));
}

/** إنهاء المسابقة: ترتيب نهائي + مكافآت XP وعملات ترويجية (غير قابلة للتحويل لماس) — آمن ضد التكرار */
export async function finalizeCompetition(id: string) {
  const [c] = await db.select().from(CP).where(eq(CP.id, id));
  if (!c || c.status === "finalized" || c.status === "cancelled" || c.endsAt > new Date()) return null;
  const scores = await liveScores(c);
  await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(CP).where(eq(CP.id, id)).for("update");
    if (locked.status === "finalized") return;
    for (const [i, s] of scores.entries()) await tx.update(CE).set({ score: s.score, rank: i + 1 }).where(and(eq(CE.competitionId, id), eq(CE.userId, s.userId)));
    const winners = scores.filter((s) => s.score > 0).slice(0, 3);
    for (const [i, w] of winners.entries()) {
      const factor = [1, 0.5, 0.25][i];
      if (c.rewardXp) await addXp(w.userId, Math.floor(c.rewardXp * factor), "competition", c.id, tx);
      const coins = Math.floor(c.rewardCoins * factor);
      if (coins > 0) await applyTx(tx, { userId: w.userId, currency: "promo_coins", amount: coins, type: "reward", refType: "competition", refId: c.id, idempotencyKey: `competition:${c.id}`, allowFrozen: true });
    }
    await tx.update(CP).set({ status: "finalized" }).where(eq(CP.id, id));
  });
  for (const [i, w] of scores.filter((s) => s.score > 0).slice(0, 3).entries()) {
    await notify({ userId: w.userId, type: "competition", entityType: "competition", entityId: id, data: { rank: i + 1 } });
    if (i === 0) await awardAchievement(w.userId, "competition_winner");
  }
  return scores;
}

export default async function gameRoutes(app: FastifyInstance) {
  // ── الألعاب ──
  /** قائمة الألعاب مع قدرات كل لعبة (الأنماط، المقاعد، الذكاء الاصطناعي) وإعدادات الإدارة المفعّلة، ليبني العميل واجهته منها */
  app.get("/games", async () => {
    const rows = await db.select().from(G).where(eq(G.active, true)).orderBy(G.slug);
    return {
      items: rows.map((g) => {
        const meta = metaFor(g.slug);
        const st = (g.settings ?? {}) as { aiEnabled?: boolean; aiLevels?: string[]; matchmaking?: boolean; rooms?: boolean; chat?: boolean; voice?: boolean; gifts?: boolean };
        return {
          ...g,
          meta: meta ? { modes: meta.modes, seats: Object.fromEntries(meta.modes.map((m) => [m, seatRange(g.slug, m)])), defaultMode: defaultMode(g.slug), simultaneous: meta.simultaneous, ai: meta.ai, solo: meta.solo } : null,
          features: meta ? {
            ai: meta.ai && st.aiEnabled !== false, aiLevels: st.aiLevels ?? [...AI_LEVELS], matchmaking: st.matchmaking !== false, rooms: st.rooms !== false,
            chat: st.chat !== false, voice: st.voice !== false, gifts: st.gifts !== false, solo: meta.solo,
          } : null,
        };
      }),
    };
  });

  /** لعبة فردية بنقاط: الخادم يسجل وقت البداية، والمدة تُحسب على الخادم */
  app.post("/games/:slug/play", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const { slug } = parse(z.object({ slug: z.string().max(48) }), req.params);
    const [g] = await db.select().from(G).where(and(eq(G.slug, slug), eq(G.active, true)));
    if (!g || isTurnBased(slug)) throw notFound("game_not_found");
    const [s] = await db.insert(GS).values({ gameId: g.id, hostId: me(req).id, status: "playing", startedAt: new Date() }).returning();
    await db.insert(GP).values({ sessionId: s.id, userId: me(req).id, seat: 0, state: "joined" });
    return { sessionId: s.id, startedAt: s.startedAt };
  });
  app.post("/game-sessions/:id/finish", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { score } = parse(z.object({ score: z.number().int().min(0).max(10_000_000) }), req.body);
    const uid = me(req).id;
    const r = await db.transaction(async (tx) => {
      // انتقال ذري playing→finished يمنع إعادة الإرسال
      const [s] = await tx.update(GS).set({ status: "finished", finishedAt: new Date(), state: { score } }).where(and(eq(GS.id, id), eq(GS.hostId, uid), eq(GS.status, "playing"))).returning();
      if (!s) throw conflict("session_not_playing");
      const [g] = await tx.select().from(G).where(eq(G.id, s.gameId));
      const durationMs = s.finishedAt!.getTime() - s.startedAt!.getTime();
      const tooFast = durationMs < 3000 && score > 0;
      const tooHigh = score > Math.ceil((durationMs / 1000) * g.maxScorePerSecond);
      const flagged = tooFast || tooHigh;
      const [row] = await tx.insert(schema.gameScores).values({ gameId: g.id, userId: uid, score, durationMs, flagged }).returning();
      await tx.update(GP).set({ score }).where(and(eq(GP.sessionId, id), eq(GP.userId, uid)));
      if (!flagged) await addXp(uid, Math.min(50, 5 + Math.floor(score / 100)), "game", s.id, tx);
      return { score: row, flagged };
    });
    if (r.flagged) await db.insert(schema.reports).values({ reporterId: null, targetType: "user", targetId: uid, reason: "cheating", details: `anti-cheat: game score ${score} in session ${id}` });
    else await awardAchievement(uid, "first_game");
    return { score: r.score.score, durationMs: r.score.durationMs, accepted: !r.flagged };
  });

  /** مباراة مع أصدقاء — الحالة والقواعد على الخادم */
  app.post("/games/:slug/sessions", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "10 minutes" } } }, async (req) => {
    const { slug } = parse(z.object({ slug: z.string().max(48) }), req.params);
    const b = parse(z.object({
      opponentId: z.string().uuid().optional(), opponentIds: z.array(z.string().uuid()).min(1).max(7).optional(),
      partnerId: z.string().uuid().optional(), mode: z.enum(["1v1", "2v2", "ffa"]).optional(), timeControl: z.enum(TIME_CONTROLS).optional(), quiz: quizOpts,
    }).refine((v) => v.opponentId || v.opponentIds, "opponent_required"), req.body);
    return { session: await createTurnSession(me(req).id, slug, b.opponentIds ?? [b.opponentId!], null, { mode: b.mode, partnerId: b.partnerId, timeControl: b.timeControl, quiz: b.quiz }) };
  });
  /** اللعب ضد الذكاء الاصطناعي (4 مستويات). النتيجة تُحفظ منفصلة عن التصنيف */
  app.post("/games/:slug/ai", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "10 minutes" } } }, async (req) => {
    const { slug } = parse(z.object({ slug: z.string().max(48) }), req.params);
    const b = parse(z.object({ level: z.enum(AI_LEVELS).default("medium"), mode: z.enum(["1v1", "2v2", "ffa"]).optional(), aiCount: z.number().int().min(1).max(7).default(1), timeControl: z.enum(TIME_CONTROLS).optional(), quiz: quizOpts }), req.body ?? {});
    const meta = metaFor(slug);
    if (!meta?.ai) throw notFound("game_not_found");
    const [gRow] = await db.select({ settings: G.settings }).from(G).where(eq(G.slug, slug));
    const gs = (gRow?.settings ?? {}) as { aiEnabled?: boolean; aiLevels?: string[] };
    if (gs.aiEnabled === false) throw badRequest("ai_disabled");
    if (gs.aiLevels && !gs.aiLevels.includes(b.level)) throw badRequest("ai_level_disabled");
    await assertNotGameBanned(me(req).id);
    const mode = b.mode ?? defaultMode(slug);
    const range = seatRange(slug, mode);
    if (!range) throw badRequest("invalid_mode");
    const n = mode === "ffa" ? Math.min(range[1], 1 + b.aiCount) : range[0];
    const seats: SeatSpec[] = [...Array(n).keys()].map((seat) => (seat === 0 ? { seat, userId: me(req).id } : { seat, ai: b.level }));
    const s = await createMatch({ slug, hostId: me(req).id, kind: "ai", mode, seats, start: true, timeControl: b.timeControl, quiz: b.quiz });
    const x = await loadMatch(s.id);
    return { session: matchView(x, 0) };
  });
  /** لعب فردي بمحرك الخادم (الاختبار وردّة الفعل): الوقت والنقاط تُحسب على الخادم */
  app.post("/games/:slug/solo", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const { slug } = parse(z.object({ slug: z.string().max(48) }), req.params);
    if (!metaFor(slug)?.solo) throw notFound("game_not_found");
    const b = parse(z.object({ quiz: quizOpts }), req.body ?? {});
    await assertNotGameBanned(me(req).id);
    const s = await createMatch({ slug, hostId: me(req).id, kind: "solo", mode: "ffa", seats: [{ seat: 0, userId: me(req).id }], start: true, quiz: b.quiz });
    return { session: matchView(await loadMatch(s.id), 0) };
  });
  app.get("/game-sessions/:id", { preHandler: requireAuth }, async (req) => {
    const x = await loadMatch(parse(idParam, req.params).id);
    const uid = me(req).id;
    const seat = seatOf(x, uid);
    if (seat !== null) return matchView(x, seat);
    if (isParticipant(x, uid)) return matchView(x, null);
    if (x.s.voiceRoomId && (await presentInRoom(x.s.voiceRoomId, uid))) return matchView(x, null);
    if (x.s.roomId && (await canWatchRoom(x.s.roomId, uid))) return matchView(x, null);
    throw forbidden();
  });
  /** سجل حركات المباراة (للاعبين والمشاهدين المسموح لهم) */
  app.get("/game-sessions/:id/moves", { preHandler: requireAuth }, async (req) => {
    const x = await loadMatch(parse(idParam, req.params).id);
    const uid = me(req).id;
    const allowed = isParticipant(x, uid) || (x.s.voiceRoomId && (await presentInRoom(x.s.voiceRoomId, uid))) || (x.s.roomId && (await canWatchRoom(x.s.roomId, uid)));
    if (!allowed) throw forbidden();
    // حركات الدومينو تكشف القطع؛ نعرضها بعد انتهاء المباراة فقط
    if (x.slug === "domino" && x.s.status === "playing") return { items: [], hidden: true };
    const rows = await db.select().from(schema.gameMoves).where(eq(schema.gameMoves.sessionId, x.s.id)).orderBy(asc(schema.gameMoves.seq)).limit(1000);
    return { items: x.slug === "quiz" && x.s.status === "playing" ? rows.map((r) => ({ ...r, move: {} })) : rows };
  });
  app.post("/game-sessions/:id/accept", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const x = await loadMatch(id);
    const mine = x.players.find((p) => p.p.userId === uid);
    if (!mine) throw forbidden();
    if (x.s.status !== "waiting" || mine.p.state !== "invited") throw conflict("invalid_state");
    await assertNotGameBanned(uid);
    await db.update(GP).set({ state: "joined" }).where(and(eq(GP.sessionId, id), eq(GP.userId, uid)));
    if (await startMatch(id)) {
      schedule(id, 0);
      for (const p of x.players) if (p.p.userId !== uid) await notify({ userId: p.p.userId, type: "game_match_started", actorId: uid, entityType: "game_session", entityId: id, data: { game: x.slug } });
    }
    const y = await loadMatch(id);
    broadcastMatch(y);
    return { session: matchView(y, mine.p.seat) };
  });
  const zMove = z.object({
    cell: z.number().int().optional(), column: z.number().int().optional(),
    from: z.string().regex(/^[a-h][1-8]$/).optional(), to: z.string().regex(/^[a-h][1-8]$/).optional(), promotion: z.enum(["q", "r", "b", "n"]).optional(),
    action: z.enum(["play", "draw", "pass", "answer", "submit", "roll", "move"]).optional(), token: z.number().int().min(0).max(3).optional(), tile: z.array(z.number().int().min(0).max(6)).length(2).optional(), side: z.enum(["left", "right"]).optional(),
    choice: z.number().int().min(0).max(3).optional(), rounds: z.array(z.number().int().min(0).max(5000)).max(10).optional(),
    clientMoveId: z.string().min(6).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(), seq: z.number().int().min(0).optional(),
  });
  app.post("/game-sessions/:id/move", { preHandler: requireVerified, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { clientMoveId, seq, ...move } = parse(zMove, req.body);
    const uid = me(req).id;
    const y = await applyMove(id, { userId: uid }, move, { clientMoveId, seq });
    return { session: matchView(y, seatOf(y, uid)) };
  });
  app.post("/game-sessions/:id/resign", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const x = await loadMatch(id);
    const mine = x.players.find((p) => p.p.userId === uid);
    if (!mine) throw forbidden();
    if (!["waiting", "playing"].includes(x.s.status)) throw conflict("invalid_state");
    const y = await forfeitSeat(id, mine.p.seat, "resign", uid);
    return { session: matchView(y, mine.p.seat) };
  });
  /** اللاعب الأصلي يستعيد مقعده من البديل أو من الذكاء الاصطناعي بعد عودته */
  app.post("/game-sessions/:id/reclaim", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const y = await reclaimSeat(id, me(req).id);
    return { session: matchView(y, seatOf(y, me(req).id)) };
  });
  app.get("/game-sessions", { preHandler: requireAuth }, async (req) => {
    const { status } = parse(z.object({ status: z.enum(["active", "finished"]).optional() }), req.query);
    const rows = await db.select({ s: GS, slug: G.slug, seat: GP.seat, result: GP.result }).from(GP).innerJoin(GS, eq(GS.id, GP.sessionId)).innerJoin(G, eq(G.id, GS.gameId))
      .where(and(eq(GP.userId, me(req).id), status === "active" ? inArray(GS.status, ["waiting", "playing"]) : status === "finished" ? eq(GS.status, "finished") : undefined))
      .orderBy(desc(GS.createdAt)).limit(50);
    return { items: rows.map((r) => ({ ...r.s, state: stateFor(r.slug, r.s.state, r.seat), game: r.slug, mySeat: r.seat, myResult: r.result })) };
  });
  /** إحصائيات اللاعب لكل لعبة وإجمالية (مباريات، فوز، خسارة، تعادل، نقاط، سلاسل، وقت اللعب، التصنيف) */
  app.get("/me/game-stats", { preHandler: requireAuth }, async (req) => statsFor(me(req).id));
  app.get("/users/:id/game-stats", { preHandler: requireAuth }, async (req) => statsFor(parse(idParam, req.params).id));

  // ── لوحات الصدارة ──
  app.get("/leaderboards", { preHandler: optionalAuth }, async (req) => {
    const q = parse(z.object({ type: z.enum(["xp", "game", "rating", "wins", "points", "gifts_received", "gifts_sent"]).default("xp"), game: z.string().max(48).optional(), period: z.enum(["day", "week", "month", "all"]).default("week") }), req.query);
    const since = q.period === "all" ? new Date(0) : new Date(Date.now() - { day: 1, week: 7, month: 30 }[q.period] * 86400_000);
    let rows;
    if (q.type === "xp") rows = q.period === "all"
      ? await db.execute(sql`SELECT id AS "userId", xp::bigint AS value FROM users WHERE status = 'active' AND xp > 0 ORDER BY xp DESC LIMIT 100`)
      : await db.execute(sql`SELECT user_id AS "userId", sum(amount)::bigint AS value FROM xp_events WHERE created_at >= ${since} GROUP BY user_id HAVING sum(amount) > 0 ORDER BY value DESC LIMIT 100`);
    else if (q.type === "game") {
      if (!q.game) throw badRequest("game_required");
      rows = await db.execute(sql`SELECT s.user_id AS "userId", max(s.score)::bigint AS value FROM game_scores s JOIN games g ON g.id = s.game_id WHERE g.slug = ${q.game} AND NOT s.flagged AND s.created_at >= ${since} GROUP BY s.user_id ORDER BY value DESC LIMIT 100`);
    } else if (q.type === "rating" || q.type === "wins" || q.type === "points") {
      // تصنيف المباريات بين البشر فقط (مباريات الذكاء الاصطناعي لا تدخل)
      const col = sql.raw({ rating: "st.rating", wins: "st.wins", points: "st.points" }[q.type]);
      const agg = sql.raw({ rating: "max(st.rating)", wins: "sum(st.wins)", points: "sum(st.points)" }[q.type]);
      const recent = q.period === "all" ? sql`` : sql`AND st.last_played_at >= ${since}`;
      rows = q.game
        ? await db.execute(sql`SELECT st.user_id AS "userId", ${col}::bigint AS value FROM game_stats st JOIN games g ON g.id = st.game_id
            WHERE st.matches > 0 AND g.slug = ${q.game} ${recent} ORDER BY value DESC, st.updated_at ASC LIMIT 100`)
        : await db.execute(sql`SELECT st.user_id AS "userId", ${agg}::bigint AS value FROM game_stats st WHERE st.matches > 0 ${recent} GROUP BY st.user_id ORDER BY value DESC LIMIT 100`);
    } else {
      const col = q.type === "gifts_received" ? sql.raw("receiver_id") : sql.raw("sender_id");
      rows = await db.execute(sql`SELECT ${col} AS "userId", sum(coins_spent)::bigint AS value FROM gift_transactions WHERE created_at >= ${since} GROUP BY ${col} ORDER BY value DESC LIMIT 100`);
    }
    const list = rows.rows as Array<{ userId: string; value: string }>;
    const users = list.length ? await db.select(userCard).from(schema.users).where(and(inArray(schema.users.id, list.map((r) => r.userId)), eq(schema.users.status, "active"))) : [];
    const map = new Map(users.map((u) => [u.id, u]));
    return { items: list.filter((r) => map.has(r.userId)).map((r, i) => ({ rank: i + 1, user: map.get(r.userId), value: Number(r.value) })) };
  });

  // ── الإنجازات و XP ──
  app.get("/achievements", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({ a: schema.achievements, earnedAt: schema.userAchievements.earnedAt }).from(schema.achievements)
      .leftJoin(schema.userAchievements, and(eq(schema.userAchievements.achievementId, schema.achievements.id), eq(schema.userAchievements.userId, me(req).id))).orderBy(schema.achievements.slug);
    return { items: rows.map((r) => ({ ...r.a, earnedAt: r.earnedAt })) };
  });
  app.get("/me/xp", { preHandler: requireAuth }, async (req) => {
    const [u] = await db.select({ xp: schema.users.xp, level: schema.users.level }).from(schema.users).where(eq(schema.users.id, me(req).id));
    const nextLevelXp = u.level * u.level * 100;
    const history = await db.select().from(schema.xpEvents).where(eq(schema.xpEvents.userId, me(req).id)).orderBy(desc(schema.xpEvents.createdAt)).limit(50);
    return { ...u, nextLevelXp, history };
  });

  // ── المسابقات ──
  app.get("/competitions", { preHandler: optionalAuth }, async (req) => {
    const { status } = parse(z.object({ status: z.enum(["scheduled", "running", "finalized"]).optional() }), req.query);
    const now = new Date();
    const rows = await db.select().from(CP).where(status ? eq(CP.status, status) : sql`${CP.status} <> 'cancelled'`).orderBy(desc(CP.startsAt)).limit(100);
    return { items: rows.map((c) => ({ ...c, phase: c.status === "finalized" ? "ended" : now < c.startsAt ? "upcoming" : now > c.endsAt ? "ending" : "live" })) };
  });
  app.get("/competitions/:id", { preHandler: optionalAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [c] = await db.select().from(CP).where(eq(CP.id, id));
    if (!c || c.status === "cancelled") throw notFound();
    const board = c.status === "finalized"
      ? (await db.select({ userId: CE.userId, score: CE.score, rank: CE.rank }).from(CE).where(and(eq(CE.competitionId, id), eq(CE.disqualified, false))).orderBy(asc(CE.rank)).limit(100)).map((r) => ({ userId: r.userId, score: Number(r.score) }))
      : (await liveScores(c)).slice(0, 100);
    const users = board.length ? await db.select(userCard).from(schema.users).where(inArray(schema.users.id, board.map((b) => b.userId))) : [];
    const map = new Map(users.map((u) => [u.id, u]));
    const joined = req.user ? (await db.select().from(CE).where(and(eq(CE.competitionId, id), eq(CE.userId, req.user.id))))[0] ?? null : null;
    return { competition: c, leaderboard: board.map((b, i) => ({ rank: i + 1, score: b.score, user: map.get(b.userId) })), myEntry: joined };
  });
  app.post("/competitions/:id/join", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { postId } = parse(z.object({ postId: z.string().uuid().optional() }), req.body ?? {});
    const [c] = await db.select().from(CP).where(eq(CP.id, id));
    if (!c || c.status === "cancelled" || c.status === "finalized" || c.endsAt < new Date()) throw badRequest("competition_closed");
    if (c.metric === "post_likes") {
      if (!postId) throw badRequest("post_required");
      const [p] = await db.select().from(schema.posts).where(and(eq(schema.posts.id, postId), eq(schema.posts.authorId, me(req).id), eq(schema.posts.status, "published"), eq(schema.posts.visibility, "public")));
      if (!p) throw badRequest("invalid_post");
    }
    await db.insert(CE).values({ competitionId: id, userId: me(req).id, postId: postId ?? null }).onConflictDoNothing();
    return { ok: true };
  });
  // إدارة المسابقات (لوحة الإدارة)
  const zComp = z.object({ title: zL, description: zLLong, period: z.enum(["daily", "weekly", "monthly", "global", "custom"]), metric: z.enum(["post_likes", "gifts_received", "game_score", "hashtag_posts"]), hashtag: z.string().max(100).optional(), gameSlug: z.string().max(48).optional(), rules: z.string().min(10).max(8000), prize: z.string().min(2).max(500), rewardXp: z.number().int().min(0).max(100000).default(0), rewardCoins: z.number().int().min(0).max(1_000_000).default(0), startsAt: z.string().datetime(), endsAt: z.string().datetime() });
  app.post("/admin/competitions", { preHandler: requirePermission("competitions.manage") }, async (req) => {
    const b = parse(zComp.refine((v) => new Date(v.endsAt) > new Date(v.startsAt), "dates").refine((v) => v.metric !== "hashtag_posts" || v.hashtag, "hashtag").refine((v) => v.metric !== "game_score" || v.gameSlug, "game"), req.body);
    const [c] = await db.insert(CP).values({ ...b, hashtag: b.hashtag?.toLowerCase().replace(/^#/, ""), startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt), status: new Date(b.startsAt) <= new Date() ? "running" : "scheduled", createdBy: me(req).id }).returning();
    await audit(req, "competition.create", "competition", c.id, { title: b.title.en });
    return { competition: c };
  });
  app.post("/admin/competitions/:id/:action", { preHandler: requirePermission("competitions.manage") }, async (req) => {
    const { id, action } = parse(z.object({ id: z.string().uuid(), action: z.enum(["cancel", "finalize"]) }), req.params);
    if (action === "cancel") await db.update(CP).set({ status: "cancelled" }).where(and(eq(CP.id, id), sql`${CP.status} <> 'finalized'`));
    else { const r = await finalizeCompetition(id); if (!r) throw badRequest("cannot_finalize_yet"); }
    await audit(req, `competition.${action}`, "competition", id);
    return { ok: true };
  });
  app.post("/admin/competitions/:id/disqualify/:userId", { preHandler: requirePermission("competitions.manage") }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const { reason } = parse(z.object({ reason: z.string().min(3).max(500) }), req.body);
    await db.update(CE).set({ disqualified: true }).where(and(eq(CE.competitionId, id), eq(CE.userId, userId)));
    await audit(req, "competition.disqualify", "user", userId, { competitionId: id, reason });
    return { ok: true };
  });

  // ── الملصقات ──
  const SP = schema.stickerPacks, ST = schema.stickers;
  app.get("/sticker-packs", { preHandler: optionalAuth }, async (req) => {
    const packs = await db.select().from(SP).where(eq(SP.status, "published")).orderBy(asc(SP.sort), desc(SP.createdAt));
    const owned = req.user ? new Set((await db.select({ id: schema.userStickerPacks.packId }).from(schema.userStickerPacks).where(eq(schema.userStickerPacks.userId, req.user.id))).map((r) => r.id)) : new Set<string>();
    return { items: packs.map((p) => ({ ...p, owned: owned.has(p.id) || (!p.isPremium && p.priceCoins === 0) })) };
  });
  app.get("/sticker-packs/:id", { preHandler: optionalAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [p] = await db.select().from(SP).where(eq(SP.id, id));
    if (!p || (p.status !== "published" && p.creatorId !== req.user?.id)) throw notFound();
    return { pack: p, stickers: await db.select().from(ST).where(eq(ST.packId, id)).orderBy(asc(ST.position)) };
  });
  app.post("/sticker-packs/:id/acquire", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { idempotencyKey } = parse(z.object({ idempotencyKey: z.string().min(8).max(100) }), req.body);
    const uid = me(req).id;
    return db.transaction(async (tx) => {
      const [p] = await tx.select().from(SP).where(and(eq(SP.id, id), eq(SP.status, "published")));
      if (!p) throw notFound();
      const [has] = await tx.select().from(schema.userStickerPacks).where(and(eq(schema.userStickerPacks.userId, uid), eq(schema.userStickerPacks.packId, id)));
      if (has) return { owned: true, charged: 0 };
      if (p.priceCoins > 0) await applyTx(tx, { userId: uid, currency: "coins", amount: -p.priceCoins, type: "sticker_purchase", refType: "sticker_pack", refId: id, idempotencyKey });
      await tx.insert(schema.userStickerPacks).values({ userId: uid, packId: id }).onConflictDoNothing();
      return { owned: true, charged: p.priceCoins };
    });
  });
  app.get("/me/stickers", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const packs = await db.execute(sql`SELECT p.* FROM sticker_packs p WHERE p.status = 'published' AND ((NOT p.is_premium AND p.price_coins = 0) OR p.id IN (SELECT pack_id FROM user_sticker_packs WHERE user_id = ${uid})) ORDER BY p.sort`);
    const recent = await db.select({ s: ST, u: schema.stickerUsage }).from(schema.stickerUsage).innerJoin(ST, eq(ST.id, schema.stickerUsage.stickerId)).where(eq(schema.stickerUsage.userId, uid)).orderBy(desc(schema.stickerUsage.lastUsedAt)).limit(30);
    // عناصر كل حزمة متاحة للمستخدم، ليعرضها منتقي الملصقات في المحادثة دون طلب لكل حزمة
    const packIds = (packs.rows as Array<{ id: string }>).map((p) => p.id);
    const items = packIds.length ? await db.select().from(ST).where(inArray(ST.packId, packIds)).orderBy(asc(ST.position)) : [];
    return { packs: (packs.rows as Array<{ id: string }>).map((p) => ({ ...p, stickers: items.filter((s) => s.packId === p.id) })), recent: recent.map((r) => r.s), favorites: recent.filter((r) => r.u.favorite).map((r) => r.s) };
  });
  /** يتحقق أن المستخدم يملك الملصق — يُستخدم من الرسائل والتعليقات والقصص */
  app.post("/stickers/:id/use", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { favorite } = parse(z.object({ favorite: z.boolean().optional() }), req.body ?? {});
    const uid = me(req).id;
    const [s] = await db.select({ s: ST, p: SP }).from(ST).innerJoin(SP, eq(SP.id, ST.packId)).where(eq(ST.id, id));
    if (!s || s.p.status !== "published") throw notFound();
    if (s.p.isPremium || s.p.priceCoins > 0) {
      const [own] = await db.select().from(schema.userStickerPacks).where(and(eq(schema.userStickerPacks.userId, uid), eq(schema.userStickerPacks.packId, s.p.id)));
      if (!own) throw forbidden("sticker_not_owned");
    }
    await db.insert(schema.stickerUsage).values({ userId: uid, stickerId: id, uses: favorite === undefined ? 1 : 0, favorite: favorite ?? false })
      .onConflictDoUpdate({ target: [schema.stickerUsage.userId, schema.stickerUsage.stickerId], set: favorite === undefined ? { uses: sql`${schema.stickerUsage.uses} + 1`, lastUsedAt: new Date() } : { favorite } });
    return { ok: true, sticker: s.s };
  });
  // حزم ملصقات المبدعين: تُرفع كمسودة وتراجعها الإدارة
  app.post("/sticker-packs", { preHandler: requireVerified, config: { rateLimit: { max: 5, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({ slug: z.string().regex(/^[a-z0-9-]{3,48}$/), name: zL, mediaIds: z.array(z.object({ mediaId: z.string().uuid(), emoji: z.string().max(16).optional() })).min(1).max(60), isAnimated: z.boolean().default(false) }), req.body);
    const media = await db.select().from(schema.media).where(and(inArray(schema.media.id, b.mediaIds.map((m) => m.mediaId)), eq(schema.media.ownerId, me(req).id), eq(schema.media.status, "ready")));
    if (media.length !== new Set(b.mediaIds.map((m) => m.mediaId)).size) throw badRequest("invalid_media");
    const { mediaView } = await import("./media.js");
    const byId = new Map(media.map((m) => [m.id, m]));
    const pack = await db.transaction(async (tx) => {
      const [p] = await tx.insert(SP).values({ slug: b.slug, name: b.name, creatorId: me(req).id, isAnimated: b.isAnimated, status: "pending" }).returning();
      await tx.insert(ST).values(b.mediaIds.map((m, i) => ({ packId: p.id, url: mediaView(byId.get(m.mediaId)!).urls.md ?? Object.values(mediaView(byId.get(m.mediaId)!).urls)[0], emoji: m.emoji, position: i })));
      return p;
    }).catch((e) => { if ((e as { code?: string }).code === "23505") throw conflict("slug_taken"); throw e; });
    return { pack };
  });
}
