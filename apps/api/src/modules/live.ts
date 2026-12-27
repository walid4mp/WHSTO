import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import crypto from "node:crypto";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, optionalAuth, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { AppError, badRequest, forbidden, notFound, conflict } from "../lib/errors.js";
import { rtcToken, rtcRemoveParticipant, rtcDeleteRoom, rtcTry } from "../lib/rtc.js";
import { emitToRoom, onSocket } from "../lib/realtime.js";
import { isBlockedEither, isFollowing, userCard } from "../lib/social.js";
import { notify } from "../lib/notify.js";
import { moderateText } from "../lib/moderation.js";
import { hasPermission } from "../lib/rbac.js";
import { notifyAvatar } from "../lib/avatarWatch.js";
import { hasBenefitSql, userHasBenefit } from "../lib/verification.js";
import { notLimited } from "../lib/safety.js";

const L = schema.liveStreams, LM = schema.liveMembers, LC = schema.liveComments;

async function loadLive(id: string) {
  const [l] = await db.select().from(L).where(eq(L.id, id));
  if (!l) throw notFound("live_not_found");
  return l;
}
async function role(liveId: string, uid: string) {
  const [m] = await db.select().from(LM).where(and(eq(LM.liveId, liveId), eq(LM.userId, uid)));
  return m?.role ?? null;
}
async function canModerate(l: typeof L.$inferSelect, uid: string, adminRole: string | null) {
  return l.hostId === uid || (await role(l.id, uid)) === "moderator" || hasPermission(adminRole, "live.moderate");
}
async function age(uid: string) {
  const [u] = await db.select({ b: schema.users.birthDate }).from(schema.users).where(eq(schema.users.id, uid));
  return u?.b ? Math.floor((Date.now() - new Date(u.b).getTime()) / (365.25 * 86400_000)) : 0;
}
async function viewerCount(id: string) {
  const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM live_members WHERE live_id = ${id} AND left_at IS NULL AND role IN ('viewer','guest','moderator')`)).rows as Array<{ n: number }>;
  return n;
}
function publicLive(l: typeof L.$inferSelect) { const { roomName, ...rest } = l; return rest; }

export async function endLive(id: string, reason = "host_ended") {
  const r = await db.update(L).set({ status: "ended", endedAt: new Date(), endedReason: reason }).where(and(eq(L.id, id), eq(L.status, "live"))).returning();
  if (!r.length) return;
  await db.update(LM).set({ leftAt: new Date() }).where(and(eq(LM.liveId, id), isNull(LM.leftAt)));
  emitToRoom(`live:${id}`, "live:ended", { liveId: id, reason });
  notifyAvatar(r[0].hostId);
  await rtcDeleteRoom(r[0].roomName);
}

export default async function liveRoutes(app: FastifyInstance) {
  // الانضمام إلى غرفة Socket.IO للبث لاستقبال التعليقات والهدايا لحظياً
  onSocket((socket, uid) => {
    socket.on("live:subscribe", async (p: { liveId?: string }) => {
      if (!p?.liveId || !/^[0-9a-f-]{36}$/.test(p.liveId)) return;
      const r = await role(p.liveId, uid);
      const [l] = await db.select({ hostId: L.hostId, likeCount: L.likeCount }).from(L).where(eq(L.id, p.liveId));
      if (!l || !(l.hostId === uid || (r && r !== "banned"))) return;
      socket.join(`live:${p.liveId}`);
      // لقطة فورية للمشترك نفسه: تحديث العدد عند انضمامه أُرسل قبل اشتراكه، فلا يراه إلا هكذا
      socket.emit("live:viewers", { liveId: p.liveId, count: await viewerCount(p.liveId) });
      socket.emit("live:likes", { liveId: p.liveId, total: l.likeCount });
    });
    socket.on("live:unsubscribe", (p: { liveId?: string }) => { if (p?.liveId) socket.leave(`live:${p.liveId}`); });
  });

  app.post("/live", { preHandler: [requireVerified, notLimited], config: { rateLimit: { max: 20, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({ title: z.string().trim().min(1).max(140), isPrivate: z.boolean().default(false), minAge: z.number().int().min(13).max(21).default(13), allowGifts: z.boolean().default(true), allowReplay: z.boolean().default(false), scheduledAt: z.string().datetime().optional() }), req.body);
    if ((await age(me(req).id)) < 18 && b.allowGifts) b.allowGifts = false; // القاصرون لا يستقبلون هدايا
    if ((await moderateText(b.title)).blocked) throw badRequest("content_policy_violation");
    const [l] = await db.insert(L).values({ ...b, hostId: me(req).id, roomName: `live_${crypto.randomUUID()}`, scheduledAt: b.scheduledAt ? new Date(b.scheduledAt) : null }).returning();
    return { live: publicLive(l) };
  });

  app.post("/live/:id/start", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const l = await loadLive(id);
    if (l.hostId !== me(req).id) throw forbidden();
    if (l.status === "ended") throw badRequest("live_ended");
    const [other] = await db.select({ id: L.id }).from(L).where(and(eq(L.hostId, me(req).id), eq(L.status, "live"), sql`${L.id} <> ${id}`));
    if (other) throw conflict("already_live", undefined, { liveId: other.id });
    const rtc = await rtcToken({ identity: me(req).id, name: me(req).username, room: l.roomName, metadata: JSON.stringify({ role: "host" }) });
    if (l.status === "scheduled") {
      await db.update(L).set({ status: "live", startedAt: new Date() }).where(eq(L.id, id));
      notifyAvatar(l.hostId);
      if (!l.isPrivate) {
        const followers = await db.select({ id: schema.follows.followerId }).from(schema.follows).where(and(eq(schema.follows.followeeId, l.hostId), eq(schema.follows.status, "accepted"))).limit(5000);
        for (const f of followers) await notify({ userId: f.id, type: "live_started", actorId: l.hostId, entityType: "live", entityId: id, data: { title: l.title } });
      }
    }
    return { live: publicLive({ ...l, status: "live" }), rtc };
  });

  app.get("/live", { preHandler: optionalAuth }, async (req) => {
    const { status } = parse(z.object({ status: z.enum(["live", "scheduled"]).default("live") }), req.query);
    const uid = req.user?.id;
    const rows = await db.select({ l: L, host: userCard }).from(L).innerJoin(schema.users, eq(schema.users.id, L.hostId))
      .where(and(eq(L.status, status), eq(L.isPrivate, false), uid ? sql`NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${L.hostId} AND b.blocked_id = ${uid}) OR (b.blocker_id = ${uid} AND b.blocked_id = ${L.hostId}))` : undefined))
      // بثوث أصحاب ميزة التوثيق liveExclusive تظهر أولاً في القائمة
      .orderBy(desc(hasBenefitSql(L.hostId, "liveExclusive")), status === "live" ? desc(L.viewerPeak) : L.scheduledAt).limit(50);
    const featured = new Set((await db.execute(sql`SELECT id FROM users WHERE id = ANY(${sql.param([...new Set(rows.map((r) => r.l.hostId))])}::uuid[]) AND ${hasBenefitSql(sql`users.id`, "liveExclusive")}`)).rows.map((r) => r.id as string));
    const out = [];
    for (const r of rows) out.push({ ...publicLive(r.l), host: r.host, featured: featured.has(r.l.hostId), viewers: status === "live" ? await viewerCount(r.l.id) : 0 });
    return { items: out };
  });
  app.get("/live/:id", { preHandler: optionalAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const l = await loadLive(id);
    const [host] = await db.select(userCard).from(schema.users).where(eq(schema.users.id, l.hostId));
    const myRole = req.user ? (l.hostId === req.user.id ? "host" : await role(id, req.user.id)) : null;
    if (l.isPrivate && !myRole) throw notFound("live_not_found");
    return { live: { ...publicLive(l), host, viewers: await viewerCount(id), myRole } };
  });

  app.post("/live/:id/join", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const l = await loadLive(id);
    if (l.status !== "live") throw badRequest("live_not_active");
    if (await isBlockedEither(uid, l.hostId)) throw forbidden("blocked");
    const r = await role(id, uid);
    if (r === "banned") throw forbidden("banned_from_live");
    if (l.isPrivate && !r) throw forbidden("private_live");
    if ((await age(uid)) < l.minAge) throw forbidden("age_restricted");
    const isPublisher = r === "guest";
    // بدون LiveKit يبقى المشاهد قادراً على التعليق والهدايا؛ يُعاد rtc = null بصراحة بدل ادعاء وجود بث مرئي
    const rtc = await rtcToken({ identity: uid, name: me(req).username, room: l.roomName, canPublish: isPublisher, canPublishData: true, metadata: JSON.stringify({ role: r ?? "viewer" }) })
      .catch((e) => { if (e instanceof AppError && e.code === "rtc_not_configured") return null; throw e; });
    const ins = await db.insert(LM).values({ liveId: id, userId: uid, role: r ?? "viewer" }).onConflictDoUpdate({ target: [LM.liveId, LM.userId], set: { leftAt: null } }).returning({ created: sql<boolean>`(xmax = 0)` });
    const vc = await viewerCount(id);
    await db.update(L).set({ viewerPeak: sql`greatest(${L.viewerPeak}, ${vc})`, totalViewers: ins[0]?.created ? sql`${L.totalViewers} + 1` : L.totalViewers }).where(eq(L.id, id));
    emitToRoom(`live:${id}`, "live:viewers", { liveId: id, count: vc });
    return { rtc, role: r ?? "viewer" };
  });
  app.post("/live/:id/leave", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.update(LM).set({ leftAt: new Date() }).where(and(eq(LM.liveId, id), eq(LM.userId, me(req).id)));
    emitToRoom(`live:${id}`, "live:viewers", { liveId: id, count: await viewerCount(id) });
    return { ok: true };
  });
  app.post("/live/:id/end", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const l = await loadLive(id);
    if (l.hostId !== me(req).id && !hasPermission(me(req).adminRole, "live.moderate")) throw forbidden();
    await endLive(id, l.hostId === me(req).id ? "host_ended" : "moderator_ended");
    return { ok: true };
  });
  app.patch("/live/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ title: z.string().trim().min(1).max(140), announcement: z.string().max(300).nullable(), allowGifts: z.boolean() }).partial(), req.body);
    const l = await loadLive(id);
    if (!(await canModerate(l, me(req).id, me(req).adminRole))) throw forbidden();
    const [u] = await db.update(L).set(b).where(eq(L.id, id)).returning();
    if (b.announcement !== undefined) emitToRoom(`live:${id}`, "live:announcement", { liveId: id, text: b.announcement });
    return { live: publicLive(u) };
  });

  // تثبيت تعليق أعلى البث: للمضيف صاحب ميزة liveExclusive فقط
  app.post("/live/:id/pin", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ commentId: z.string().uuid().nullable() }), req.body);
    const l = await loadLive(id);
    if (l.hostId !== me(req).id) throw forbidden();
    if (l.status !== "live") throw badRequest("live_not_active");
    let pinned: { id: string; body: string; user: { id: string; username: string; displayName: string } } | null = null;
    if (b.commentId) {
      if (!(await userHasBenefit(me(req).id, "liveExclusive"))) throw forbidden("verification_required");
      const [c] = await db.select({ id: LC.id, body: LC.body, uid: schema.users.id, username: schema.users.username, displayName: schema.users.displayName })
        .from(LC).innerJoin(schema.users, eq(schema.users.id, LC.userId)).where(and(eq(LC.id, b.commentId), eq(LC.liveId, id), eq(LC.removed, false)));
      if (!c) throw notFound();
      pinned = { id: c.id, body: c.body, user: { id: c.uid, username: c.username, displayName: c.displayName } };
    }
    await db.update(L).set({ pinnedComment: pinned }).where(eq(L.id, id));
    emitToRoom(`live:${id}`, "live:pinned", { liveId: id, comment: pinned });
    return { pinned };
  });

  // التعليقات والإعجابات
  app.get("/live/:id/comments", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const rows = await db.select({ id: LC.id, body: LC.body, createdAt: LC.createdAt, user: userCard, highlight: sql<boolean>`${hasBenefitSql(LC.userId, "liveExclusive")}` }).from(LC).innerJoin(schema.users, eq(schema.users.id, LC.userId))
      .where(and(eq(LC.liveId, id), eq(LC.removed, false))).orderBy(desc(LC.createdAt)).limit(100);
    return { items: rows.reverse() };
  });
  app.post("/live/:id/comments", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(300) }), req.body);
    const l = await loadLive(id);
    if (l.status !== "live") throw badRequest("live_not_active");
    const r = l.hostId === me(req).id ? "host" : await role(id, me(req).id);
    if (!r) throw forbidden("join_first");
    if (r === "banned") throw forbidden("banned_from_live");
    if ((await moderateText(body)).blocked) throw badRequest("content_policy_violation");
    const [c] = await db.insert(LC).values({ liveId: id, userId: me(req).id, body }).returning();
    const [user] = await db.select(userCard).from(schema.users).where(eq(schema.users.id, me(req).id));
    // تعليقات أصحاب ميزة liveExclusive تظهر بتمييز ذهبي
    const payload = { id: c.id, body, createdAt: c.createdAt, user, role: r, highlight: await userHasBenefit(me(req).id, "liveExclusive") };
    emitToRoom(`live:${id}`, "live:comment", payload);
    return { comment: payload };
  });
  app.delete("/live/:id/comments/:commentId", { preHandler: requireAuth }, async (req) => {
    const { id, commentId } = parse(z.object({ id: z.string().uuid(), commentId: z.string().uuid() }), req.params);
    const l = await loadLive(id);
    if (!(await canModerate(l, me(req).id, me(req).adminRole))) throw forbidden();
    await db.update(LC).set({ removed: true }).where(and(eq(LC.id, commentId), eq(LC.liveId, id)));
    emitToRoom(`live:${id}`, "live:comment-removed", { id: commentId });
    return { ok: true };
  });
  app.post("/live/:id/like", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { count } = parse(z.object({ count: z.number().int().min(1).max(20).default(1) }), req.body ?? {});
    const [l] = await db.update(L).set({ likeCount: sql`${L.likeCount} + ${count}` }).where(and(eq(L.id, id), eq(L.status, "live"))).returning({ likeCount: L.likeCount });
    if (!l) throw badRequest("live_not_active");
    emitToRoom(`live:${id}`, "live:likes", { liveId: id, total: l.likeCount, from: me(req).id });
    return { total: l.likeCount };
  });

  // الضيوف والمشرفون والحظر
  app.post("/live/:id/members/:userId/:action", { preHandler: requireAuth }, async (req) => {
    const { id, userId, action } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid(), action: z.enum(["invite_guest", "remove_guest", "make_moderator", "remove_moderator", "ban", "unban", "invite_private"]) }), req.params);
    const l = await loadLive(id);
    const isHost = l.hostId === me(req).id;
    if (!isHost && !(["ban", "unban"].includes(action) && (await canModerate(l, me(req).id, me(req).adminRole)))) throw forbidden();
    if (userId === l.hostId) throw badRequest("invalid_target");
    const newRole = { invite_guest: "invited", remove_guest: "viewer", make_moderator: "moderator", remove_moderator: "viewer", ban: "banned", unban: "viewer", invite_private: "viewer" }[action];
    if (action === "invite_guest") {
      const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM live_members WHERE live_id = ${id} AND role IN ('guest','invited')`)).rows as Array<{ n: number }>;
      if (n >= 8) throw badRequest("too_many_guests");
    }
    await db.insert(LM).values({ liveId: id, userId, role: newRole }).onConflictDoUpdate({ target: [LM.liveId, LM.userId], set: { role: newRole } });
    if (action === "ban" || action === "remove_guest") await rtcRemoveParticipant(l.roomName, userId);
    if (action === "invite_guest" || action === "invite_private") await notify({ userId, type: action === "invite_guest" ? "live_guest_invite" : "live_invite", actorId: l.hostId, entityType: "live", entityId: id, data: { invite: action, title: l.title } });
    emitToRoom(`live:${id}`, "live:member", { liveId: id, userId, role: newRole });
    return { ok: true, role: newRole };
  });
  app.post("/live/:id/guest/accept", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const l = await loadLive(id);
    if (l.status !== "live" || (await role(id, me(req).id)) !== "invited") throw badRequest("no_invitation");
    await db.update(LM).set({ role: "guest", leftAt: null }).where(and(eq(LM.liveId, id), eq(LM.userId, me(req).id)));
    const rtc = await rtcToken({ identity: me(req).id, name: me(req).username, room: l.roomName, metadata: JSON.stringify({ role: "guest" }) });
    emitToRoom(`live:${id}`, "live:member", { liveId: id, userId: me(req).id, role: "guest" });
    return { rtc };
  });
  app.get("/live/:id/viewers", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const rows = await db.select({ ...userCard, role: LM.role }).from(LM).innerJoin(schema.users, eq(schema.users.id, LM.userId))
      .where(and(eq(LM.liveId, id), isNull(LM.leftAt), sql`${LM.role} <> 'banned'`)).limit(500);
    return { items: rows };
  });
  app.get("/live/:id/ranking", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const rows = await db.select({ ...userCard, coins: sql<number>`sum(${schema.giftTransactions.coinsSpent})::int` }).from(schema.giftTransactions)
      .innerJoin(schema.users, eq(schema.users.id, schema.giftTransactions.senderId)).where(eq(schema.giftTransactions.liveId, id))
      .groupBy(schema.users.id).orderBy(desc(sql`sum(${schema.giftTransactions.coinsSpent})`)).limit(50);
    return { items: rows };
  });

  // مبارزات البث: النتيجة = قيمة الهدايا المستلمة خلال المبارزة
  app.post("/live/:id/battle", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { opponentLiveId } = parse(z.object({ opponentLiveId: z.string().uuid() }), req.body);
    const l = await loadLive(id);
    const o = await loadLive(opponentLiveId);
    if (l.hostId !== me(req).id) throw forbidden();
    if (l.status !== "live" || o.status !== "live" || l.battleWithId || o.battleWithId || id === opponentLiveId) throw badRequest("battle_unavailable");
    await notify({ userId: o.hostId, type: "live_battle", actorId: l.hostId, entityType: "live", entityId: id, data: { battleRequest: true, liveId: id } });
    return { ok: true, status: "requested" };
  });
  app.post("/live/:id/battle/accept", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { fromLiveId } = parse(z.object({ fromLiveId: z.string().uuid() }), req.body);
    const l = await loadLive(id);
    const o = await loadLive(fromLiveId);
    if (l.hostId !== me(req).id || l.status !== "live" || o.status !== "live" || l.battleWithId || o.battleWithId) throw badRequest("battle_unavailable");
    const startedAt = new Date();
    await db.update(L).set({ battleWithId: o.id }).where(eq(L.id, l.id));
    await db.update(L).set({ battleWithId: l.id }).where(eq(L.id, o.id));
    for (const x of [l.id, o.id]) emitToRoom(`live:${x}`, "live:battle", { a: l.id, b: o.id, startedAt, durationSec: 300 });
    return { ok: true };
  });
  app.get("/live/:id/battle", async (req) => {
    const { id } = parse(idParam, req.params);
    const l = await loadLive(id);
    if (!l.battleWithId) return { battle: null };
    const score = async (lid: string) => Number((((await db.execute(sql`SELECT coalesce(sum(coins_spent),0)::int AS s FROM gift_transactions WHERE live_id = ${lid} AND created_at > now() - interval '5 minutes'`)).rows[0]) as { s: number }).s);
    return { battle: { a: { liveId: l.id, score: await score(l.id) }, b: { liveId: l.battleWithId, score: await score(l.battleWithId) } } };
  });
  app.post("/live/:id/battle/end", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const l = await loadLive(id);
    if (l.hostId !== me(req).id || !l.battleWithId) throw badRequest("no_battle");
    await db.update(L).set({ battleWithId: null }).where(inArray(L.id, [l.id, l.battleWithId]));
    for (const x of [l.id, l.battleWithId]) emitToRoom(`live:${x}`, "live:battle-ended", { a: l.id, b: l.battleWithId });
    return { ok: true };
  });

  app.get("/live/:id/analytics", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const l = await loadLive(id);
    if (l.hostId !== me(req).id) throw forbidden();
    const [g] = (await db.execute(sql`SELECT count(*)::int AS gifts, coalesce(sum(coins_spent),0)::int AS coins, coalesce(sum(diamonds_credited),0)::int AS diamonds, count(DISTINCT sender_id)::int AS supporters FROM gift_transactions WHERE live_id = ${id}`)).rows;
    const [c] = (await db.execute(sql`SELECT count(*)::int AS comments FROM live_comments WHERE live_id = ${id}`)).rows;
    return { analytics: { status: l.status, startedAt: l.startedAt, endedAt: l.endedAt, durationSec: l.startedAt ? Math.round(((l.endedAt ?? new Date()).getTime() - l.startedAt.getTime()) / 1000) : 0, viewerPeak: l.viewerPeak, totalViewers: l.totalViewers, likes: l.likeCount, ...g, ...c } };
  });
}

