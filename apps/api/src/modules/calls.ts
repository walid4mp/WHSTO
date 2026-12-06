import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import crypto from "node:crypto";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { emitToUser } from "../lib/realtime.js";
import { rtcToken, rtcDeleteRoom } from "../lib/rtc.js";
import { notify } from "../lib/notify.js";
import { requireMember } from "./messages.js";
import { userCard, isBlockedEither } from "../lib/social.js";

const CL = schema.calls, CP = schema.callParticipants;
export const RING_TIMEOUT_MS = 45_000;

async function callParty(id: string, uid: string) {
  const [c] = await db.select().from(CL).where(eq(CL.id, id));
  if (!c) throw notFound();
  const [p] = await db.select().from(CP).where(and(eq(CP.callId, id), eq(CP.userId, uid)));
  if (!p) throw notFound();
  return { c, p };
}
async function participants(id: string) { return db.select().from(CP).where(eq(CP.callId, id)); }
async function broadcast(id: string, event: string, data: unknown) { for (const p of await participants(id)) emitToUser(p.userId, event, data); }

export async function endCall(id: string, status: "ended" | "missed" | "declined" = "ended") {
  const upd = await db.update(CL).set({ status, endedAt: new Date() }).where(and(eq(CL.id, id), inArray(CL.status, ["ringing", "active"]))).returning();
  if (!upd.length) return;
  await db.update(CP).set({ leftAt: new Date() }).where(and(eq(CP.callId, id), isNull(CP.leftAt), eq(CP.state, "joined")));
  await broadcast(id, "call:ended", { callId: id, status });
  await rtcDeleteRoom(upd[0].roomName);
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
    if (busy) throw conflict("call_in_progress", busy.id);
    const room = `call_${crypto.randomUUID()}`;
    const token = await rtcToken({ identity: uid, name: me(req).username, room }); // يرمي 503 إن لم يُهيّأ LiveKit
    const [c] = await db.insert(CL).values({ conversationId: b.conversationId, initiatorId: uid, media: b.media, roomName: room }).returning();
    await db.insert(CP).values([{ callId: c.id, userId: uid, state: "joined", joinedAt: new Date() }, ...others.map((o) => ({ callId: c.id, userId: o.id }))]);
    const [caller] = await db.select(userCard).from(schema.users).where(eq(schema.users.id, uid));
    for (const o of others) emitToUser(o.id, "call:incoming", { callId: c.id, conversationId: b.conversationId, media: b.media, caller });
    setTimeout(async () => {
      const [cur] = await db.select().from(CL).where(eq(CL.id, c.id));
      if (cur?.status === "ringing") await endCall(c.id, "missed");
    }, RING_TIMEOUT_MS).unref();
    return { call: c, rtc: token };
  });

  app.post("/calls/:id/join", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const { c } = await callParty(id, uid);
    if (!["ringing", "active"].includes(c.status)) throw badRequest("call_not_active");
    const token = await rtcToken({ identity: uid, name: me(req).username, room: c.roomName });
    await db.update(CP).set({ state: "joined", joinedAt: new Date(), leftAt: null }).where(and(eq(CP.callId, id), eq(CP.userId, uid)));
    if (c.status === "ringing") await db.update(CL).set({ status: "active", startedAt: new Date() }).where(eq(CL.id, id));
    await broadcast(id, "call:joined", { callId: id, userId: uid });
    return { call: { ...c, status: "active" }, rtc: token };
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
    if (stillIn.length <= 1 || (c.status === "ringing" && c.initiatorId === me(req).id)) await endCall(id, c.status === "ringing" ? "missed" : "ended");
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
  app.get("/calls/history", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const rows = await db.select({ c: CL, myState: CP.state, initiator: userCard }).from(CP).innerJoin(CL, eq(CL.id, CP.callId)).innerJoin(schema.users, eq(schema.users.id, CL.initiatorId))
      .where(eq(CP.userId, uid)).orderBy(desc(CL.createdAt)).limit(100);
    return { items: rows.map((r) => ({ ...r.c, roomName: undefined, myState: r.myState, initiator: r.initiator, direction: r.c.initiatorId === uid ? "outgoing" : "incoming",
      durationSec: r.c.startedAt && r.c.endedAt ? Math.round((r.c.endedAt.getTime() - r.c.startedAt.getTime()) / 1000) : 0 })) };
  });
}
