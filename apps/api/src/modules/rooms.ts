import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import crypto from "node:crypto";
import { TrackSource, TrackType, WebhookReceiver } from "livekit-server-sdk";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { requireAuth, requireVerified, optionalAuth, me } from "../lib/auth.js";
import { parse, idParam, likeEscape } from "../lib/validate.js";
import { AppError, badRequest, conflict, forbidden, notFound, unavailable } from "../lib/errors.js";
import { rtcConfigured, rtcToken, rtcTry, rtcDeleteRoom } from "../lib/rtc.js";
import { emitToRoom, emitToUser, getIo, isOnline, onSocket } from "../lib/realtime.js";
import { isBlockedEither, userCard } from "../lib/social.js";
import { notify } from "../lib/notify.js";
import { moderateText } from "../lib/moderation.js";
import { hasPermission, requirePermission } from "../lib/rbac.js";
import { adminAudit } from "../lib/audit.js";
import { createTurnSession } from "./games.js";
import { rtcCallEvent } from "./calls.js";
import { rtcLiveEvent } from "./live.js";
import { syncRoomSpeakers } from "../lib/avatarWatch.js";
import { notLimited } from "../lib/safety.js";

/**
 * الغرف الصوتية الجماعية.
 * - المقعد 0 للمضيف، وبقية المقاعد للمتحدثين. من له مقعد يستطيع نشر الميكروفون فقط (لا كاميرا ولا شاشة).
 * - قاعدة البيانات هي المرجع: كل تغيير في المنصة يُحدِّث صلاحيات LiveKit فوراً، ويُطبَّق كذلك في رمز الانضمام التالي.
 * - الرتب: المضيف 3، المشرف 2، العضو 1؛ ومشرفو المنصة (live.moderate) فوق الجميع. لا يُتصرَّف إلا في رتبة أدنى.
 */
const VR = schema.voiceRooms, VM = schema.voiceRoomMembers, U = schema.users;
type Room = typeof VR.$inferSelect;
type Member = typeof VM.$inferSelect;

export const ROOM_REACTIONS = ["👏", "❤️", "😂", "🔥", "😮", "👍", "🎉", "💯"] as const;
/** مهلة قبل اعتبار من انقطع اتصاله مغادراً (تكفي لإعادة الاتصال عند تبدّل الشبكة) */
const DISCONNECT_GRACE_MS = 45_000;
const TOKEN_TTL_SEC = 600;

