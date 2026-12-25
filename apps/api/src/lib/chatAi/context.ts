/**
 * السياق الآمن للذكاء الاصطناعي: الطريق الوحيد الذي تصل به رسائل المحادثة إلى أي مزوّد.
 * يستبعد دائماً:
 * - الرسائل المحذوفة، والمخفية عن المستخدم، والسابقة لانضمامه إلى المجموعة.
 * - الرسائل المحمية (عدد مشاهدات محدود أو تُحذف بعد الفتح) — محتواها لا يغادر الخادم إلا لعارضها.
 * - الرسائل المؤقتة (لها وقت انتهاء) — إرسالها لطرف خارجي يطيل عمرها خلافاً لرغبة المرسل.
 * - المواقع والاستطلاعات ورسائل النظام والوسائط بلا نص.
 * والمحادثة المقفلة لا تُقرأ إلا مع رمز فتح صالح (كقراءتها في التطبيق).
 */
import type { FastifyRequest } from "fastify";
import { and, desc, eq, gt, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.js";
import { assertUnlocked } from "../chatLock.js";
import { notFound, badRequest } from "../errors.js";
import { requireMember } from "../../modules/messages.js";
import type { AiSafeMessage, ChatAiContext } from "./types.js";

const MS = schema.messages, CV = schema.conversations;
export const AI_CONTEXT_MAX = 200;
const EXCLUDED_KINDS = ["system", "location", "poll"] as const;

/** شروط الرسالة الآمنة (مشتركة بين السياق والرسالة الواحدة) */
const safeWhere = (uid: string) => and(
  isNull(MS.deletedAt), isNull(MS.viewLimit), isNull(MS.expireAfterOpenSec), isNull(MS.expiresAt),
  sql`NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = ${MS.id} AND h.user_id = ${uid})`,
);

const toSafe = (uid: string) => (r: typeof MS.$inferSelect): AiSafeMessage => ({
  id: r.id, senderId: r.senderId, mine: r.senderId === uid, createdAt: r.createdAt.toISOString(), kind: r.kind,
  text: r.body ?? "", replyToId: r.replyToId, threadRootId: r.threadRootId,
});

async function memberSince(req: FastifyRequest, uid: string, conversationId: string) {
  const mem = await requireMember(conversationId, uid);
  await assertUnlocked(req, mem, uid, conversationId);
  const [conv] = await db.select({ t: CV.type }).from(CV).where(eq(CV.id, conversationId));
  return conv.t === "group" ? new Date(mem.joinedAt.getTime() - 1000) : new Date(0);
}

export async function aiSafeContext(req: FastifyRequest, uid: string, conversationId: string, opts: { limit?: number; locale?: string } = {}): Promise<ChatAiContext> {
  const since = await memberSince(req, uid, conversationId);
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), AI_CONTEXT_MAX);
  const rows = await db.select().from(MS).where(and(eq(MS.conversationId, conversationId), gt(MS.createdAt, since), safeWhere(uid),
    notInArray(MS.kind, [...EXCLUDED_KINDS]), sql`coalesce(length(trim(${MS.body})), 0) > 0`))
    .orderBy(desc(MS.createdAt), desc(MS.id)).limit(limit);
  return { userId: uid, conversationId, locale: opts.locale ?? "ar", messages: rows.reverse().map(toSafe(uid)) };
}

/** رسالة واحدة آمنة (للترجمة أو التفريغ). kinds يحدد الأنواع المقبولة */
export async function aiSafeMessage(req: FastifyRequest, uid: string, messageId: string, kinds?: string[]) {
  const [m] = await db.select().from(MS).where(eq(MS.id, messageId));
  if (!m) throw notFound("message_not_found");
  const since = await memberSince(req, uid, m.conversationId);
  const [ok] = await db.select({ id: MS.id }).from(MS).where(and(eq(MS.id, messageId), gt(MS.createdAt, since), safeWhere(uid),
    kinds ? inArray(MS.kind, kinds as (typeof m.kind)[]) : notInArray(MS.kind, [...EXCLUDED_KINDS])));
  if (!ok) throw badRequest("ai_not_allowed");
  return m;
}
