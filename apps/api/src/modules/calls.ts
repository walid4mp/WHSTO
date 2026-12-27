import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import crypto from "node:crypto";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { emitToUser } from "../lib/realtime.js";
import { rtcToken, rtcDeleteRoom, rtcTry } from "../lib/rtc.js";
import { notify } from "../lib/notify.js";
import { hydrateMessages, requireMember } from "./messages.js";
import { social } from "../lib/social-settings.js";
import { userCard, isBlockedEither } from "../lib/social.js";
import { sendPush } from "../lib/push.js";
import { config } from "../config.js";

const CL = schema.calls, CP = schema.callParticipants;
export const RING_TIMEOUT_MS = Number(process.env.CALL_RING_TIMEOUT_MS) || 45_000;
/** إعادة إرسال الدعوة (عبر الاتصال المباشر والإشعار) لمن لم يؤكد جهازه وصولها بعد، حتى انتهاء مهلة الرنين */
export const RING_RETRY_MS = Number(process.env.CALL_RING_RETRY_MS) || 6_000;

async function callParty(id: string, uid: string) {
  const [c] = await db.select().from(CL).where(eq(CL.id, id));
  if (!c) throw notFound();
  const [p] = await db.select().from(CP).where(and(eq(CP.callId, id), eq(CP.userId, uid)));
  if (!p) throw notFound();
  return { c, p };
}
async function participants(id: string) { return db.select().from(CP).where(eq(CP.callId, id)); }
async function broadcast(id: string, event: string, data: unknown) { for (const p of await participants(id)) emitToUser(p.userId, event, data); }

type EndReason = "hangup" | "no_answer" | "declined" | "disconnected" | "cancelled" | "unreachable";
const defaultReason = (s: "ended" | "missed" | "declined"): EndReason => (s === "missed" ? "no_answer" : s === "declined" ? "declined" : "hangup");

/**
 * بطاقة المكالمة داخل المحادثة (مثل Messenger): رسالة من نوع call مرسلها من بدأ المكالمة، تُكتب مرة واحدة عند الانتهاء.
 * كل طرف يعرضها من منظوره (صادرة/واردة/فائتة) اعتماداً على initiatorId.
 */
export async function logCallMessage(c: typeof CL.$inferSelect) {
  if (!c.conversationId || !(await social("social.calls")).logInChat) return;
  const durationSec = c.startedAt && c.endedAt ? Math.max(0, Math.round((c.endedAt.getTime() - c.startedAt.getTime()) / 1000)) : 0;
  const [msg] = await db.insert(schema.messages).values({
    conversationId: c.conversationId, senderId: c.initiatorId, kind: "call", clientId: `call:${c.id}`,
    meta: { callId: c.id, media: c.media, status: c.status, reason: c.endReason, durationSec, initiatorId: c.initiatorId, answered: !!c.startedAt },
  }).onConflictDoNothing().returning();
  if (!msg) return;
  await db.update(schema.conversations).set({ lastMessageAt: msg.createdAt }).where(eq(schema.conversations.id, c.conversationId));
  await db.update(schema.conversationMembers).set({ lastReadAt: msg.createdAt }).where(and(eq(schema.conversationMembers.conversationId, c.conversationId), eq(schema.conversationMembers.userId, c.initiatorId)));
  const members = await db.select({ id: schema.conversationMembers.userId }).from(schema.conversationMembers).where(and(eq(schema.conversationMembers.conversationId, c.conversationId), isNull(schema.conversationMembers.leftAt)));
  for (const m of members) { const [h] = await hydrateMessages([msg], m.id); emitToUser(m.id, "message:new", h); }
}

export async function endCall(id: string, status: "ended" | "missed" | "declined" = "ended", reason: EndReason = defaultReason(status)) {
  const upd = await db.update(CL).set({ status, endedAt: new Date(), endReason: reason }).where(and(eq(CL.id, id), inArray(CL.status, ["ringing", "active"]))).returning();
  if (!upd.length) return;
  await db.update(CP).set({ leftAt: new Date() }).where(and(eq(CP.callId, id), isNull(CP.leftAt), eq(CP.state, "joined")));
  await broadcast(id, "call:ended", { callId: id, status, reason });
  await rtcDeleteRoom(upd[0].roomName);
  await logCallMessage(upd[0]).catch((e) => console.error("[calls] log message failed", e instanceof Error ? e.message : e));
  if (status === "missed") for (const p of await participants(id)) if (p.userId !== upd[0].initiatorId && p.state === "invited")
    await notify({ userId: p.userId, type: "call_missed", actorId: upd[0].initiatorId, entityType: "call", entityId: id, data: { media: upd[0].media } });
}

