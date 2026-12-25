/**
 * أدوات المحادثة: الاستطلاعات والرسائل المجدولة.
 * - الاستطلاع رسالة من نوع poll، وتصويت كل عضو يُحفظ في chat_poll_votes ويُبث لحظياً (poll:update).
 * - الرسالة المجدولة نص يرسله الخادم في وقته عبر sendMessage، فتمر بنفس فحوص العضوية والحظر والإشراف.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { AppError, badRequest, forbidden, notFound } from "../lib/errors.js";
import { emitToUser } from "../lib/realtime.js";
import { moderateText } from "../lib/moderation.js";
import { activeMemberIds, pollViews, sendMessage } from "./messages.js";

const P = schema.chatPolls, V = schema.chatPollVotes, SM = schema.scheduledMessages;
/** أقرب موعد مقبول للجدولة، وأبعده */
export const SCHEDULE_MIN_MS = 60_000;
export const SCHEDULE_MAX_MS = 365 * 86400_000;
const MAX_PENDING_PER_CHAT = 50;

async function isMember(conversationId: string, uid: string) {
  return (await activeMemberIds(conversationId)).includes(uid);
}

/** يبث حالة الاستطلاع المحدثة لكل عضو (كل واحد بعرضه: اختياراته الخاصة) */
async function broadcastPoll(messageId: string, conversationId: string) {
  for (const uid of await activeMemberIds(conversationId)) {
    const poll = (await pollViews([messageId], uid)).get(messageId);
    if (poll) emitToUser(uid, "poll:update", { conversationId, messageId, poll });
  }
}

/** يرسل الرسائل المجدولة التي حان وقتها (يُستدعى من مهام الخلفية). يعيد عدد ما أُرسل */
export async function sendDueScheduled(limit = 100) {
  // ما عَلِق في «sending» (توقف الخادم أثناء الإرسال) يعود للانتظار؛ clientId يمنع تكرار الرسالة إن كانت أُرسلت
  await db.execute(sql`UPDATE scheduled_messages SET status = 'pending' WHERE status = 'sending' AND updated_at < now() - interval '2 minutes'`).catch(() => {});
  // حجز ذري: لا يرسل خادمان الرسالة نفسها مرتين
  const due = (await db.execute(sql`
    UPDATE scheduled_messages SET status = 'sending', updated_at = now()
    WHERE id IN (SELECT id FROM scheduled_messages WHERE status = 'pending' AND send_at <= now() ORDER BY send_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING id, conversation_id AS "conversationId", sender_id AS "senderId", body, reply_to_id AS "replyToId"`).catch(() => null))?.rows as Array<{ id: string; conversationId: string; senderId: string; body: string; replyToId: string | null }> | undefined;
  let sent = 0;
  for (const r of due ?? []) {
    try {
      const m = await sendMessage(r.conversationId, r.senderId, { body: r.body, replyToId: r.replyToId ?? undefined, clientId: `sched:${r.id}` });
      await db.update(SM).set({ status: "sent", sentMessageId: m.id, error: null, updatedAt: new Date() }).where(eq(SM.id, r.id));
      emitToUser(r.senderId, "scheduled:update", { id: r.id, conversationId: r.conversationId, status: "sent", messageId: m.id });
      sent++;
    } catch (e) {
      const code = e instanceof AppError ? e.code : "send_failed";
      await db.update(SM).set({ status: "failed", error: code.slice(0, 64), updatedAt: new Date() }).where(eq(SM.id, r.id));
      emitToUser(r.senderId, "scheduled:update", { id: r.id, conversationId: r.conversationId, status: "failed", error: code });
    }
  }
  return sent;
}

