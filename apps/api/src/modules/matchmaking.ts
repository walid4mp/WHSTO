/**
 * المطابقة العشوائية (خصم بمستوى قريب، تتسع نافذة التصنيف مع الانتظار) وإدارة الألعاب في لوحة الإدارة.
 */
import { DEFAULT_TIME_CONTROL } from "../lib/chess.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { isBlockedEither, userCard } from "../lib/social.js";
import { emitToUser, isOnline } from "../lib/realtime.js";
import { requirePermission } from "../lib/rbac.js";
import { adminAudit as audit } from "../lib/audit.js";
import { hasEngine, seatRange, defaultMode, type GameMode } from "../lib/game-engines.js";
import { AI_LEVELS } from "../lib/game-ai.js";
import { createMatch, loadMatch, broadcastMatch, forfeitSeat, schedule, type SeatSpec } from "../lib/match.js";
import { LOCKABLE, closeRoom, presenceRooms, presentUsers, pushRoom, settingsOf, snapshot, type AdminLocks, type RoomSettings } from "../lib/game-rooms.js";
import { assertNotGameBanned } from "./games.js";

const MM = schema.matchmakingTickets, G = schema.games, GS = schema.gameSessions;
export const TICKET_TTL_MS = 5 * 60_000;

/** إعدادات اللعبة من لوحة الإدارة */
export const zGameSettings = z.object({
  aiEnabled: z.boolean().optional(), aiLevels: z.array(z.enum(AI_LEVELS)).min(1).optional(), matchmaking: z.boolean().optional(), rooms: z.boolean().optional(),
  chat: z.boolean().optional(), voice: z.boolean().optional(), gifts: z.boolean().optional(), reconnectSec: z.number().int().min(15).max(600).optional(),
});
export async function gameSettings(slug: string) {
  const [g] = await db.select().from(G).where(eq(G.slug, slug));
  return { game: g ?? null, settings: (g?.settings ?? {}) as z.infer<typeof zGameSettings> };
}

/** نافذة التصنيف المسموحة: 100 نقطة وتتسع 10 نقاط كل ثانية انتظار حتى 800 */
const windowOf = (t: typeof MM.$inferSelect, now: number) => Math.min(800, 100 + Math.floor((now - t.createdAt.getTime()) / 1000) * 10);