const isUuid = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
const pgCode = (e: unknown) => (e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;

async function loadRoom(id: string) {
  const [r] = await db.select().from(VR).where(eq(VR.id, id));
  if (!r) throw notFound("room_not_found");
  return r;
}
async function openRoom(id: string) {
  const r = await loadRoom(id);
  if (r.status !== "open") throw conflict("room_closed");
  return r;
}
async function memberOf(roomId: string, uid: string) {
  const [m] = await db.select().from(VM).where(and(eq(VM.roomId, roomId), eq(VM.userId, uid)));
  return m ?? null;
}
const isPresent = (m: Member | null): m is Member => !!m && !!m.joinedAt && !m.leftAt && m.role !== "banned";
const rankOf = (r: Room, m: Pick<Member, "userId" | "role"> | null) => (!m ? 0 : r.hostId === m.userId ? 3 : m.role === "moderator" ? 2 : m.role === "banned" ? 0 : 1);
const canSpeak = (m: Pick<Member, "seat" | "mutedByMod">) => m.seat !== null && !m.mutedByMod;
function publicRoom(r: Room) { const { roomName: _internal, ...rest } = r; return rest; }

async function actorIn(req: FastifyRequest, r: Room) {
  const u = me(req);
  const m = await memberOf(r.id, u.id);
  const admin = hasPermission(u.adminRole, "live.moderate");
  const rank = admin ? 4 : rankOf(r, m);
  return { uid: u.id, username: u.username, m, admin, rank, isMod: rank >= 2 };
}
type Actor = Awaited<ReturnType<typeof actorIn>>;
function assertOutranks(a: Actor, r: Room, target: Member) {
  if (!a.isMod) throw forbidden("not_moderator");
  if (target.userId === a.uid) throw badRequest("cannot_target_self");
  if (a.rank <= rankOf(r, target)) throw forbidden("insufficient_rank");
}

/** من يحق له رؤية الغرفة: العامة للجميع (عدا المحظورين والمحجوبين)، والخاصة لأعضائها ومدعويها فقط */
async function canSee(r: Room, uid: string | null, adminRole: string | null) {
  if (hasPermission(adminRole, "live.moderate")) return true;
  if (!uid) return !r.isPrivate;
  if (r.hostId === uid) return true;
  const m = await memberOf(r.id, uid);
  if (m?.role === "banned") return false;
  if (r.isPrivate) return !!m;
  return !(await isBlockedEither(uid, r.hostId));
}

async function presentCount(roomId: string) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(VM)
    .where(and(eq(VM.roomId, roomId), isNotNull(VM.joinedAt), isNull(VM.leftAt), ne(VM.role, "banned")));
  return n;
}
async function presentMembers(roomId: string) {
  return db.select({ m: VM, user: userCard }).from(VM).innerJoin(U, eq(U.id, VM.userId))
    .where(and(eq(VM.roomId, roomId), isNotNull(VM.joinedAt), isNull(VM.leftAt), ne(VM.role, "banned")))
    .orderBy(asc(VM.seat), asc(VM.joinedAt)).limit(1000);
}
async function roomGames(roomId: string) {
  const GS = schema.gameSessions, GP = schema.gamePlayers;
  const rows = await db.select({ id: GS.id, status: GS.status, game: schema.games.slug, createdAt: GS.createdAt })
    .from(GS).innerJoin(schema.games, eq(schema.games.id, GS.gameId))
    .where(and(eq(GS.voiceRoomId, roomId), inArray(GS.status, ["waiting", "playing"])))
    .orderBy(desc(GS.createdAt)).limit(10);
  if (!rows.length) return [];
  const players = await db.select({ sessionId: GP.sessionId, seat: GP.seat, state: GP.state, user: userCard })
    .from(GP).innerJoin(U, eq(U.id, GP.userId)).where(inArray(GP.sessionId, rows.map((g) => g.id)));
  return rows.map((g) => ({
    ...g,
    players: players.filter((p) => p.sessionId === g.id).sort((a, b) => a.seat - b.seat).map((p) => ({ ...p.user, seat: p.seat, state: p.state })),
  }));
}
/** حالة الغرفة المشتركة بين جميع الحاضرين (بلا بيانات خاصة بشخص) */
async function snapshot(r: Room) {
  const [rows, games, host] = await Promise.all([presentMembers(r.id), roomGames(r.id), db.select(userCard).from(U).where(eq(U.id, r.hostId))]);
  return {
    room: { ...publicRoom(r), host: host[0] ?? null, present: rows.length },
    members: rows.map(({ m, user }) => ({
      ...user, role: r.hostId === m.userId ? "host" : m.role, seat: m.seat, handRaisedAt: m.handRaisedAt, mutedByMod: m.mutedByMod, joinedAt: m.joinedAt,
    })),
    games,
  };
}
async function detailFor(r: Room, uid: string | null, adminRole: string | null) {
  const snap = await snapshot(r);
  const m = uid ? await memberOf(r.id, uid) : null;
  const admin = hasPermission(adminRole, "live.moderate");
  const rank = admin ? 4 : rankOf(r, m);
  return {
    ...snap,
    me: uid ? {
      role: r.hostId === uid ? "host" : m?.role ?? null, seat: m?.seat ?? null, handRaised: !!m?.handRaisedAt, mutedByMod: m?.mutedByMod ?? false,
      present: isPresent(m), canModerate: rank >= 2, isHost: r.hostId === uid, isAdmin: admin,
    } : null,
  };
}
async function pushUpdate(roomId: string) {
  const [r] = await db.select().from(VR).where(eq(VR.id, roomId));
  if (r) emitToRoom(`voice:${roomId}`, "voice:update", await snapshot(r));
  void syncRoomSpeakers(roomId).catch(() => {});
}