export default async function chatTools(app: FastifyInstance) {
  // ── الاستطلاعات ──
  app.post("/conversations/:id/poll", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const b = parse(z.object({
      question: z.string().trim().min(1).max(300),
      options: z.array(z.string().trim().min(1).max(100)).min(2).max(12),
      multiple: z.boolean().default(false),
      anonymous: z.boolean().default(false),
      // مدة التصويت بالدقائق (اختيارية، حتى 30 يوماً)
      durationMin: z.number().int().min(5).max(43200).optional(),
      clientId: z.string().max(64).optional(),
    }), req.body);
    const opts = b.options.map((o) => o.replace(/\s+/g, " "));
    if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) throw badRequest("duplicate_options");
    for (const t of [b.question, ...opts]) if ((await moderateText(t)).blocked) throw badRequest("content_policy_violation");
    const message = await sendMessage(id, uid, {
      kind: "poll", body: b.question, clientId: b.clientId,
      afterInsert: async (m) => {
        await db.insert(P).values({ messageId: m.id, question: b.question, options: opts, multiple: b.multiple, anonymous: b.anonymous, closesAt: b.durationMin ? new Date(Date.now() + b.durationMin * 60_000) : null });
      },
    });
    return { message };
  });

  app.post("/messages/:id/vote", { preHandler: requireVerified, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const { options } = parse(z.object({ options: z.array(z.number().int().min(0).max(11)).max(12) }), req.body);
    const [row] = await db.select({ p: P, conversationId: schema.messages.conversationId, deletedAt: schema.messages.deletedAt, expiresAt: schema.messages.expiresAt })
      .from(P).innerJoin(schema.messages, eq(schema.messages.id, P.messageId)).where(eq(P.messageId, id));
    if (!row || row.deletedAt || (row.expiresAt && row.expiresAt <= new Date())) throw notFound();
    if (!(await isMember(row.conversationId, uid))) throw forbidden("not_member");
    if (row.p.closedAt || (row.p.closesAt && row.p.closesAt <= new Date())) throw badRequest("poll_closed");
    const picked = [...new Set(options)];
    if (picked.some((o) => o >= row.p.options.length)) throw badRequest("invalid_option");
    if (!row.p.multiple && picked.length > 1) throw badRequest("single_choice");
    // استبدال تصويت هذا العضو بالكامل (قائمة فارغة = سحب التصويت)
    await db.transaction(async (tx) => {
      await tx.delete(V).where(and(eq(V.messageId, id), eq(V.userId, uid)));
      if (picked.length) await tx.insert(V).values(picked.map((option) => ({ messageId: id, option, userId: uid })));
    });
    await broadcastPoll(id, row.conversationId);
    return { poll: (await pollViews([id], uid)).get(id) };
  });

  app.post("/messages/:id/poll/close", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const [row] = await db.select({ senderId: schema.messages.senderId, conversationId: schema.messages.conversationId, closedAt: P.closedAt })
      .from(P).innerJoin(schema.messages, eq(schema.messages.id, P.messageId)).where(eq(P.messageId, id));
    if (!row) throw notFound();
    if (row.senderId !== uid) throw forbidden("not_owner");
    if (!row.closedAt) await db.update(P).set({ closedAt: new Date() }).where(eq(P.messageId, id));
    await broadcastPoll(id, row.conversationId);
    return { poll: (await pollViews([id], uid)).get(id) };
  });

  // ── الرسائل المجدولة (يراها صاحبها فقط حتى تُرسل) ──
  const schedBody = z.object({
    body: z.string().trim().min(1).max(4000),
    sendAt: z.coerce.date(),
    replyToId: z.string().uuid().optional(),
  });
  const checkWhen = (d: Date) => {
    const dt = d.getTime() - Date.now();
    if (Number.isNaN(dt) || dt < SCHEDULE_MIN_MS - 5000) throw badRequest("schedule_too_soon");
    if (dt > SCHEDULE_MAX_MS) throw badRequest("schedule_too_far");
  };
  const view = (r: typeof SM.$inferSelect) => ({ id: r.id, conversationId: r.conversationId, body: r.body, replyToId: r.replyToId, sendAt: r.sendAt, status: r.status, error: r.error, sentMessageId: r.sentMessageId, createdAt: r.createdAt });

  app.post("/conversations/:id/scheduled", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const b = parse(schedBody, req.body);
    if (!(await isMember(id, uid))) throw forbidden("not_member");
    checkWhen(b.sendAt);
    if ((await moderateText(b.body)).blocked) throw badRequest("content_policy_violation");
    if (b.replyToId) {
      const [rep] = await db.select({ c: schema.messages.conversationId }).from(schema.messages).where(eq(schema.messages.id, b.replyToId));
      if (rep?.c !== id) throw badRequest("invalid_reply");
    }
    const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM scheduled_messages WHERE conversation_id = ${id} AND sender_id = ${uid} AND status = 'pending'`)).rows as Array<{ n: number }>;
    if (n >= MAX_PENDING_PER_CHAT) throw badRequest("too_many_scheduled");
    const [row] = await db.insert(SM).values({ conversationId: id, senderId: uid, body: b.body, sendAt: b.sendAt, replyToId: b.replyToId ?? null }).returning();
    return { item: view(row) };
  });

  app.get("/conversations/:id/scheduled", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    if (!(await isMember(id, uid))) throw forbidden("not_member");
    const rows = await db.select().from(SM).where(and(eq(SM.conversationId, id), eq(SM.senderId, uid), inArray(SM.status, ["pending", "failed"]))).orderBy(asc(SM.sendAt)).limit(100);
    return { items: rows.map(view) };
  });

  app.patch("/scheduled/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const b = parse(schedBody.partial().omit({ replyToId: true }), req.body);
    if (b.sendAt) checkWhen(b.sendAt);
    if (b.body && (await moderateText(b.body)).blocked) throw badRequest("content_policy_violation");
    // يمكن تعديل المعلّقة، أو إعادة جدولة ما فشل
    const [row] = await db.update(SM).set({ ...b, status: "pending", error: null, updatedAt: new Date() })
      .where(and(eq(SM.id, id), eq(SM.senderId, uid), inArray(SM.status, ["pending", "failed"]), ...(b.sendAt ? [] : [sql`${SM.sendAt} > now()`]))).returning();
    if (!row) throw notFound();
    return { item: view(row) };
  });

  app.delete("/scheduled/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await db.update(SM).set({ status: "cancelled", updatedAt: new Date() })
      .where(and(eq(SM.id, id), eq(SM.senderId, me(req).id), inArray(SM.status, ["pending", "failed"]))).returning({ id: SM.id });
    if (!r.length) throw notFound();
    return { ok: true };
  });

  /** إرسال الآن بدل الانتظار */
  app.post("/scheduled/:id/send", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await db.update(SM).set({ sendAt: new Date(), status: "pending", error: null, updatedAt: new Date() })
      .where(and(eq(SM.id, id), eq(SM.senderId, me(req).id), inArray(SM.status, ["pending", "failed"]))).returning({ id: SM.id });
    if (!r.length) throw notFound();
    await sendDueScheduled(20);
    const [row] = await db.select().from(SM).where(eq(SM.id, id));
    return { item: view(row) };
  });
}