export default async function callRoutes(app: FastifyInstance) {
  app.post("/calls", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req) => {
    const b = parse(z.object({ conversationId: z.string().uuid(), media: z.enum(["voice", "video"]) }), req.body);
    const uid = me(req).id;
    await requireMember(b.conversationId, uid);
    const members = (await db.select({ id: schema.conversationMembers.userId, isRequest: schema.conversationMembers.isRequest }).from(schema.conversationMembers)
      .where(and(eq(schema.conversationMembers.conversationId, b.conversationId), isNull(schema.conversationMembers.leftAt))));
    const others = members.filter((m) => m.id !== uid);
    if (!others.length) throw badRequest("no_participants");
    if (others.some((o) => o.isRequest)) throw forbidden("message_request_pending");
    for (const o of others) if (await isBlockedEither(uid, o.id)) throw forbidden("blocked");
    const [busy] = await db.select({ id: CL.id }).from(CL).where(and(eq(CL.conversationId, b.conversationId), inArray(CL.status, ["ringing", "active"])));
    if (busy) throw conflict("call_in_progress", undefined, { callId: busy.id });
    const room = `call_${crypto.randomUUID()}`;
    const token = await rtcToken({ identity: uid, name: me(req).username, room }); // يرمي 503 إن لم يُهيّأ LiveKit
    const [c] = await db.insert(CL).values({ conversationId: b.conversationId, initiatorId: uid, media: b.media, roomName: room }).returning();
    await db.insert(CP).values([{ callId: c.id, userId: uid, state: "joined", joinedAt: new Date() }, ...others.map((o) => ({ callId: c.id, userId: o.id }))]);
    const [caller] = await db.select(userCard).from(schema.users).where(eq(schema.users.id, uid));
    for (const o of others) {
      emitToUser(o.id, "call:incoming", { callId: c.id, conversationId: b.conversationId, media: b.media, caller, group: others.length > 1 });
      // إشعار الهاتف عندما يكون التطبيق في الخلفية؛ لا يُخزَّن كإشعار (المكالمة الفائتة وحدها تُخزَّن)
      sendPush(o.id, { type: "call_incoming", actorId: uid, entityType: "call", entityId: c.id }).catch(() => {});
    }
    // المدعو غير متصل أو لم تصله الدعوة بعد: نعيد إرسالها دورياً حتى يؤكد جهازه أنه يرن أو تنتهي المهلة
    const incoming = { callId: c.id, conversationId: b.conversationId, media: b.media, caller, group: others.length > 1 };
    const retry = setInterval(async () => {
      try {
        const [cur] = await db.select({ status: CL.status }).from(CL).where(eq(CL.id, c.id));
        if (cur?.status !== "ringing") { clearInterval(retry); return; }
        const pending = await db.select({ userId: CP.userId }).from(CP).where(and(eq(CP.callId, c.id), eq(CP.state, "invited"), isNull(CP.ringingAt)));
        for (const p of pending) {
          emitToUser(p.userId, "call:incoming", incoming);
          sendPush(p.userId, { type: "call_incoming", actorId: uid, entityType: "call", entityId: c.id }).catch(() => {});
        }
      } catch { /* المحاولة التالية */ }
    }, RING_RETRY_MS);
    retry.unref();
    setTimeout(async () => {
      clearInterval(retry);
      const [cur] = await db.select().from(CL).where(eq(CL.id, c.id));
      if (cur?.status !== "ringing") return;
      // لم يرن أي جهاز طوال المهلة = تعذّر الوصول؛ رنّ ولم يُجب أحد = لم يتم الرد
      const [rang] = await db.select({ x: CP.userId }).from(CP).where(and(eq(CP.callId, c.id), isNotNull(CP.ringingAt))).limit(1);
      await endCall(c.id, "missed", rang ? "no_answer" : "unreachable");
    }, RING_TIMEOUT_MS).unref();
    const { roomName: _r, ...pub } = c; // eslint-disable-line @typescript-eslint/no-unused-vars
    return { call: pub, rtc: token };
  });

  // جهاز المدعو استلم الدعوة وبدأ يرن فعلاً: يتحول عرض المتصل من «جارٍ الاتصال…» إلى «يرن الآن…»
  app.post("/calls/:id/ringing", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const { c, p } = await callParty(id, uid);
    if (c.status !== "ringing" || uid === c.initiatorId || p.state !== "invited") return { ok: true, ringing: false };
    const upd = await db.update(CP).set({ ringingAt: new Date() }).where(and(eq(CP.callId, id), eq(CP.userId, uid), isNull(CP.ringingAt))).returning();
    if (upd.length) await broadcast(id, "call:ringing", { callId: id, userId: uid });
    return { ok: true, ringing: true };
  });

  app.post("/calls/:id/join", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const { c } = await callParty(id, uid);
    if (!["ringing", "active"].includes(c.status)) throw badRequest("call_not_active");
    const token = await rtcToken({ identity: uid, name: me(req).username, room: c.roomName });
    await db.update(CP).set({ state: "joined", joinedAt: new Date(), leftAt: null }).where(and(eq(CP.callId, id), eq(CP.userId, uid)));
    // إعادة دخول المتصل نفسه (بعد انقطاع أو فتح الشاشة من جديد) لا تعني أن أحداً ردّ
    const answered = c.status === "ringing" && uid !== c.initiatorId;
    if (answered) await db.update(CL).set({ status: "active", startedAt: new Date() }).where(eq(CL.id, id));
    await broadcast(id, "call:joined", { callId: id, userId: uid });
    const { roomName, ...pub } = c; // eslint-disable-line @typescript-eslint/no-unused-vars
    return { call: { ...pub, status: answered ? "active" : c.status }, rtc: token };
  });
  app.post("/calls/:id/decline", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { c } = await callParty(id, me(req).id);
    await db.update(CP).set({ state: "declined" }).where(and(eq(CP.callId, id), eq(CP.userId, me(req).id)));
    const ps = await participants(id);
    if (c.status === "ringing" && ps.filter((p) => p.userId !== c.initiatorId).every((p) => p.state === "declined")) await endCall(id, "declined");
    else await broadcast(id, "call:declined", { callId: id, userId: me(req).id });
    return { ok: true };
  });
  app.post("/calls/:id/leave", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { c } = await callParty(id, me(req).id);
    await db.update(CP).set({ state: "left", leftAt: new Date(), screenSharing: false }).where(and(eq(CP.callId, id), eq(CP.userId, me(req).id)));
    const stillIn = (await participants(id)).filter((p) => p.state === "joined");
    // المتصل أغلق قبل الرد: مكالمة ملغاة تظهر للطرف الآخر «فائتة»
    if (stillIn.length <= 1 || (c.status === "ringing" && c.initiatorId === me(req).id)) await endCall(id, c.status === "ringing" ? "missed" : "ended", c.status === "ringing" ? (c.initiatorId === me(req).id ? "cancelled" : "no_answer") : "hangup");
    else await broadcast(id, "call:left", { callId: id, userId: me(req).id });
    return { ok: true };
  });
  app.post("/calls/:id/screen-share", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { sharing } = parse(z.object({ sharing: z.boolean() }), req.body);
    const { c, p } = await callParty(id, me(req).id);
    if (c.status !== "active" || p.state !== "joined") throw badRequest("not_in_call");
    await db.update(CP).set({ screenSharing: sharing }).where(and(eq(CP.callId, id), eq(CP.userId, me(req).id)));
    await broadcast(id, "call:screen-share", { callId: id, userId: me(req).id, sharing });
    return { ok: true };
  });
  // المكالمات الجارية أو التي ترنّ لي الآن: يعرضها التطبيق عند فتحه من الخلفية أو من إشعار
  app.get("/calls/active", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const rows = await db.select({ c: CL, myState: CP.state, initiator: userCard }).from(CP).innerJoin(CL, eq(CL.id, CP.callId)).innerJoin(schema.users, eq(schema.users.id, CL.initiatorId))
      .where(and(eq(CP.userId, uid), inArray(CL.status, ["ringing", "active"]), inArray(CP.state, ["invited", "joined"]))).orderBy(desc(CL.createdAt)).limit(5);
    return { items: rows.map((r) => ({ ...r.c, roomName: undefined, myState: r.myState, initiator: r.initiator, direction: r.c.initiatorId === uid ? "outgoing" : "incoming" })) };
  });
  app.get("/calls/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { c, p } = await callParty(id, me(req).id);
    const ps = await db.select({ ...userCard, state: CP.state, screenSharing: CP.screenSharing, joinedAt: CP.joinedAt, ringingAt: CP.ringingAt }).from(CP).innerJoin(schema.users, eq(schema.users.id, CP.userId)).where(eq(CP.callId, id));
    const { roomName, ...call } = c; // eslint-disable-line @typescript-eslint/no-unused-vars
    return { call, participants: ps, me: { state: p.state } };
  });
  app.get("/calls/history", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const rows = await db.select({ c: CL, myState: CP.state, initiator: userCard }).from(CP).innerJoin(CL, eq(CL.id, CP.callId)).innerJoin(schema.users, eq(schema.users.id, CL.initiatorId))
      .where(eq(CP.userId, uid)).orderBy(desc(CL.createdAt)).limit(100);
    return { items: rows.map((r) => ({ ...r.c, roomName: undefined, myState: r.myState, initiator: r.initiator, direction: r.c.initiatorId === uid ? "outgoing" : "incoming",
      endReason: r.c.endReason, durationSec: r.c.startedAt && r.c.endedAt ? Math.round((r.c.endedAt.getTime() - r.c.startedAt.getTime()) / 1000) : 0 })) };
  });
}