/** يطابق صلاحية النشر في LiveKit مع حالة المقعد والكتم */
async function syncPublish(r: Room, userId: string, speak: boolean) {
  if (r.status !== "open") return;
  await rtcTry((svc) => svc.updateParticipant(r.roomName, userId, {
    permission: { canSubscribe: true, canPublish: speak, canPublishData: false, canPublishSources: speak ? [TrackSource.MICROPHONE] : [] },
  }));
  if (!speak) {
    // سحب الصلاحية يوقف النشر؛ ونكتم المسار صراحةً أيضاً حتى يسمع الجميع الصمت فوراً
    const p = await rtcTry((svc) => svc.getParticipant(r.roomName, userId));
    for (const t of p?.tracks ?? []) if (t.type === TrackType.AUDIO && !t.muted) await rtcTry((svc) => svc.mutePublishedTrack(r.roomName, userId, t.sid, true));
  }
}
async function tokenFor(r: Room, uid: string, username: string, m: Pick<Member, "seat" | "mutedByMod">) {
  const speak = canSpeak(m);
  return rtcToken({
    identity: uid, name: username, room: r.roomName, ttlSec: TOKEN_TTL_SEC,
    canPublish: speak, sources: speak ? [TrackSource.MICROPHONE] : [], canPublishData: false,
    metadata: JSON.stringify({ kind: "voice", roomId: r.id }),
  }).catch((e) => { if (e instanceof AppError && e.code === "rtc_not_configured") return null; throw e; });
}

/** يجلس المستخدم على المقعد المطلوب أو أول مقعد فارغ. القيد الفريد (room_id, seat) يمنع جلوس شخصين على مقعد واحد. */
async function takeSeat(r: Room, uid: string, seat: number | null) {
  const m = await memberOf(r.id, uid);
  if (!isPresent(m)) throw conflict("not_in_room");
  if (m.seat !== null && (seat === null || seat === m.seat)) return m.seat;
  const taken = new Set((await db.select({ s: VM.seat }).from(VM).where(and(eq(VM.roomId, r.id), isNotNull(VM.seat)))).map((x) => x.s));
  const isHost = r.hostId === uid;
  const want = seat ?? [...Array(r.seatCount).keys()].find((i) => (i > 0 || isHost) && !taken.has(i));
  if (want === undefined) throw conflict("room_full");
  if (want < 0 || want >= r.seatCount) throw badRequest("invalid_seat");
  if (want === 0 && !isHost) throw forbidden("host_seat");
  if (taken.has(want)) throw conflict("seat_taken");
  try {
    await db.update(VM).set({ seat: want, handRaisedAt: null }).where(and(eq(VM.roomId, r.id), eq(VM.userId, uid)));
  } catch (e) {
    if (pgCode(e) === "23505") throw conflict("seat_taken");
    throw e;
  }
  return want;
}

export async function closeRoom(roomId: string, reason: string) {
  const upd = await db.update(VR).set({ status: "closed", closedAt: new Date(), closedReason: reason }).where(and(eq(VR.id, roomId), eq(VR.status, "open"))).returning();
  if (!upd.length) return false;
  await db.update(VM).set({ leftAt: new Date(), seat: null, handRaisedAt: null }).where(and(eq(VM.roomId, roomId), isNotNull(VM.joinedAt), isNull(VM.leftAt)));
  emitToRoom(`voice:${roomId}`, "voice:closed", { roomId, reason });
  void syncRoomSpeakers(roomId).catch(() => {});
  await rtcDeleteRoom(upd[0].roomName);
  return true;
}

/** مغادرة: يُحرَّر المقعد وتُنزَل اليد، وتُغلق الغرفة عندما لا يبقى فيها أحد */
export async function leaveRoom(roomId: string, uid: string, reason: "left" | "disconnected" | "kicked" = "left") {
  const upd = await db.update(VM).set({ leftAt: new Date(), seat: null, handRaisedAt: null })
    .where(and(eq(VM.roomId, roomId), eq(VM.userId, uid), isNotNull(VM.joinedAt), isNull(VM.leftAt))).returning();
  if (!upd.length) return false;
  const [r] = await db.select().from(VR).where(eq(VR.id, roomId));
  if (!r || r.status !== "open") return true;
  emitToRoom(`voice:${roomId}`, "voice:presence", { roomId, userId: uid, action: "left", reason });
  if ((await presentCount(roomId)) === 0) await closeRoom(roomId, "empty");
  else await pushUpdate(roomId);
  return true;
}

const pendingLeave = new Map<string, NodeJS.Timeout>();