/** محاولة تكوين مباراة من التذاكر المنتظرة لهذه اللعبة والنمط (مقفلة على مستوى قاعدة البيانات ضد التكرار) */
export async function tryMatch(gameId: string, slug: string, mode: GameMode) {
  const made = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`mm:${gameId}:${mode}`}))`);
    const all = await tx.select().from(MM).where(and(eq(MM.gameId, gameId), eq(MM.mode, mode), eq(MM.status, "searching"))).orderBy(asc(MM.createdAt)).for("update");
    const now = Date.now();
    const live = all.filter((t) => isOnline(t.userId) && now - t.createdAt.getTime() < TICKET_TTL_MS);
    let group: Array<typeof MM.$inferSelect> | null = null;
    let teams: string[][] | null = null;
    if (mode === "2v2") {
      // زوج متبادل (كل منهما اختار الآخر) يبقى في الفريق نفسه
      const byUser = new Map(live.map((t) => [t.userId, t]));
      const units: Array<typeof live> = [];
      const used = new Set<string>();
      for (const t of live) {
        if (used.has(t.userId)) continue;
        const mate = t.partnerId ? byUser.get(t.partnerId) : undefined;
        if (t.partnerId && !(mate && mate.partnerId === t.userId)) continue; // ينتظر شريكه
        used.add(t.userId);
        if (mate) { used.add(mate.userId); units.push([t, mate]); } else units.push([t]);
      }
      const tm: Array<typeof live> = [[], []];
      for (const u of units) {
        const i = u.length === 2 ? tm.findIndex((x) => x.length === 0) : tm.findIndex((x) => x.length < 2);
        if (i < 0) continue;
        const avg = (xs: typeof live) => xs.reduce((a, x) => a + x.rating, 0) / xs.length;
        const other = tm[1 - i];
        if (other.length && Math.abs(avg(u) - avg(other)) > Math.max(...[...u, ...other].map((x) => windowOf(x, now)))) continue;
        tm[i].push(...u);
        if (tm[0].length === 2 && tm[1].length === 2) break;
      }
      if (tm[0].length === 2 && tm[1].length === 2) { group = [...tm[0], ...tm[1]]; teams = tm.map((x) => x.map((t) => t.userId)); }
    } else {
      for (let i = 0; i < live.length && !group; i++) for (let j = i + 1; j < live.length && !group; j++) {
        const a = live[i], b = live[j];
        if (a.userId === b.userId || Math.abs(a.rating - b.rating) > Math.max(windowOf(a, now), windowOf(b, now))) continue;
        if (await isBlockedEither(a.userId, b.userId, tx)) continue;
        group = [a, b];
      }
    }
    if (!group) return null;
    const seats: SeatSpec[] = teams ? [{ seat: 0, userId: teams[0][0] }, { seat: 1, userId: teams[1][0] }, { seat: 2, userId: teams[0][1] }, { seat: 3, userId: teams[1][1] }] : group.map((t, i) => ({ seat: i, userId: t.userId }));
    const s = await createMatch({ slug, hostId: group[0].userId, kind: "match", mode, seats, start: true, timeControl: DEFAULT_TIME_CONTROL }, tx);
    await tx.update(MM).set({ status: "matched", sessionId: s.id }).where(inArray(MM.id, group.map((t) => t.id)));
    return { session: s, users: group.map((t) => t.userId) };
  });
  if (!made) return null;
  schedule(made.session.id, 0);
  for (const u of made.users) emitToUser(u, "mm:found", { sessionId: made.session.id, game: slug, mode });
  broadcastMatch(await loadMatch(made.session.id));
  return made.session;
}

/** مهمة دورية: انتهاء التذاكر القديمة، وإعادة المحاولة بنافذة أوسع */
export async function sweepMatchmaking() {
  const old = await db.update(MM).set({ status: "expired" }).where(and(eq(MM.status, "searching"), sql`${MM.createdAt} < now() - interval '5 minutes'`)).returning();
  for (const t of old) emitToUser(t.userId, "mm:expired", { ticketId: t.id });
  const groups = (await db.execute(sql`SELECT t.game_id AS "gameId", g.slug, t.mode FROM matchmaking_tickets t JOIN games g ON g.id = t.game_id WHERE t.status = 'searching' GROUP BY 1, 2, 3 HAVING count(*) >= 2`)).rows as Array<{ gameId: string; slug: string; mode: GameMode }>;
  let n = 0;
  for (const g of groups) while (await tryMatch(g.gameId, g.slug, g.mode)) n++;
  return old.length + n;
}

export default async function matchmakingRoutes(app: FastifyInstance) {
  app.post("/matchmaking", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const b = parse(z.object({ game: z.string().max(48), mode: z.enum(["1v1", "2v2", "ffa"]).optional(), partnerId: z.string().uuid().optional() }), req.body);
    const uid = me(req).id;
    await assertNotGameBanned(uid);
    const { game: g, settings } = await gameSettings(b.game);
    if (!g || !g.active || !hasEngine(b.game)) throw notFound("game_not_found");
    if (settings.matchmaking === false) throw badRequest("matchmaking_disabled");
    const mode = b.mode ?? defaultMode(b.game);
    const range = seatRange(b.game, mode);
    if (!range || (mode === "ffa" && range[1] < 2)) throw badRequest("invalid_mode");
    if (b.partnerId && (mode !== "2v2" || b.partnerId === uid)) throw badRequest("invalid_partner");
    const [st] = await db.select({ rating: schema.gameStats.rating }).from(schema.gameStats).where(and(eq(schema.gameStats.userId, uid), eq(schema.gameStats.gameId, g.id)));
    await db.update(MM).set({ status: "cancelled" }).where(and(eq(MM.userId, uid), eq(MM.status, "searching")));
    const [t] = await db.insert(MM).values({ userId: uid, gameId: g.id, mode, partnerId: b.partnerId ?? null, rating: st?.rating ?? 1000 }).returning();
    const s = await tryMatch(g.id, b.game, mode);
    const [cur] = await db.select().from(MM).where(eq(MM.id, t.id));
    return { ticket: cur, sessionId: cur.sessionId ?? (s && cur.status === "matched" ? s.id : null) };
  });
  app.get("/matchmaking", { preHandler: requireAuth }, async (req) => {
    const [t] = await db.select().from(MM).where(eq(MM.userId, me(req).id)).orderBy(desc(MM.createdAt)).limit(1);
    if (t?.status === "searching" && Date.now() - t.createdAt.getTime() >= TICKET_TTL_MS) {
      await db.update(MM).set({ status: "expired" }).where(eq(MM.id, t.id));
      return { ticket: { ...t, status: "expired" } };
    }
    if (t?.status === "searching") {
      // نافذة التصنيف تتسع مع الانتظار: سؤال المنتظر الدوري يعيد محاولة المطابقة بدل انتظار المهمة الدورية (كل دقيقة)
      const [g] = await db.select({ slug: G.slug }).from(G).where(eq(G.id, t.gameId));
      if (g) {
        await tryMatch(t.gameId, g.slug, t.mode as GameMode);
        const [cur] = await db.select().from(MM).where(eq(MM.id, t.id));
        return { ticket: cur ?? t };
      }
    }
    return { ticket: t ?? null };
  });
  app.delete("/matchmaking", { preHandler: requireAuth }, async (req) => {
    const rows = await db.update(MM).set({ status: "cancelled" }).where(and(eq(MM.userId, me(req).id), eq(MM.status, "searching"))).returning();
    return { cancelled: rows.length };
  });

  // ───────────── لوحة الإدارة ─────────────
  app.get("/admin/games/overview", { preHandler: requirePermission("games.monitor") }, async () => {
    const [c] = (await db.execute(sql`SELECT
      (SELECT count(*) FROM game_rooms WHERE status <> 'closed')::int AS "roomsOpen",
      (SELECT count(*) FROM game_rooms WHERE status <> 'closed' AND is_public)::int AS "roomsPublic",
      (SELECT count(*) FROM game_sessions WHERE status = 'playing')::int AS "liveMatches",
      (SELECT count(*) FROM game_players gp JOIN game_sessions s ON s.id = gp.session_id WHERE s.status = 'playing')::int AS "playersInMatches",
      (SELECT count(*) FROM matchmaking_tickets WHERE status = 'searching')::int AS "searching",
      (SELECT count(*) FROM game_sessions WHERE finished_at > now() - interval '1 day')::int AS "matches24h",
      (SELECT count(*) FROM game_sessions WHERE finished_at > now() - interval '1 day' AND ai_seats <> '{}'::jsonb)::int AS "aiMatches24h",
      (SELECT count(*) FROM game_room_events WHERE type = 'player_disconnected' AND created_at > now() - interval '1 day')::int AS "disconnects24h",
      (SELECT count(*) FROM game_room_events WHERE type = 'player_returned' AND created_at > now() - interval '1 day')::int AS "returns24h",
      (SELECT count(*) FROM game_bans WHERE until IS NULL OR until > now())::int AS "bans",
      (SELECT count(*) FROM reports WHERE status = 'open' AND target_type IN ('game_room','game_message'))::int AS "openReports"`)).rows as Array<Record<string, number>>;
    const perGame = (await db.execute(sql`SELECT g.slug, g.name, g.active, g.settings,
      (SELECT count(*) FROM game_sessions s WHERE s.game_id = g.id AND s.status = 'playing')::int AS playing,
      (SELECT count(*) FROM game_sessions s WHERE s.game_id = g.id AND s.finished_at > now() - interval '1 day')::int AS "finished24h",
      (SELECT count(*) FROM game_rooms r WHERE r.game_id = g.id AND r.status <> 'closed')::int AS rooms
      FROM games g ORDER BY g.slug`)).rows;
    const spectators = presenceRooms().reduce((a, id) => a + presentUsers(id).length, 0);
    return { ...c, presentInRooms: spectators, games: perGame };
  });
  app.get("/admin/games/rooms", { preHandler: requirePermission("games.monitor") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["open", "locked", "closed"]).optional(), q: z.string().max(80).optional() }), req.query);
    const R = schema.gameRooms;
    const rows = await db.select({ r: R, owner: userCard, game: G.slug, members: sql<number>`(SELECT count(*)::int FROM game_room_members m WHERE m.room_id = ${R.id} AND m.state = 'member')`,
      reports: sql<number>`(SELECT count(*)::int FROM reports x WHERE x.target_type = 'game_room' AND x.target_id = ${R.id} AND x.status = 'open')`,
      playing: sql<boolean>`EXISTS (SELECT 1 FROM game_sessions s WHERE s.room_id = ${R.id} AND s.status = 'playing')` })
      .from(R).innerJoin(schema.users, eq(schema.users.id, R.ownerId)).innerJoin(G, eq(G.id, R.gameId))
      .where(and(q.status ? eq(R.status, q.status) : undefined, q.q ? sql`${R.title} ILIKE ${"%" + q.q.replace(/[\\%_]/g, "\\$&") + "%"}` : undefined)).orderBy(desc(R.lastActivityAt)).limit(200);
    return { items: rows.map((x) => ({ id: x.r.id, title: x.r.title, status: x.r.status, isPublic: x.r.isPublic, game: x.game, owner: x.owner, members: x.members, reports: x.reports, playing: x.playing, present: presentUsers(x.r.id).length, matchesPlayed: x.r.matchesPlayed, createdAt: x.r.createdAt, lastActivityAt: x.r.lastActivityAt, closedReason: x.r.closedReason })) };
  });
  app.get("/admin/games/rooms/:id", { preHandler: requirePermission("games.monitor") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [r] = await db.select().from(schema.gameRooms).where(eq(schema.gameRooms.id, id));
    if (!r) throw notFound();
    const events = await db.select().from(schema.gameRoomEvents).where(eq(schema.gameRoomEvents.roomId, id)).orderBy(desc(schema.gameRoomEvents.createdAt)).limit(200);
    const messages = await db.select({ m: schema.gameRoomMessages, user: userCard }).from(schema.gameRoomMessages).leftJoin(schema.users, eq(schema.users.id, schema.gameRoomMessages.userId)).where(eq(schema.gameRoomMessages.roomId, id)).orderBy(desc(schema.gameRoomMessages.createdAt)).limit(100);
    return { room: await snapshot(r), code: r.code, events, messages: messages.map((x) => ({ ...x.m, user: x.user?.id ? x.user : null })) };
  });
  app.post("/admin/games/rooms/:id/close", { preHandler: requirePermission("games.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    const [r] = await db.select().from(schema.gameRooms).where(eq(schema.gameRooms.id, id));
    if (!r) throw notFound();
    if (r.status === "closed") throw conflict("already_closed");
    await closeRoom(r, "admin", me(req).id);
    await audit(req, "game_room.close", "game_room", id, { reason });
    return { ok: true };
  });
  /** تحكم الإدارة بالصوت والدردشة والمشاهدة في غرفة بعينها */
  app.post("/admin/games/rooms/:id/controls", { preHandler: requirePermission("games.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    // كل قيمة ترسلها الإدارة تُقفل على الغرفة: تسري على الجميع ولا يغيّرها المالك. unlock يرفع كل القيود مع إبقاء القيم الحالية
    const b = parse(z.object({
      chat: z.enum(["everyone", "players_during_match", "off"]).optional(), voice: z.enum(["off", "approval", "open", "friends"]).optional(),
      spectators: z.enum(["everyone", "members", "off"]).optional(), gifts: z.boolean().optional(), unlock: z.literal(true).optional(),
    }).refine((x) => Object.keys(x).length > 0, "empty"), req.body);
    const [r] = await db.select().from(schema.gameRooms).where(eq(schema.gameRooms.id, id));
    if (!r || r.status === "closed") throw notFound();
    const cur = settingsOf(r);
    const set: AdminLocks = {};
    for (const k of LOCKABLE) if (b[k] !== undefined) (set as Record<string, unknown>)[k] = b[k];
    let next: RoomSettings;
    if (b.unlock) { const { adminLocks: _drop, ...rest } = cur; next = { ...rest, ...set }; }
    else next = { ...cur, ...set, adminLocks: { ...(cur.adminLocks ?? {}), ...set } };
    await db.update(schema.gameRooms).set({ settings: next as unknown as Record<string, unknown> }).where(eq(schema.gameRooms.id, id));
    await audit(req, b.unlock ? "game_room.unlock" : "game_room.controls", "game_room", id, b);
    const { logEvent, roomWatchPolicy } = await import("../lib/match.js");
    roomWatchPolicy.set(id, next.spectators);
    await logEvent({ roomId: id, actorId: me(req).id, type: b.unlock ? "admin_unlocked" : "admin_locked", data: { ...set } });
    await pushRoom(id);
    return { ok: true, settings: next };
  });
  app.post("/admin/games/sessions/:id/end", { preHandler: requirePermission("games.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    const [s] = await db.update(GS).set({ status: "abandoned", finishedAt: new Date() }).where(and(eq(GS.id, id), sql`${GS.status} IN ('waiting','playing')`)).returning();
    if (!s) throw conflict("not_active");
    const { clearTimer, logEvent } = await import("../lib/match.js");
    clearTimer(id);
    await logEvent({ roomId: s.roomId, sessionId: id, actorId: me(req).id, type: "admin_ended", data: { reason } });
    broadcastMatch(await loadMatch(id));
    if (s.roomId) await pushRoom(s.roomId);
    await audit(req, "game_session.end", "game_session", id, { reason });
    return { ok: true };
  });
  app.get("/admin/games/events", { preHandler: requirePermission("games.monitor") }, async (req) => {
    const q = parse(z.object({ type: z.string().max(40).optional(), hours: z.coerce.number().int().min(1).max(720).default(24) }), req.query);
    const E = schema.gameRoomEvents;
    const rows = await db.select({ e: E, actor: userCard }).from(E).leftJoin(schema.users, eq(schema.users.id, E.actorId))
      .where(and(q.type ? eq(E.type, q.type) : undefined, gte(E.createdAt, new Date(Date.now() - q.hours * 3600_000)))).orderBy(desc(E.createdAt)).limit(300);
    return { items: rows.map((x) => ({ ...x.e, actor: x.actor?.id ? x.actor : null })) };
  });
  app.get("/admin/games/bans", { preHandler: requirePermission("games.monitor") }, async () => {
    const rows = await db.select({ b: schema.gameBans, user: userCard }).from(schema.gameBans).innerJoin(schema.users, eq(schema.users.id, schema.gameBans.userId)).orderBy(desc(schema.gameBans.createdAt)).limit(300);
    return { items: rows.map((x) => ({ ...x.b, user: x.user })) };
  });
  app.post("/admin/games/bans", { preHandler: requirePermission("games.manage") }, async (req) => {
    const b = parse(z.object({ userId: z.string().uuid(), days: z.number().int().min(1).max(3650).optional(), reason: z.string().trim().min(3).max(500) }), req.body);
    const until = b.days ? new Date(Date.now() + b.days * 86400_000) : null;
    await db.insert(schema.gameBans).values({ userId: b.userId, until, reason: b.reason, bannedBy: me(req).id }).onConflictDoUpdate({ target: schema.gameBans.userId, set: { until, reason: b.reason, bannedBy: me(req).id, createdAt: new Date() } });
    // يخرج من البحث ومن مبارياته الجارية
    await db.update(MM).set({ status: "cancelled" }).where(and(eq(MM.userId, b.userId), eq(MM.status, "searching")));
    const live = await db.select({ id: GS.id, seat: schema.gamePlayers.seat }).from(schema.gamePlayers).innerJoin(GS, eq(GS.id, schema.gamePlayers.sessionId)).where(and(eq(schema.gamePlayers.userId, b.userId), eq(GS.status, "playing")));
    for (const s of live) await forfeitSeat(s.id, s.seat, "admin_ban", me(req).id).catch(() => {});
    await audit(req, "game.ban", "user", b.userId, { days: b.days ?? null, reason: b.reason });
    return { ok: true, until };
  });
  app.delete("/admin/games/bans/:id", { preHandler: requirePermission("games.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.delete(schema.gameBans).where(eq(schema.gameBans.userId, id));
    await audit(req, "game.unban", "user", id);
    return { ok: true };
  });
  /** تعطيل لعبة مؤقتاً وإعداداتها (مستويات الذكاء الاصطناعي، المطابقة، الغرف، الدردشة، الصوت، الهدايا) */
  app.patch("/admin/games/:slug", { preHandler: requirePermission("games.manage") }, async (req) => {
    const { slug } = parse(z.object({ slug: z.string().max(48) }), req.params);
    const b = parse(z.object({ active: z.boolean().optional(), settings: zGameSettings.optional() }), req.body);
    const [g] = await db.select().from(G).where(eq(G.slug, slug));
    if (!g) throw notFound();
    const [x] = await db.update(G).set({ ...(b.active !== undefined ? { active: b.active } : {}), ...(b.settings ? { settings: { ...g.settings, ...b.settings } } : {}) }).where(eq(G.id, g.id)).returning();
    await audit(req, "game.update", "game", g.id, b);
    return { game: x };
  });
  app.get("/admin/games/stats", { preHandler: requirePermission("games.monitor") }, async () => {
    // المباريات تُعدّ من الجلسات نفسها (جمع إحصائيات اللاعبين يكرر المباراة بعدد المشاركين فيها)
    const rows = (await db.execute(sql`SELECT g.slug,
      (SELECT count(*) FROM game_sessions s WHERE s.game_id = g.id AND s.status = 'finished')::int AS matches,
      (SELECT count(*) FROM game_sessions s WHERE s.game_id = g.id AND s.status = 'finished' AND (s.kind = 'ai' OR s.ai_seats <> '{}'::jsonb))::int AS "aiMatches",
      (SELECT count(*) FROM game_stats st WHERE st.game_id = g.id AND (st.matches > 0 OR st.ai_matches > 0))::int AS players,
      (SELECT coalesce(sum(st.play_seconds), 0) FROM game_stats st WHERE st.game_id = g.id)::bigint AS "playSeconds",
      (SELECT coalesce(max(st.rating), 0) FROM game_stats st WHERE st.game_id = g.id AND st.matches > 0)::int AS "topRating"
      FROM games g ORDER BY g.slug`)).rows;
    return { items: rows };
  });
  void G;
}