/**
 * أحداث LiveKit لغرف المكالمات (call_*): من انقطع اتصاله نهائياً (إغلاق التطبيق مثلاً) يُسجَّل خروجه بعد مهلة قصيرة
 * إن لم يعد إلى الغرفة، وتنتهي المكالمة إن لم يبق فيها إلا شخص واحد. ومن لم يعد طرفاً نشطاً لا يبقى في الغرفة برمز قديم.
 */
export async function rtcCallEvent(event: string, roomName: string, identity: string, graceMs = config.RTC_LEAVE_GRACE_MS) {
  const [c] = await db.select().from(CL).where(eq(CL.roomName, roomName));
  if (!c) return;
  const [p] = await db.select().from(CP).where(and(eq(CP.callId, c.id), eq(CP.userId, identity)));
  if (event === "participant_joined" && (!p || !["ringing", "active"].includes(c.status) || !["joined", "invited"].includes(p.state))) {
    await rtcTry((svc) => svc.removeParticipant(roomName, identity));
    return;
  }
  if (event !== "participant_left" || !p || p.state !== "joined" || !["ringing", "active"].includes(c.status)) return;
  const settle = async () => {
    const [cur] = await db.select({ state: CP.state, status: CL.status }).from(CP).innerJoin(CL, eq(CL.id, CP.callId)).where(and(eq(CP.callId, c.id), eq(CP.userId, identity)));
    if (!cur || cur.state !== "joined" || !["ringing", "active"].includes(cur.status)) return; // غادر عبر الواجهة أو انتهت المكالمة
    // عاد بعد إعادة اتصال كاملة (هوية نفسها في الغرفة)؛ تعذّر التحقق = نحتسب الخروج كي لا تبقى مكالمة معلّقة
    if (graceMs > 0) {
      const ps = await rtcTry((svc) => svc.listParticipants(roomName));
      if (ps?.some((x) => x.identity === identity)) return;
    }
    await db.update(CP).set({ state: "left", leftAt: new Date(), screenSharing: false }).where(and(eq(CP.callId, c.id), eq(CP.userId, identity)));
    const stillIn = (await participants(c.id)).filter((x) => x.state === "joined");
    if (stillIn.length <= 1) await endCall(c.id, cur.status === "ringing" ? "missed" : "ended", "disconnected");
    else await broadcast(c.id, "call:left", { callId: c.id, userId: identity });
  };
  if (graceMs > 0) setTimeout(() => { settle().catch(() => {}); }, graceMs).unref();
  else await settle();
}
