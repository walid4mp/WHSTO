/**
 * واجهات غرف اللعب الدائمة: الإنشاء والرمز، العضوية والدعوات وطلبات الانضمام، المشرفون والصلاحيات،
 * الطابور والمباريات المتتالية، المشاهدة اللحظية، الدردشة والرموز، الصوت (LiveKit) وطلبات الميكروفون.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { TrackSource, TrackType } from "livekit-server-sdk";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { AppError, badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { areFriends, isBlockedEither, userCard } from "../lib/social.js";
import { emitToRoom, emitToUser, isOnline, onSocket } from "../lib/realtime.js";
import { notify } from "../lib/notify.js";
import { moderateText } from "../lib/moderation.js";
import { rtcToken, rtcTry } from "../lib/rtc.js";
import { hasEngine, metaFor } from "../lib/game-engines.js";
import { activeSessionIds, forfeitSeat, loadMatch, markReturned, pauseMatch, playerOffline, resumeMatch, substituteSeat } from "../lib/match.js";
import {
  MOD_PERMS, can, canViewRoom, closeRoom, dequeue, enqueue, evictFromRoom, isMember, listRoomsFor, loadRoom, maybeAutoStart, memberOf, moveInQueue, newCode,
  type AdminLocks, normalizeSettings, presenceJoin, presenceLeave, pushRoom, requireOwner, requirePerm, respondPartner, settingsOf, snapshot, startRoomMatch, zRoomSettings,
  type Room,
} from "../lib/game-rooms.js";
import { assertNotGameBanned } from "./games.js";

const R = schema.gameRooms, M = schema.gameRoomMembers, Q = schema.gameRoomQueue, MSG = schema.gameRoomMessages, U = schema.users;
const isUuid = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x);
const QUICK = ["gg", "nice", "wow", "hurry", "thanks", "oops", "again", "good_luck", "well_played", "brb"] as const;
const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️){1,16}$/u;

async function sessionInRoom(roomId: string) {
  const [s] = await db.select({ id: schema.gameSessions.id }).from(schema.gameSessions).where(and(eq(schema.gameSessions.roomId, roomId), inArray(schema.gameSessions.status, ["waiting", "playing"]))).limit(1);
  return s?.id ?? null;
}
async function isPlayerNow(roomId: string, uid: string) {
  const sid = await sessionInRoom(roomId);
  if (!sid) return false;
  return (await loadMatch(sid)).players.some((p) => (p.p.controllerId ?? p.p.userId) === uid);
}
/** نسخة الغرفة لمستخدم بعينه: اللقطة المشتركة + دوره وصلاحياته، والرمز للأعضاء، والطلبات لمن يملك صلاحيتها */
async function roomFor(r: Room, uid: string) {
  const m = await memberOf(r.id, uid);
  const snap = await snapshot(r);
  const perms = r.ownerId === uid ? [...MOD_PERMS] : (await Promise.all(MOD_PERMS.map(async (p) => ((await can(r, uid, p, m)) ? p : null)))).filter(Boolean);
  const pending = perms.includes("requests")
    ? await db.select({ m: M, user: userCard }).from(M).innerJoin(U, eq(U.id, M.userId)).where(and(eq(M.roomId, r.id), inArray(M.state, ["requested", "invited"]))).orderBy(asc(M.createdAt)).limit(100)
    : [];
  const partnerReq = (await db.select().from(Q).where(and(eq(Q.roomId, r.id), eq(Q.partnerId, uid), eq(Q.partnerAccepted, false))))[0];
  return {
    room: snap,
    code: isMember(m) ? r.code : null,
    me: {
      role: r.ownerId === uid ? "owner" : m?.role ?? null, state: m?.state ?? null, perms, mic: m?.mic ?? "none", micMuted: m?.micMuted ?? false,
      chatMutedUntil: m?.chatMutedUntil ?? null, inQueue: snap.queue.some((q) => q.userId === uid || q.partnerId === uid), partnerRequestFrom: partnerReq?.userId ?? null,
    },
    requests: pending.filter((p) => p.m.state === "requested").map((p) => ({ ...p.user, at: p.m.createdAt })),
    invites: pending.filter((p) => p.m.state === "invited").map((p) => ({ ...p.user, at: p.m.createdAt })),
  };
}

/** صلاحية الكلام في الصوت حسب إعدادات الغرفة */
async function canSpeak(r: Room, uid: string) {
  const st = settingsOf(r);
  if (st.voice === "off" || r.status === "closed") return false;
  if (r.ownerId === uid) return true;
  const m = await memberOf(r.id, uid);
  if (!isMember(m) || m.micMuted) return false;
  if (m.role === "moderator") return true;
  const player = await isPlayerNow(r.id, uid);
  if (!player && !st.spectatorsCanSpeak) return false;
  if (st.voice === "open") return true;
  if (st.voice === "friends") return (await areFriends(r.ownerId, uid)) || m.mic === "granted";
  return m.mic === "granted";
}
async function syncSpeak(r: Room, uid: string) {
  const speak = await canSpeak(r, uid);
  await rtcTry((svc) => svc.updateParticipant(r.rtcRoom, uid, { permission: { canSubscribe: true, canPublish: speak, canPublishData: false, canPublishSources: speak ? [TrackSource.MICROPHONE] : [] } }));
  if (!speak) {
    const p = await rtcTry((svc) => svc.getParticipant(r.rtcRoom, uid));
    for (const t of p?.tracks ?? []) if (t.type === TrackType.AUDIO && !t.muted) await rtcTry((svc) => svc.mutePublishedTrack(r.rtcRoom, uid, t.sid, true));
  }
  emitToUser(uid, "groom:me", { roomId: r.id });
}