/** مهلة عودة المضيف بعد انقطاع اتصاله (شبكة الجوال، الانتقال للخلفية) قبل إنهاء البث تلقائياً */
export const HOST_GRACE_MS = 90_000;
/** هل المضيف غائب فعلاً عن غرفة LiveKit؟ null = تعذّر التحقق (لا ننهي البث عند خطأ في الشبكة) */
async function hostGone(roomName: string, hostId: string): Promise<boolean | null> {
  const rooms = await rtcTry((svc) => svc.listRooms([roomName]));
  if (rooms === null) return null;
  if (!rooms.length) return true;
  const ps = await rtcTry((svc) => svc.listParticipants(roomName));
  return ps === null ? null : !ps.some((p) => p.identity === hostId);
}

/**
 * أحداث LiveKit لغرف البث (live_*): مغادرة المشاهد تُحدّث العدد فوراً، وانقطاع المضيف يُنهي البث
 * إن لم يعد خلال المهلة. والمحظور أو من انتهى بثّه لا يبقى في الغرفة برمز قديم.
 */
export async function rtcLiveEvent(event: string, roomName: string, identity: string, graceMs = HOST_GRACE_MS) {
  const [l] = await db.select().from(L).where(eq(L.roomName, roomName));
  if (!l) return;
  if (event === "participant_joined") {
    if (l.status !== "live" || (identity !== l.hostId && (await role(l.id, identity)) === "banned")) await rtcTry((svc) => svc.removeParticipant(roomName, identity));
    return;
  }
  if (event !== "participant_left" || l.status !== "live") return;
  if (identity === l.hostId) {
    setTimeout(async () => {
      const [cur] = await db.select({ status: L.status }).from(L).where(eq(L.id, l.id));
      if (cur?.status === "live" && (await hostGone(roomName, identity)) === true) await endLive(l.id, "host_disconnected");
    }, graceMs).unref();
    return;
  }
  const r = await db.update(LM).set({ leftAt: new Date() }).where(and(eq(LM.liveId, l.id), eq(LM.userId, identity), isNull(LM.leftAt))).returning({ u: LM.userId });
  if (r.length) emitToRoom(`live:${l.id}`, "live:viewers", { liveId: l.id, count: await viewerCount(l.id) });
}