export default async function roomRoutes(app: FastifyInstance) {
  onSocket((socket, uid) => {
    socket.on("voice:subscribe", async (p: { roomId?: string }) => {
      if (!isUuid(p?.roomId)) return;
      const [r] = await db.select().from(VR).where(eq(VR.id, p.roomId));
      const adminRole = (socket.data.user as { adminRole?: string | null } | undefined)?.adminRole ?? null;
      if (r && (await canSee(r, uid, adminRole))) socket.join(`voice:${r.id}`);
    });
    socket.on("voice:unsubscribe", (p: { roomId?: string }) => { if (isUuid(p?.roomId)) socket.leave(`voice:${p.roomId}`); });
    socket.on("disconnect", () => {
      if (isOnline(uid)) return;
      clearTimeout(pendingLeave.get(uid));
      const t = setTimeout(async () => {
        pendingLeave.delete(uid);
        if (isOnline(uid)) return;
        const rows = await db.select({ roomId: VM.roomId }).from(VM).innerJoin(VR, eq(VR.id, VM.roomId))
          .where(and(eq(VM.userId, uid), isNotNull(VM.joinedAt), isNull(VM.leftAt), eq(VR.status, "open")));
        for (const x of rows) await leaveRoom(x.roomId, uid, "disconnected").catch(() => {});
      }, DISCONNECT_GRACE_MS);
      t.unref();
      pendingLeave.set(uid, t);
    });
  });

  app.post("/rooms", { preHandler: [requireVerified, notLimited], config: { rateLimit: { max: 20, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({
      title: z.string().trim().min(1).max(120), topic: z.string().trim().max(300).optional(),
      isPrivate: z.boolean().default(false), seatCount: z.number().int().min(2).max(12).default(8), seatMode: z.enum(["request", "free"]).default("request"),
    }), req.body);
    if ((await moderateText(`${b.title} ${b.topic ?? ""}`)).blocked) throw badRequest("content_policy_violation");
    const uid = me(req).id;
    const [open] = await db.select({ id: VR.id }).from(VR).where(and(eq(VR.hostId, uid), eq(VR.status, "open"))).limit(1);
    if (open) throw conflict("room_already_open", "You already host an open room", { roomId: open.id });
    const r = await db.transaction(async (tx) => {
      const [r] = await tx.insert(VR).values({ ...b, topic: b.topic || null, hostId: uid, roomName: `vr_${crypto.randomUUID()}` }).returning();
      await tx.insert(VM).values({ roomId: r.id, userId: uid, role: "host" });
      return r;
    });
    return { room: publicRoom(r) };
  });

  app.get("/rooms", { preHandler: optionalAuth }, async (req) => {
    const q = parse(z.object({ scope: z.enum(["public", "mine"]).default("public"), q: z.string().trim().max(60).optional() }), req.query);
    const uid = req.user?.id ?? null;
    if (q.scope === "mine" && !uid) return { items: [] };
    const present = sql<number>`(SELECT count(*)::int FROM voice_room_members m WHERE m.room_id = ${VR.id} AND m.joined_at IS NOT NULL AND m.left_at IS NULL AND m.role <> 'banned')`;
    const where = q.scope === "public"
      ? and(
        eq(VR.status, "open"), eq(VR.isPrivate, false),
        uid ? sql`NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${VR.hostId} AND b.blocked_id = ${uid}) OR (b.blocker_id = ${uid} AND b.blocked_id = ${VR.hostId}))` : undefined,
        uid ? sql`NOT EXISTS (SELECT 1 FROM voice_room_members bm WHERE bm.room_id = ${VR.id} AND bm.user_id = ${uid} AND bm.role = 'banned')` : undefined,
        q.q ? ilike(VR.title, `%${likeEscape(q.q)}%`) : undefined)
      : and(eq(VR.status, "open"), sql`(${VR.hostId} = ${uid} OR EXISTS (SELECT 1 FROM voice_room_members mm WHERE mm.room_id = ${VR.id} AND mm.user_id = ${uid} AND mm.role <> 'banned'))`);
    const rows = await db.select({ r: VR, host: userCard, present }).from(VR).innerJoin(U, eq(U.id, VR.hostId)).where(where).orderBy(desc(present), desc(VR.createdAt)).limit(50);
    const ids = rows.map((x) => x.r.id);
    const speakers = ids.length ? await db.select({ roomId: VM.roomId, user: userCard }).from(VM).innerJoin(U, eq(U.id, VM.userId))
      .where(and(inArray(VM.roomId, ids), isNotNull(VM.seat), isNull(VM.leftAt))).orderBy(asc(VM.seat)) : [];
    return { items: rows.map((x) => ({ ...publicRoom(x.r), host: x.host, present: x.present, speakers: speakers.filter((s) => s.roomId === x.r.id).slice(0, 6).map((s) => s.user) })) };
  });

  app.get("/rooms/:id", { preHandler: optionalAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await loadRoom(id);
    const uid = req.user?.id ?? null;
    if (uid && (await memberOf(id, uid))?.role === "banned") throw forbidden("banned_from_room");
    if (!(await canSee(r, uid, req.user?.adminRole ?? null))) throw notFound("room_not_found");
    return detailFor(r, uid, req.user?.adminRole ?? null);
  });

  app.post("/rooms/:id/join", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const u = me(req);
    const r = await openRoom(id);
    const admin = hasPermission(u.adminRole, "live.moderate");
    const before = await memberOf(id, u.id);
    if (before?.role === "banned") throw forbidden("banned_from_room");
    if (r.hostId !== u.id && !admin) {
      if (await isBlockedEither(u.id, r.hostId)) throw forbidden("blocked");
      if (r.isPrivate && !before) throw forbidden("private_room");
    }
    const wasPresent = isPresent(before);
    const role = r.hostId === u.id ? "host" : before && before.role !== "invited" ? before.role : "member";
    await db.insert(VM).values({ roomId: id, userId: u.id, role, joinedAt: new Date() })
      .onConflictDoUpdate({ target: [VM.roomId, VM.userId], set: { role, leftAt: null, ...(wasPresent ? {} : { joinedAt: new Date() }) } });
    if (r.hostId === u.id) await takeSeat(r, u.id, null).catch(() => null); // المضيف على مقعده (إن وُجد مقعد فارغ)
    const m = (await memberOf(id, u.id))!;
    const n = await presentCount(id);
    await db.update(VR).set({ peakListeners: sql`greatest(${VR.peakListeners}, ${n})`, ...(wasPresent ? {} : { totalJoins: sql`${VR.totalJoins} + 1` }) }).where(eq(VR.id, id));
    clearTimeout(pendingLeave.get(u.id));
    const rtc = await tokenFor(r, u.id, u.username, m);
    if (!wasPresent) emitToRoom(`voice:${id}`, "voice:presence", { roomId: id, userId: u.id, username: u.username, action: "joined" });
    await pushUpdate(id);
    return { rtc, ...(await detailFor(await loadRoom(id), u.id, u.adminRole)) };
  });

  app.post("/rooms/:id/leave", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await loadRoom(id);
    await leaveRoom(id, me(req).id, "left");
    await rtcTry((svc) => svc.removeParticipant(r.roomName, me(req).id));
    return { ok: true };
  });

  app.post("/rooms/:id/hand", { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { raised } = parse(z.object({ raised: z.boolean() }), req.body);
    await openRoom(id);
    const m = await memberOf(id, me(req).id);
    if (!isPresent(m)) throw conflict("not_in_room");
    if (raised && m.seat !== null) throw conflict("already_on_stage");
    await db.update(VM).set({ handRaisedAt: raised ? new Date() : null }).where(and(eq(VM.roomId, id), eq(VM.userId, m.userId)));
    if (raised) emitToRoom(`voice:${id}`, "voice:hand", { roomId: id, userId: m.userId, username: me(req).username });
    await pushUpdate(id);
    return { ok: true };
  });

  /** المستخدم نفسه: الجلوس على مقعد (في وضع المقاعد الحرة أو للمشرفين) أو النزول من المنصة */
  app.post("/rooms/:id/seat", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ action: z.enum(["take", "leave"]), seat: z.number().int().min(0).max(11).optional() }), req.body);
    const r = await openRoom(id);
    const a = await actorIn(req, r);
    if (!isPresent(a.m)) throw conflict("not_in_room");
    let seat: number | null = null;
    if (b.action === "take") {
      if (r.seatMode !== "free" && !a.isMod) throw forbidden("seat_requires_approval");
      seat = await takeSeat(r, a.uid, b.seat ?? null);
      await syncPublish(r, a.uid, !a.m.mutedByMod);
    } else {
      await db.update(VM).set({ seat: null }).where(and(eq(VM.roomId, id), eq(VM.userId, a.uid)));
      await syncPublish(r, a.uid, false);
    }
    await pushUpdate(id);
    return { ok: true, seat };
  });

  /** المشرفون: دعوة حاضر إلى المنصة (يُجلَس مباشرةً ويبقى ميكروفونه مغلقاً حتى يفتحه هو) أو إنزاله */
  app.post("/rooms/:id/stage", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ userId: z.string().uuid(), action: z.enum(["invite", "remove"]) }), req.body);
    const r = await openRoom(id);
    const a = await actorIn(req, r);
    if (!a.isMod) throw forbidden("not_moderator");
    const t = await memberOf(id, b.userId);
    if (!isPresent(t)) throw notFound("member_not_present");
    if (b.action === "invite") {
      const seat = await takeSeat(r, b.userId, null);
      await syncPublish(r, b.userId, !t.mutedByMod);
      emitToUser(b.userId, "voice:stage", { roomId: id, seat, by: a.uid });
    } else {
      if (b.userId !== a.uid) assertOutranks(a, r, t);
      await db.update(VM).set({ seat: null }).where(and(eq(VM.roomId, id), eq(VM.userId, b.userId)));
      await syncPublish(r, b.userId, false);
      emitToUser(b.userId, "voice:stage", { roomId: id, seat: null, by: a.uid });
    }
    await pushUpdate(id);
    return { ok: true };
  });

  /** كتم إجباري من المشرف: تُسحب صلاحية نشر الصوت حتى يُلغى الكتم */
  app.post("/rooms/:id/mute", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ userId: z.string().uuid(), muted: z.boolean() }), req.body);
    const r = await openRoom(id);
    const a = await actorIn(req, r);
    const t = await memberOf(id, b.userId);
    if (!t || t.role === "banned") throw notFound("member_not_found");
    assertOutranks(a, r, t);
    await db.update(VM).set({ mutedByMod: b.muted }).where(and(eq(VM.roomId, id), eq(VM.userId, b.userId)));
    await syncPublish(r, b.userId, t.seat !== null && !b.muted);
    emitToUser(b.userId, "voice:muted", { roomId: id, muted: b.muted, by: a.uid });
    await pushUpdate(id);
    return { ok: true };
  });

  /** المضيف (أو مشرف المنصة) يعيّن المشرفين */
  app.post("/rooms/:id/role", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ userId: z.string().uuid(), role: z.enum(["moderator", "member"]) }), req.body);
    const r = await openRoom(id);
    const a = await actorIn(req, r);
    if (a.rank < 3) throw forbidden("host_only");
    if (b.userId === r.hostId) throw badRequest("cannot_change_host");
    const t = await memberOf(id, b.userId);
    if (!t || t.role === "banned" || t.role === "invited") throw notFound("member_not_found");
    await db.update(VM).set({ role: b.role }).where(and(eq(VM.roomId, id), eq(VM.userId, b.userId)));
    emitToUser(b.userId, "voice:role", { roomId: id, role: b.role });
    await pushUpdate(id);
    return { ok: true };
  });

  /** إخراج من الغرفة، مع حظر اختياري يمنع العودة */
  app.post("/rooms/:id/kick", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ userId: z.string().uuid(), ban: z.boolean().default(false) }), req.body);
    const r = await openRoom(id);
    const a = await actorIn(req, r);
    const t = await memberOf(id, b.userId);
    if (!t) throw notFound("member_not_found");
    assertOutranks(a, r, t);
    if (b.ban) await db.update(VM).set({ role: "banned", seat: null, handRaisedAt: null, ...(isPresent(t) ? { leftAt: new Date() } : {}) }).where(and(eq(VM.roomId, id), eq(VM.userId, b.userId)));
    else if (isPresent(t)) await db.update(VM).set({ leftAt: new Date(), seat: null, handRaisedAt: null }).where(and(eq(VM.roomId, id), eq(VM.userId, b.userId)));
    await rtcTry((svc) => svc.removeParticipant(r.roomName, b.userId));
    emitToUser(b.userId, "voice:kicked", { roomId: id, banned: b.ban });
    if (b.ban) getIo()?.in(`user:${b.userId}`).socketsLeave(`voice:${id}`);
    if (isPresent(t)) emitToRoom(`voice:${id}`, "voice:presence", { roomId: id, userId: b.userId, action: "left", reason: b.ban ? "banned" : "kicked" });
    await pushUpdate(id);
    return { ok: true };
  });

  app.post("/rooms/:id/unban", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.body);
    const r = await loadRoom(id);
    const a = await actorIn(req, r);
    if (!a.isMod) throw forbidden("not_moderator");
    const upd = await db.update(VM).set({ role: "member" }).where(and(eq(VM.roomId, id), eq(VM.userId, userId), eq(VM.role, "banned"))).returning();
    if (!upd.length) throw notFound("not_banned");
    return { ok: true };
  });

  app.get("/rooms/:id/banned", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await loadRoom(id);
    if (!(await actorIn(req, r)).isMod) throw forbidden("not_moderator");
    return { items: await db.select(userCard).from(VM).innerJoin(U, eq(U.id, VM.userId)).where(and(eq(VM.roomId, id), eq(VM.role, "banned"))).limit(500) };
  });

  /** دعوة صديق: في الغرفة العامة لأي حاضر، وفي الخاصة للمشرفين فقط (الدعوة تمنح حق الدخول) */
  app.post("/rooms/:id/invite", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.body);
    const r = await openRoom(id);
    const a = await actorIn(req, r);
    if (!isPresent(a.m) && !a.admin) throw conflict("not_in_room");
    if (r.isPrivate && !a.isMod) throw forbidden("not_moderator");
    if (userId === a.uid) throw badRequest("cannot_target_self");
    const [target] = await db.select({ id: U.id }).from(U).where(and(eq(U.id, userId), eq(U.status, "active")));
    if (!target) throw notFound("user_not_found");
    if ((await isBlockedEither(a.uid, userId)) || (await isBlockedEither(r.hostId, userId))) throw forbidden("blocked");
    const t = await memberOf(id, userId);
    if (t?.role === "banned") throw forbidden("user_banned");
    if (!t) await db.insert(VM).values({ roomId: id, userId, role: "invited" }).onConflictDoNothing();
    await notify({ userId, type: "room_invite", actorId: a.uid, entityType: "voice_room", entityId: id, data: { title: r.title } });
    emitToUser(userId, "voice:invite", { roomId: id, title: r.title, from: a.uid, fromUsername: a.username });
    return { ok: true };
  });

  app.patch("/rooms/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      title: z.string().trim().min(1).max(120).optional(), topic: z.string().trim().max(300).nullable().optional(),
      isPrivate: z.boolean().optional(), seatMode: z.enum(["request", "free"]).optional(), seatCount: z.number().int().min(2).max(12).optional(),
    }), req.body);
    const r = await openRoom(id);
    if (!(await actorIn(req, r)).isMod) throw forbidden("not_moderator");
    if ((b.title || b.topic) && (await moderateText(`${b.title ?? ""} ${b.topic ?? ""}`)).blocked) throw badRequest("content_policy_violation");
    if (b.seatCount !== undefined) {
      const [{ max }] = await db.select({ max: sql<number | null>`max(${VM.seat})` }).from(VM).where(eq(VM.roomId, id));
      if (max !== null && max >= b.seatCount) throw conflict("seats_occupied");
    }
    const [u] = await db.update(VR).set({ ...b, ...(b.topic !== undefined ? { topic: b.topic || null } : {}) }).where(eq(VR.id, id)).returning();
    await pushUpdate(id);
    return { room: publicRoom(u) };
  });

  app.post("/rooms/:id/close", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await openRoom(id);
    const a = await actorIn(req, r);
    if (a.rank < 3) throw forbidden("host_only");
    await closeRoom(id, r.hostId === a.uid ? "host_closed" : "moderator_closed");
    if (r.hostId !== a.uid) await adminAudit(req, "voice_room.close", "voice_room", id);
    return { ok: true };
  });

  app.post("/rooms/:id/react", { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: "10 seconds" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { emoji } = parse(z.object({ emoji: z.enum(ROOM_REACTIONS) }), req.body);
    await openRoom(id);
    if (!isPresent(await memberOf(id, me(req).id))) throw conflict("not_in_room");
    emitToRoom(`voice:${id}`, "voice:reaction", { roomId: id, userId: me(req).id, emoji });
    return { ok: true };
  });

  /** لعبة بالأدوار بين حاضرَين في الغرفة؛ يتابعها بقية الحاضرين مباشرةً */
  app.post("/rooms/:id/games", { preHandler: requireVerified, config: { rateLimit: { max: 20, timeWindow: "10 minutes" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ slug: z.string().max(48), opponentId: z.string().uuid() }), req.body);
    await openRoom(id);
    if (!isPresent(await memberOf(id, me(req).id))) throw conflict("not_in_room");
    if (!isPresent(await memberOf(id, b.opponentId))) throw conflict("opponent_not_in_room");
    const session = await createTurnSession(me(req).id, b.slug, b.opponentId, id);
    await pushUpdate(id);
    return { session };
  });

  // ── الإدارة ──
  app.get("/admin/voice-rooms", { preHandler: requirePermission("live.monitor") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["open", "closed"]).default("open") }), req.query);
    const present = sql<number>`(SELECT count(*)::int FROM voice_room_members m WHERE m.room_id = ${VR.id} AND m.joined_at IS NOT NULL AND m.left_at IS NULL AND m.role <> 'banned')`;
    const rows = await db.select({ r: VR, host: userCard, present }).from(VR).innerJoin(U, eq(U.id, VR.hostId))
      .where(eq(VR.status, q.status)).orderBy(desc(VR.createdAt)).limit(100);
    return { items: rows.map((x) => ({ ...publicRoom(x.r), host: x.host, present: x.present })) };
  });
  app.post("/admin/voice-rooms/:id/close", { preHandler: requirePermission("live.moderate") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
    await loadRoom(id);
    await closeRoom(id, "moderation");
    await adminAudit(req, "voice_room.close", "voice_room", id, { reason });
    return { ok: true };
  });

  // ── أحداث LiveKit (Webhook) ── موقّعة بمفتاح LiveKit نفسه؛ تُبقي الحضور مطابقاً للاتصال الفعلي
  app.addContentTypeParser("application/webhook+json", { parseAs: "string" }, (_req, body, done) => done(null, body));
  app.post("/rtc/webhook", { config: { rateLimit: { max: 1200, timeWindow: "1 minute" } } }, async (req) => {
    if (!rtcConfigured()) throw unavailable("rtc_not_configured");
    const raw = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
    let ev;
    try { ev = await new WebhookReceiver(config.LIVEKIT_API_KEY!, config.LIVEKIT_API_SECRET!).receive(raw, req.headers.authorization); }
    catch { throw forbidden("invalid_signature"); }
    const roomName = ev.room?.name ?? "", identity = ev.participant?.identity ?? "";
    if (roomName.startsWith("vr_") && isUuid(identity)) {
      const [r] = await db.select().from(VR).where(eq(VR.roomName, roomName));
      if (r && ev.event === "participant_left") {
        // مهلة لإعادة الاتصال الكاملة (تبديل الشبكة): من عاد إلى غرفة LiveKit يحتفظ بمقعده
        const settle = async () => {
          if (config.RTC_LEAVE_GRACE_MS > 0 && (await rtcTry((svc) => svc.listParticipants(r.roomName)))?.some((x) => x.identity === identity)) return;
          await leaveRoom(r.id, identity, "disconnected");
        };
        if (config.RTC_LEAVE_GRACE_MS > 0) setTimeout(() => { settle().catch(() => {}); }, config.RTC_LEAVE_GRACE_MS).unref();
        else await settle();
      }
      if (r && ev.event === "participant_joined") {
        const m = await memberOf(r.id, identity);
        // من حُظر أو أُغلقت غرفته لا يبقى في LiveKit حتى لو احتفظ برمز قديم
        if (r.status !== "open" || !m || m.role === "banned") await rtcTry((svc) => svc.removeParticipant(r.roomName, identity));
        else if (!isPresent(m)) {
          await db.update(VM).set({ joinedAt: new Date(), leftAt: null }).where(and(eq(VM.roomId, r.id), eq(VM.userId, identity)));
          await pushUpdate(r.id);
        }
      }
    }
    if (roomName.startsWith("gr_") && isUuid(identity) && ev.event === "participant_joined") {
      // غرفة لعب: من حُظر أو أُغلقت غرفته لا يبقى في الصوت حتى لو احتفظ برمز قديم
      const [gr] = await db.select().from(schema.gameRooms).where(eq(schema.gameRooms.rtcRoom, roomName));
      const gm = gr ? (await db.select().from(schema.gameRoomMembers).where(and(eq(schema.gameRoomMembers.roomId, gr.id), eq(schema.gameRoomMembers.userId, identity))))[0] : undefined;
      if (!gr || gr.status === "closed" || gm?.state === "banned") await rtcTry((svc) => svc.removeParticipant(roomName, identity));
    }
    if (roomName.startsWith("call_") && isUuid(identity)) await rtcCallEvent(ev.event, roomName, identity);
    if (roomName.startsWith("live_") && isUuid(identity)) await rtcLiveEvent(ev.event, roomName, identity);
    return { ok: true };
  });
}