async function addMember(r: Room, uid: string, by: string | null) {
  await db.insert(M).values({ roomId: r.id, userId: uid, role: "member", state: "member", invitedBy: by }).onConflictDoUpdate({ target: [M.roomId, M.userId], set: { state: "member", role: "member" } });
  await logRoom(r.id, by ?? uid, "member_joined", { userId: uid });
}
async function logRoom(roomId: string, actorId: string | null, type: string, data: Record<string, unknown> = {}) {
  const { logEvent } = await import("../lib/match.js");
  await logEvent({ roomId, actorId, type, data });
}
async function systemMessage(roomId: string, body: string, data: Record<string, unknown> = {}) {
  const [m] = await db.insert(MSG).values({ roomId, userId: null, kind: "system", body, data }).returning();
  emitToRoom(`groom:${roomId}`, "groom:message", { ...m, user: null });
}

export default async function gameRoomRoutes(app: FastifyInstance) {
  // ── الحضور اللحظي: الاشتراك في قناة الغرفة، والانقطاع والعودة في المباريات ──
  onSocket((socket, uid) => {
    void markReturned(uid).catch(() => {});
    const joined = new Set<string>();
    socket.on("game:subscribe", async (p: { roomId?: string }, ack?: (r: unknown) => void) => {
      try {
        if (!isUuid(p?.roomId)) throw badRequest("invalid_room");
        const r = await loadRoom(p.roomId);
        if (r.status === "closed") throw conflict("room_closed");
        const m = await memberOf(r.id, uid);
        if (m?.state === "banned") throw forbidden("banned");
        const st = settingsOf(r);
        if (!isMember(m)) {
          // المشاهدون من خارج الأعضاء: الغرفة عامة، والمشاهدة مفتوحة للجميع، وغير مقفلة، ولم يكتمل العدد
          if (!r.isPublic || st.spectators !== "everyone") throw forbidden("members_only");
          if (r.status === "locked") throw forbidden("room_locked");
          const { presentUsers } = await import("../lib/game-rooms.js");
          if (presentUsers(r.id).length >= st.maxSpectators + 50) throw conflict("room_full");
        }
        socket.join(`groom:${r.id}`);
        joined.add(r.id);
        const first = presenceJoin(r.id, uid, socket.id);
        if (isMember(m)) await db.update(M).set({ lastSeenAt: new Date() }).where(and(eq(M.roomId, r.id), eq(M.userId, uid)));
        if (first) { await maybeAutoStart(r.id); await pushRoom(r.id); }
        ack?.({ ok: true });
      } catch (e) { ack?.({ ok: false, error: e instanceof AppError ? e.code : "error" }); }
    });
    socket.on("game:unsubscribe", async (p: { roomId?: string }) => {
      if (!isUuid(p?.roomId)) return;
      socket.leave(`groom:${p.roomId}`);
      joined.delete(p.roomId);
      if (presenceLeave(p.roomId, uid, socket.id)) await pushRoom(p.roomId).catch(() => {});
    });
    /** مشاهدة مباراة بعينها (خارج الغرف) لمن يحق له */
    socket.on("game:watch", async (p: { sessionId?: string }, ack?: (r: unknown) => void) => {
      try {
        if (!isUuid(p?.sessionId)) throw badRequest("invalid");
        const x = await loadMatch(p.sessionId);
        const { canWatchRoom } = await import("../lib/game-rooms.js");
        const ok = x.players.some((pl) => pl.p.userId === uid) || (x.s.roomId && (await canWatchRoom(x.s.roomId, uid)));
        if (!ok) throw forbidden();
        socket.join(`gwatch:${x.s.id}`);
        ack?.({ ok: true });
      } catch (e) { ack?.({ ok: false, error: e instanceof AppError ? e.code : "error" }); }
    });
    socket.on("game:unwatch", (p: { sessionId?: string }) => { if (isUuid(p?.sessionId)) socket.leave(`gwatch:${p.sessionId}`); });
    socket.on("disconnect", () => {
      for (const roomId of joined) if (presenceLeave(roomId, uid, socket.id)) void pushRoom(roomId).catch(() => {});
      if (!isOnline(uid)) playerOffline(uid);
    });
  });

  // ── الغرف ──
  app.post("/game-rooms", { preHandler: requireVerified, config: { rateLimit: { max: 20, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({ game: z.string().max(48), title: z.string().trim().min(1).max(80), isPublic: z.boolean().default(false), settings: zRoomSettings.partial().default({}) }), req.body);
    const uid = me(req).id;
    await assertNotGameBanned(uid);
    if (!hasEngine(b.game)) throw badRequest("game_not_supported");
    const [g] = await db.select().from(schema.games).where(and(eq(schema.games.slug, b.game), eq(schema.games.active, true)));
    if (!g) throw notFound("game_not_found");
    if ((g.settings as { rooms?: boolean }).rooms === false) throw badRequest("rooms_disabled");
    if ((await moderateText(b.title)).blocked) throw badRequest("content_policy_violation");
    const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM game_rooms WHERE owner_id = ${uid} AND status <> 'closed'`)).rows as Array<{ n: number }>;
    if (n >= 5) throw conflict("too_many_rooms");
    const settings = normalizeSettings(b.game, { ...b.settings, successorId: null });
    for (let i = 0; i < 5; i++) {
      try {
        const r = await db.transaction(async (tx) => {
          const id = crypto.randomUUID();
          const [r] = await tx.insert(R).values({ id, code: newCode(), gameId: g.id, ownerId: uid, title: b.title, isPublic: b.isPublic, settings: settings as unknown as Record<string, unknown>, rtcRoom: `gr_${id}` }).returning();
          await tx.insert(M).values({ roomId: r.id, userId: uid, role: "owner", state: "member", perms: [...MOD_PERMS] });
          return r;
        });
        await logRoom(r.id, uid, "room_created", { game: b.game });
        return roomFor(r, uid);
      } catch (e) { if ((e as { code?: string }).code !== "23505") throw e; }
    }
    throw conflict("code_generation_failed");
  });
  app.get("/game-rooms", { preHandler: requireAuth }, async (req) => {
    const q = parse(z.object({ scope: z.enum(["mine", "public"]).default("public"), game: z.string().max(48).optional() }), req.query);
    return { items: await listRoomsFor(me(req).id, q.scope, q.game) };
  });
  /** الوصول بالرمز (محدود المعدل ضد تخمين الرموز) */
  app.get("/game-rooms/code/:code", { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const { code } = parse(z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/) }), req.params);
    const [r] = await db.select().from(R).where(eq(R.code, code.toUpperCase()));
    if (!r || r.status === "closed") throw notFound("room_not_found");
    const m = await memberOf(r.id, me(req).id);
    if (m?.state === "banned") throw forbidden("banned");
    const snap = await snapshot(r);
    return { room: { id: r.id, title: r.title, game: snap.game, gameName: snap.gameName, owner: snap.owner, isPublic: r.isPublic, members: snap.members.length, joinPolicy: settingsOf(r).joinPolicy }, myState: m?.state ?? null };
  });
  app.get("/game-rooms/:id", { preHandler: requireAuth }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const uid = me(req).id;
    if (r.status === "closed") throw notFound("room_closed");
    if (!(await canViewRoom(r, uid))) throw forbidden("private_room");
    return roomFor(r, uid);
  });
  /** الانضمام: مفتوح، أو بطلب يقبله المالك، أو بالدعوة. معرفة الرمز تعادل الدعوة */
  app.post("/game-rooms/:id/join", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const { code } = parse(z.object({ code: z.string().trim().toUpperCase().max(12).optional() }), req.body ?? {});
    const uid = me(req).id;
    if (r.status !== "open") throw conflict(r.status === "closed" ? "room_closed" : "room_locked");
    await assertNotGameBanned(uid);
    if (await isBlockedEither(uid, r.ownerId)) throw forbidden();
    const m = await memberOf(r.id, uid);
    if (m?.state === "banned") throw forbidden("banned");
    if (isMember(m)) return roomFor(r, uid);
    const st = settingsOf(r);
    const withCode = !!code && code === r.code;
    if (!r.isPublic && !withCode && m?.state !== "invited") throw forbidden("private_room");
    if (m?.state === "invited" || st.joinPolicy === "open" || (withCode && st.joinPolicy !== "request")) {
      await addMember(r, uid, m?.invitedBy ?? null);
      await systemMessage(r.id, "joined", { userId: uid });
    } else if (st.joinPolicy === "invite" && !withCode) {
      throw forbidden("invite_only");
    } else {
      await db.insert(M).values({ roomId: r.id, userId: uid, state: "requested" }).onConflictDoUpdate({ target: [M.roomId, M.userId], set: { state: "requested" } });
      await logRoom(r.id, uid, "join_requested");
      emitToRoom(`groom:${r.id}`, "groom:requests", { roomId: r.id });
      await notify({ userId: r.ownerId, type: "game_room_request", actorId: uid, entityType: "game_room", entityId: r.id, data: { title: r.title } });
    }
    await pushRoom(r.id);
    return roomFor(r, uid);
  });
  /** مغادرة العضوية. المالك يختار: نقل الملكية، أو تسليمها حسب سياسة البديل، أو الإغلاق النهائي */
  app.post("/game-rooms/:id/leave", { preHandler: requireAuth }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const b = parse(z.object({ ownerAction: z.enum(["transfer", "successor", "close"]).optional(), userId: z.string().uuid().optional() }), req.body ?? {});
    const uid = me(req).id;
    if (r.ownerId === uid) {
      if (b.ownerAction === "close" || !b.ownerAction) { if (!b.ownerAction) throw conflict("owner_must_choose"); await closeRoom(r, "owner_left", uid); return { ok: true, closed: true }; }
      let to = b.ownerAction === "transfer" ? b.userId : settingsOf(r).successorId;
      if (b.ownerAction === "successor" && !to) {
        const mods = await db.select().from(M).where(and(eq(M.roomId, r.id), eq(M.state, "member"), sql`${M.userId} <> ${uid}`)).orderBy(asc(M.createdAt));
        to = (settingsOf(r).successorPolicy === "oldest_member" ? mods[0] : mods.find((m) => m.role === "moderator"))?.userId;
      }
      if (!to || !isMember(await memberOf(r.id, to))) throw conflict("no_successor");
      await transferOwnership(r, to, uid);
    }
    await dequeue(r.id, uid, uid).catch(() => {});
    if (await isPlayerNow(r.id, uid)) {
      const sid = (await sessionInRoom(r.id))!;
      const x = await loadMatch(sid);
      const seat = x.players.find((p) => p.p.userId === uid)?.p.seat;
      if (seat !== undefined) await forfeitSeat(sid, seat, "left_room", uid);
    }
    await db.delete(M).where(and(eq(M.roomId, r.id), eq(M.userId, uid)));
    await logRoom(r.id, uid, "member_left");
    evictFromRoom(r.id, uid, "left");
    await pushRoom(r.id);
    return { ok: true };
  });
  async function transferOwnership(r: Room, to: string, by: string) {
    await db.transaction(async (tx) => {
      await tx.update(R).set({ ownerId: to, settings: { ...settingsOf(r), successorId: null } as unknown as Record<string, unknown> }).where(eq(R.id, r.id));
      await tx.update(M).set({ role: "owner", perms: [...MOD_PERMS] }).where(and(eq(M.roomId, r.id), eq(M.userId, to)));
      await tx.update(M).set({ role: "moderator", perms: [...MOD_PERMS] }).where(and(eq(M.roomId, r.id), eq(M.userId, r.ownerId)));
    });
    await logRoom(r.id, by, "ownership_transferred", { from: r.ownerId, to });
    await notify({ userId: to, type: "game_room_owner", actorId: by, entityType: "game_room", entityId: r.id, data: { title: r.title } });
    emitToUser(to, "groom:me", { roomId: r.id });
    emitToUser(r.ownerId, "groom:me", { roomId: r.id });
  }
  app.post("/game-rooms/:id/transfer", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.body);
    requireOwner(r, me(req).id);
    if (userId === r.ownerId || !isMember(await memberOf(r.id, userId))) throw badRequest("not_member");
    await transferOwnership(r, userId, me(req).id);
    await pushRoom(r.id);
    return roomFor(await loadRoom(r.id), me(req).id);
  });
  app.patch("/game-rooms/:id", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const b = parse(z.object({ title: z.string().trim().min(1).max(80).optional(), isPublic: z.boolean().optional(), settings: zRoomSettings.partial().optional() }), req.body);
    const uid = me(req).id;
    await requirePerm(r, uid, "manage");
    const g = (await db.select({ slug: schema.games.slug }).from(schema.games).where(eq(schema.games.id, r.gameId)))[0];
    if (b.title && (await moderateText(b.title)).blocked) throw badRequest("content_policy_violation");
    const cur = settingsOf(r);
    const want = { ...(b.settings ?? {}) };
    // المالك وحده يحدد المدير البديل وسياسته
    if (r.ownerId !== uid) { delete want.successorId; delete want.successorPolicy; }
    // ما قفلته إدارة المنصة لا يغيّره المالك ولا المشرفون
    const locks = cur.adminLocks ?? {};
    const blocked = (Object.keys(locks) as Array<keyof AdminLocks>).filter((k) => k in want && want[k] !== locks[k]);
    if (blocked.length) throw new AppError(403, "admin_locked", "Locked by platform admins", { keys: blocked });
    if (want.successorId && !isMember(await memberOf(r.id, want.successorId))) throw badRequest("successor_not_member");
    if ((want.mode && want.mode !== cur.mode) || (want.seats && want.seats !== cur.seats)) { if (await sessionInRoom(r.id)) throw conflict("match_in_progress"); }
    const settings = normalizeSettings(g.slug, want, cur);
    await db.update(R).set({ ...(b.title ? { title: b.title } : {}), ...(b.isPublic !== undefined ? { isPublic: b.isPublic } : {}), settings: settings as unknown as Record<string, unknown> }).where(eq(R.id, r.id));
    await logRoom(r.id, uid, "settings_changed", { changed: Object.keys(want), title: b.title, isPublic: b.isPublic });
    const nr = await loadRoom(r.id);
    // سياسة المشاهدة الجديدة تنطبق فوراً على المتابعين
    const { roomWatchPolicy } = await import("../lib/match.js");
    roomWatchPolicy.set(r.id, settings.spectators);
    await maybeAutoStart(r.id);
    await pushRoom(r.id);
    return roomFor(nr, uid);
  });
  /** قفل/فتح الغرفة أمام الأعضاء والمشاهدين الجدد */
  app.post("/game-rooms/:id/lock", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const { locked } = parse(z.object({ locked: z.boolean() }), req.body);
    await requirePerm(r, me(req).id, "manage");
    await db.update(R).set({ status: locked ? "locked" : "open" }).where(eq(R.id, r.id));
    await logRoom(r.id, me(req).id, locked ? "room_locked" : "room_unlocked");
    await pushRoom(r.id);
    return { ok: true };
  });
  app.post("/game-rooms/:id/close", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    requireOwner(r, me(req).id);
    await closeRoom(r, "owner", me(req).id);
    return { ok: true };
  });
  app.post("/game-rooms/:id/code/rotate", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    requireOwner(r, me(req).id);
    for (let i = 0; i < 5; i++) {
      try { const [x] = await db.update(R).set({ code: newCode() }).where(eq(R.id, r.id)).returning(); await logRoom(r.id, me(req).id, "code_rotated"); return { code: x.code }; }
      catch (e) { if ((e as { code?: string }).code !== "23505") throw e; }
    }
    throw conflict("code_generation_failed");
  });

  // ── الدعوات والطلبات ──
  app.post("/game-rooms/:id/invite", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "10 minutes" } } }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.body);
    const uid = me(req).id;
    await requirePerm(r, uid, "requests");
    if (userId === uid || (await isBlockedEither(uid, userId))) throw forbidden();
    const m = await memberOf(r.id, userId);
    if (m?.state === "banned") throw conflict("user_banned");
    if (isMember(m)) return { ok: true, already: true };
    // من طلب الانضمام ثم دُعي يصبح عضواً مباشرة
    if (m?.state === "requested") { await addMember(r, userId, uid); await pushRoom(r.id); return { ok: true, joined: true }; }
    await db.insert(M).values({ roomId: r.id, userId, state: "invited", invitedBy: uid }).onConflictDoUpdate({ target: [M.roomId, M.userId], set: { state: "invited", invitedBy: uid } });
    await logRoom(r.id, uid, "invited", { userId });
    emitToUser(userId, "groom:invite", { roomId: r.id, title: r.title, from: uid });
    await notify({ userId, type: "game_room_invite", actorId: uid, entityType: "game_room", entityId: r.id, data: { title: r.title } });
    return { ok: true };
  });
  app.post("/game-rooms/:id/invite/respond", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const { accept } = parse(z.object({ accept: z.boolean() }), req.body);
    const uid = me(req).id;
    const m = await memberOf(r.id, uid);
    if (m?.state !== "invited") throw conflict("no_invite");
    if (!accept) { await db.delete(M).where(and(eq(M.roomId, r.id), eq(M.userId, uid))); await logRoom(r.id, uid, "invite_declined"); return { ok: true }; }
    if (r.status === "closed") throw conflict("room_closed");
    await assertNotGameBanned(uid);
    await addMember(r, uid, m.invitedBy);
    await systemMessage(r.id, "joined", { userId: uid });
    if (m.invitedBy) await notify({ userId: m.invitedBy, type: "game_join_accepted", actorId: uid, entityType: "game_room", entityId: r.id, data: { title: r.title, invite: true } });
    await pushRoom(r.id);
    return roomFor(r, uid);
  });
  app.post("/game-rooms/:id/requests/:userId", { preHandler: requireVerified }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const { accept } = parse(z.object({ accept: z.boolean() }), req.body);
    const r = await loadRoom(id);
    await requirePerm(r, me(req).id, "requests");
    const m = await memberOf(r.id, userId);
    if (m?.state !== "requested") throw notFound("no_request");
    if (accept) {
      await addMember(r, userId, me(req).id);
      await systemMessage(r.id, "joined", { userId });
      await notify({ userId, type: "game_join_accepted", actorId: me(req).id, entityType: "game_room", entityId: r.id, data: { title: r.title } });
      emitToUser(userId, "groom:me", { roomId: r.id });
    } else {
      await db.delete(M).where(and(eq(M.roomId, r.id), eq(M.userId, userId)));
      await logRoom(r.id, me(req).id, "request_rejected", { userId });
    }
    await pushRoom(r.id);
    return { ok: true };
  });

  // ── الأعضاء والمشرفون ──
  app.post("/game-rooms/:id/members/:userId/kick", { preHandler: requireVerified }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const { ban } = parse(z.object({ ban: z.boolean().default(false) }), req.body ?? {});
    const r = await loadRoom(id);
    const uid = me(req).id;
    const target = await memberOf(r.id, userId);
    // إخراج مشاهد (غير عضو) يحتاج صلاحية المشاهدين؛ إخراج عضو يحتاج صلاحية الطرد
    await requirePerm(r, uid, isMember(target) ? "kick" : "spectators");
    if (userId === r.ownerId || userId === uid) throw forbidden("cannot_kick");
    if (target?.role === "moderator" && r.ownerId !== uid) throw forbidden("owner_only");
    await dequeue(r.id, userId, uid).catch(() => {});
    if (await isPlayerNow(r.id, userId)) {
      const sid = (await sessionInRoom(r.id))!;
      const seat = (await loadMatch(sid)).players.find((p) => (p.p.controllerId ?? p.p.userId) === userId)?.p.seat;
      if (seat !== undefined) await forfeitSeat(sid, seat, "kicked", uid);
    }
    if (ban) await db.insert(M).values({ roomId: r.id, userId, state: "banned" }).onConflictDoUpdate({ target: [M.roomId, M.userId], set: { state: "banned", role: "member", perms: [], mic: "none" } });
    else await db.delete(M).where(and(eq(M.roomId, r.id), eq(M.userId, userId)));
    await logRoom(r.id, uid, ban ? "banned" : "kicked", { userId });
    evictFromRoom(r.id, userId, ban ? "banned" : "kicked");
    await rtcTry((svc) => svc.removeParticipant(r.rtcRoom, userId));
    await pushRoom(r.id);
    return { ok: true };
  });
  app.post("/game-rooms/:id/members/:userId/unban", { preHandler: requireVerified }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const r = await loadRoom(id);
    await requirePerm(r, me(req).id, "kick");
    await db.delete(M).where(and(eq(M.roomId, r.id), eq(M.userId, userId), eq(M.state, "banned")));
    await logRoom(r.id, me(req).id, "unbanned", { userId });
    return { ok: true };
  });
  /** تعيين/إلغاء مشرف بصلاحيات منفصلة (المالك فقط) */
  app.post("/game-rooms/:id/members/:userId/role", { preHandler: requireVerified }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const b = parse(z.object({ role: z.enum(["moderator", "member"]), perms: z.array(z.enum(MOD_PERMS)).max(MOD_PERMS.length).default([]) }), req.body);
    const r = await loadRoom(id);
    requireOwner(r, me(req).id);
    if (userId === r.ownerId) throw badRequest("owner_role");
    const m = await memberOf(r.id, userId);
    if (!isMember(m)) throw badRequest("not_member");
    await db.update(M).set({ role: b.role, perms: b.role === "moderator" ? [...new Set(b.perms)] : [] }).where(and(eq(M.roomId, r.id), eq(M.userId, userId)));
    await logRoom(r.id, me(req).id, b.role === "moderator" ? "moderator_set" : "moderator_removed", { userId, perms: b.perms });
    emitToUser(userId, "groom:me", { roomId: r.id });
    await pushRoom(r.id);
    return { ok: true };
  });
  /** كتم الدردشة لمستخدم داخل الغرفة (دقائق؛ 0 = رفع الكتم) */
  app.post("/game-rooms/:id/members/:userId/mute", { preHandler: requireVerified }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const { minutes } = parse(z.object({ minutes: z.number().int().min(0).max(7 * 24 * 60) }), req.body);
    const r = await loadRoom(id);
    await requirePerm(r, me(req).id, "mute");
    if (userId === r.ownerId) throw forbidden("cannot_mute_owner");
    const until = minutes ? new Date(Date.now() + minutes * 60_000) : null;
    const upd = await db.update(M).set({ chatMutedUntil: until }).where(and(eq(M.roomId, r.id), eq(M.userId, userId))).returning();
    if (!upd.length) throw notFound("not_member");
    await logRoom(r.id, me(req).id, minutes ? "chat_muted" : "chat_unmuted", { userId, minutes });
    emitToUser(userId, "groom:me", { roomId: r.id });
    await pushRoom(r.id);
    return { ok: true, until };
  });

  // ── الطابور والمباريات ──
  app.post("/game-rooms/:id/queue", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const { partnerId } = parse(z.object({ partnerId: z.string().uuid().optional() }), req.body ?? {});
    await assertNotGameBanned(me(req).id);
    await enqueue(r, me(req).id, partnerId ?? null, me(req).id);
    return roomFor(r, me(req).id);
  });
  app.post("/game-rooms/:id/queue/partner", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const { accept } = parse(z.object({ accept: z.boolean() }), req.body);
    await respondPartner(r, me(req).id, accept);
    return roomFor(r, me(req).id);
  });
  app.delete("/game-rooms/:id/queue", { preHandler: requireAuth }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    await dequeue(r.id, me(req).id, me(req).id);
    return roomFor(r, me(req).id);
  });
  /** إدارة الطابور: إضافة عضو (اختيارياً مع شريكه)، إزالة، أو نقل لموضع آخر */
  app.post("/game-rooms/:id/queue/:userId", { preHandler: requireVerified }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const b = parse(z.object({ partnerId: z.string().uuid().optional(), toPos: z.number().int().min(1).max(1000).optional() }), req.body ?? {});
    const r = await loadRoom(id);
    await requirePerm(r, me(req).id, "queue");
    if (b.toPos !== undefined) await moveInQueue(r.id, userId, b.toPos, me(req).id);
    else await enqueue(r, userId, b.partnerId ?? null, me(req).id);
    return { ok: true };
  });
  app.delete("/game-rooms/:id/queue/:userId", { preHandler: requireVerified }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const r = await loadRoom(id);
    await requirePerm(r, me(req).id, "queue");
    await dequeue(r.id, userId, me(req).id);
    return { ok: true };
  });
  app.post("/game-rooms/:id/start", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    await requirePerm(r, me(req).id, "queue");
    const s = await startRoomMatch(r.id, me(req).id);
    return { sessionId: s.id };
  });
  app.post("/game-rooms/:id/pause", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    await requirePerm(r, me(req).id, "manage");
    const sid = await sessionInRoom(r.id);
    if (!sid || !(await pauseMatch(sid, "owner", me(req).id))) throw conflict("nothing_to_pause");
    return { ok: true };
  });
  app.post("/game-rooms/:id/resume", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    await requirePerm(r, me(req).id, "manage");
    const sid = await sessionInRoom(r.id);
    if (!sid || !(await resumeMatch(sid, me(req).id))) throw conflict("nothing_to_resume");
    return { ok: true };
  });
  /** لاعب بديل (عضو أو مشاهد حاضر) لمقعد لاعب منقطع — بموافقة المالك/المدير */
  app.post("/game-rooms/:id/substitute", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const b = parse(z.object({ seat: z.number().int().min(0).max(7), userId: z.string().uuid() }), req.body);
    await requirePerm(r, me(req).id, "manage");
    const sid = await sessionInRoom(r.id);
    if (!sid) throw conflict("no_match");
    const target = await memberOf(r.id, b.userId);
    if (target?.state === "banned") throw forbidden("banned");
    const { isPresent } = await import("../lib/game-rooms.js");
    if (!isPresent(r.id, b.userId)) throw conflict("substitute_not_present");
    await substituteSeat(sid, b.seat, b.userId, me(req).id);
    await pushRoom(r.id);
    return { ok: true };
  });
  /** سجل أحداث الغرفة (للمالك والمشرفين) */
  app.get("/game-rooms/:id/events", { preHandler: requireAuth }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    if (!(await can(r, me(req).id, "manage")) && !(await can(r, me(req).id, "kick"))) throw forbidden();
    return { items: await db.select().from(schema.gameRoomEvents).where(eq(schema.gameRoomEvents.roomId, r.id)).orderBy(desc(schema.gameRoomEvents.createdAt)).limit(200) };
  });
  /** نتائج المباريات السابقة في الغرفة */
  app.get("/game-rooms/:id/matches", { preHandler: requireAuth }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    if (!(await canViewRoom(r, me(req).id))) throw forbidden();
    const rows = await db.select({ s: schema.gameSessions }).from(schema.gameSessions).where(and(eq(schema.gameSessions.roomId, r.id), eq(schema.gameSessions.status, "finished"))).orderBy(desc(schema.gameSessions.finishedAt)).limit(30);
    const ids = rows.map((x) => x.s.id);
    const players = ids.length ? await db.select({ p: schema.gamePlayers, user: userCard }).from(schema.gamePlayers).innerJoin(U, eq(U.id, schema.gamePlayers.userId)).where(inArray(schema.gamePlayers.sessionId, ids)) : [];
    return { items: rows.map((x) => ({ id: x.s.id, mode: x.s.mode, finishedAt: x.s.finishedAt, ai: x.s.aiSeats, players: players.filter((p) => p.p.sessionId === x.s.id).map((p) => ({ ...p.user, seat: p.p.seat, team: p.p.team, result: p.p.result, score: p.p.score })) })) };
  });

  // ── الدردشة والرموز والتفاعلات ──
  app.get("/game-rooms/:id/messages", { preHandler: requireAuth }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const { before } = parse(z.object({ before: z.string().datetime().optional() }), req.query);
    if (!(await canViewRoom(r, me(req).id))) throw forbidden();
    const rows = await db.select({ m: MSG, user: userCard }).from(MSG).leftJoin(U, eq(U.id, MSG.userId))
      .where(and(eq(MSG.roomId, r.id), before ? lt(MSG.createdAt, new Date(before)) : undefined)).orderBy(desc(MSG.createdAt)).limit(50);
    return { items: rows.reverse().map((x) => ({ ...x.m, body: x.m.deletedAt ? null : x.m.body, user: x.user?.id ? x.user : null })) };
  });
  async function assertCanChat(r: Room, uid: string) {
    if (r.status === "closed") throw conflict("room_closed");
    const m = await memberOf(r.id, uid);
    if (m?.state === "banned") throw forbidden("banned");
    if (!isMember(m) && !(r.isPublic && settingsOf(r).spectators === "everyone")) throw forbidden("members_only");
    if (m?.chatMutedUntil && m.chatMutedUntil > new Date()) throw forbidden("chat_muted");
    const st = settingsOf(r);
    // إذا قفلت الإدارة سياسة الدردشة فلا استثناء للمالك والمشرفين
    const locked = !!st.adminLocks?.chat;
    const mod = !locked && (r.ownerId === uid || m?.role === "moderator");
    const [gm] = await db.select({ settings: schema.games.settings }).from(schema.games).where(eq(schema.games.id, r.gameId));
    if ((gm?.settings as { chat?: boolean } | undefined)?.chat === false) throw forbidden("chat_off");
    if (st.chat === "off" && !mod) throw forbidden(locked ? "chat_locked" : "chat_off");
    if (st.chat === "players_during_match" && !mod && (await sessionInRoom(r.id)) && !(await isPlayerNow(r.id, uid))) throw forbidden("chat_players_only");
  }
  app.post("/game-rooms/:id/messages", { preHandler: requireVerified, config: { rateLimit: { max: 20, timeWindow: "10 seconds" } } }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const b = parse(z.object({ kind: z.enum(["text", "quick", "emoji"]).default("text"), body: z.string().trim().min(1).max(500) }), req.body);
    const uid = me(req).id;
    await assertCanChat(r, uid);
    if (b.kind === "quick" && !(QUICK as readonly string[]).includes(b.body)) throw badRequest("unknown_quick_message");
    if (b.kind === "emoji" && !EMOJI_RE.test(b.body)) throw badRequest("invalid_emoji");
    if (b.kind === "text" && (await moderateText(b.body, uid)).blocked) throw badRequest("content_policy_violation");
    const [m] = await db.insert(MSG).values({ roomId: r.id, userId: uid, kind: b.kind, body: b.body }).returning();
    const [user] = await db.select(userCard).from(U).where(eq(U.id, uid));
    const msg = { ...m, user };
    emitToRoom(`groom:${r.id}`, "groom:message", msg);
    return { message: msg };
  });
  app.post("/game-rooms/:id/messages/:messageId/react", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const { id, messageId } = parse(z.object({ id: z.string().uuid(), messageId: z.string().uuid() }), req.params);
    const { emoji } = parse(z.object({ emoji: z.string().regex(EMOJI_RE) }), req.body);
    const r = await loadRoom(id);
    const uid = me(req).id;
    await assertCanChat(r, uid);
    const out = await db.transaction(async (tx) => {
      const [m] = await tx.select().from(MSG).where(and(eq(MSG.id, messageId), eq(MSG.roomId, r.id))).for("update");
      if (!m || m.deletedAt) throw notFound();
      const reactions = { ...m.reactions };
      const list = new Set(reactions[emoji] ?? []);
      if (list.has(uid)) list.delete(uid); else list.add(uid);
      if (list.size) reactions[emoji] = [...list]; else delete reactions[emoji];
      if (Object.keys(reactions).length > 20) throw badRequest("too_many_reactions");
      await tx.update(MSG).set({ reactions }).where(eq(MSG.id, m.id));
      return reactions;
    });
    emitToRoom(`groom:${r.id}`, "groom:reaction", { messageId, reactions: out });
    return { reactions: out };
  });
  app.delete("/game-rooms/:id/messages/:messageId", { preHandler: requireAuth }, async (req) => {
    const { id, messageId } = parse(z.object({ id: z.string().uuid(), messageId: z.string().uuid() }), req.params);
    const r = await loadRoom(id);
    const [m] = await db.select().from(MSG).where(and(eq(MSG.id, messageId), eq(MSG.roomId, r.id)));
    if (!m) throw notFound();
    if (m.userId !== me(req).id) await requirePerm(r, me(req).id, "mute");
    await db.update(MSG).set({ deletedAt: new Date(), body: null }).where(eq(MSG.id, m.id));
    emitToRoom(`groom:${r.id}`, "groom:message_deleted", { messageId });
    return { ok: true };
  });
  /** رمز تعبيري عائم أثناء المباراة (لا يُخزن) */
  app.post("/game-rooms/:id/emoji", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "10 seconds" } } }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const { emoji } = parse(z.object({ emoji: z.string().regex(EMOJI_RE) }), req.body);
    await assertCanChat(r, me(req).id);
    emitToRoom(`groom:${r.id}`, "groom:emoji", { userId: me(req).id, emoji, at: Date.now() });
    return { ok: true };
  });

  // ── الصوت ──
  app.post("/game-rooms/:id/voice", { preHandler: requireVerified }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const uid = me(req).id;
    if (r.status === "closed") throw conflict("room_closed");
    if (settingsOf(r).voice === "off") throw forbidden("voice_off");
    const [gm] = await db.select({ settings: schema.games.settings }).from(schema.games).where(eq(schema.games.id, r.gameId));
    if ((gm?.settings as { voice?: boolean } | undefined)?.voice === false) throw forbidden("voice_off");
    if (!(await canViewRoom(r, uid))) throw forbidden();
    const speak = await canSpeak(r, uid);
    const rtc = await rtcToken({ identity: uid, name: me(req).username, room: r.rtcRoom, ttlSec: 4 * 3600, canPublish: speak, sources: speak ? [TrackSource.MICROPHONE] : [], canPublishData: false, metadata: JSON.stringify({ kind: "game_room", roomId: r.id }) });
    return { rtc, canSpeak: speak };
  });
  app.post("/game-rooms/:id/mic/request", { preHandler: requireVerified, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const r = await loadRoom(parse(idParam, req.params).id);
    const uid = me(req).id;
    const m = await memberOf(r.id, uid);
    if (!isMember(m)) throw forbidden("members_only");
    if (settingsOf(r).voice === "off") throw forbidden("voice_off");
    if (m.mic === "granted") return { mic: "granted" };
    await db.update(M).set({ mic: "requested" }).where(and(eq(M.roomId, r.id), eq(M.userId, uid)));
    emitToRoom(`groom:${r.id}`, "groom:mic", { userId: uid, mic: "requested" });
    await logRoom(r.id, uid, "mic_requested");
    await pushRoom(r.id);
    return { mic: "requested" };
  });
  app.post("/game-rooms/:id/mic/:userId", { preHandler: requireVerified }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const b = parse(z.object({ grant: z.boolean().optional(), muted: z.boolean().optional() }), req.body);
    const r = await loadRoom(id);
    await requirePerm(r, me(req).id, "mic");
    const m = await memberOf(r.id, userId);
    if (!isMember(m)) throw notFound("not_member");
    const set: Partial<typeof M.$inferInsert> = {};
    if (b.grant !== undefined) set.mic = b.grant ? "granted" : "none";
    if (b.muted !== undefined) { if (userId === r.ownerId) throw forbidden("cannot_mute_owner"); set.micMuted = b.muted; }
    if (!Object.keys(set).length) throw badRequest("nothing_to_change");
    await db.update(M).set(set).where(and(eq(M.roomId, r.id), eq(M.userId, userId)));
    await logRoom(r.id, me(req).id, "mic_changed", { userId, ...b });
    emitToRoom(`groom:${r.id}`, "groom:mic", { userId, mic: set.mic ?? m.mic, muted: set.micMuted ?? m.micMuted });
    await syncSpeak(await loadRoom(r.id), userId);
    await pushRoom(r.id);
    return { ok: true };
  });

  // ── مباريات المستخدم الجارية (للعودة إليها بعد إغلاق التطبيق) ──
  app.get("/me/active-games", { preHandler: requireAuth }, async (req) => {
    const ids = await activeSessionIds(me(req).id);
    const out = [];
    for (const id of ids) {
      const x = await loadMatch(id);
      const mine = x.players.find((p) => p.p.userId === me(req).id || p.p.controllerId === me(req).id);
      out.push({ id: x.s.id, game: x.slug, status: x.s.status, kind: x.s.kind, roomId: x.s.roomId, mode: x.s.mode, seat: mine?.p.seat ?? null, myState: mine?.p.state, players: x.players.map((p) => ({ ...p.user, seat: p.p.seat })), ai: x.s.aiSeats, createdAt: x.s.createdAt });
    }
    return { items: out };
  });

  void metaFor;
}
