/**
 * رموز فتح المحادثات المقفلة: في الذاكرة فقط (لا تُحفظ في التخزين)، وتنتهي وحدها.
 * إغلاق التطبيق أو تحديث الصفحة يعيد طلب الرمز.
 */
const tokens = new Map<string, { token: string; exp: number }>();
export function setUnlock(conversationId: string, token: string, expiresAt: string) {
  tokens.set(conversationId, { token, exp: new Date(expiresAt).getTime() - 5000 });
}
export function clearUnlock(conversationId?: string) {
  if (conversationId) tokens.delete(conversationId); else tokens.clear();
}
export function isUnlocked(conversationId: string) {
  const x = tokens.get(conversationId);
  return !!x && x.exp > Date.now();
}
/** ترويسة الفتح لطلبات قراءة المحادثة (فارغة إن لم تُفتح أو انتهى الرمز) */
export function unlockHeaders(conversationId?: string | null): Record<string, string> | undefined {
  if (!conversationId) return undefined;
  const x = tokens.get(conversationId);
  return x && x.exp > Date.now() ? { "x-chat-unlock": x.token } : undefined;
}
