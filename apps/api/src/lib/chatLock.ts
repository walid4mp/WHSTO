/**
 * قفل المحادثات الخاصة: رمز فتح قصير العمر مرتبط بالمستخدم والمحادثة معاً.
 * القفل حماية للخصوصية على الجهاز (إخفاء المعاينات والإشعارات وطلب PIN قبل العرض)، وليس تشفيراً للمحتوى.
 */
import type { FastifyRequest } from "fastify";
import { signPurpose, verifyPurpose } from "./auth.js";
import { AppError } from "./errors.js";

export const UNLOCK_TTL_SEC = 10 * 60;
const purpose = (conversationId: string) => `chatlock.${conversationId}`;

export async function unlockToken(userId: string, conversationId: string) {
  return { token: await signPurpose(userId, purpose(conversationId), UNLOCK_TTL_SEC), expiresAt: new Date(Date.now() + UNLOCK_TTL_SEC * 1000).toISOString() };
}

/** المحادثة المقفلة لا تُقرأ إلا مع رمز فتح صالح لهذه المحادثة وهذا المستخدم (ترويسة x-chat-unlock) */
export async function assertUnlocked(req: FastifyRequest, member: { locked?: boolean | null }, userId: string, conversationId: string) {
  if (!member.locked) return;
  const raw = req.headers["x-chat-unlock"];
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (!token) throw new AppError(423, "conversation_locked");
  try {
    if ((await verifyPurpose(token, purpose(conversationId))) === userId) return;
  } catch { /* رمز منتهٍ أو غير صالح */ }
  throw new AppError(423, "conversation_locked");
}
