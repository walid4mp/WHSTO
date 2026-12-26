import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { tooMany } from "./errors.js";

/**
 * حد المحاولات الفاشلة لكل حساب، مستقل عن عنوان IP (الذي يمكن للمهاجم تبديله).
 * العدّ من سجل security_events نفسه: لا جدول ولا ترحيل جديد.
 */
export const LOGIN_MAX_FAILURES = 10;
export const LOGIN_WINDOW_MS = 15 * 60_000;

const E = schema.securityEvents;
/** أحداث تثبت أن صاحب الحساب نجح فتُصفّر العدّاد. تغيير كلمة المرور لا يصفّر عدّاد الخطوة الثانية */
const RESETS = {
  login_failed: ["login", "password_reset", "register_resumed"],
  mfa_failed: ["login"],
} as const;

/**
 * يحجز محاولة قبل التحقق: يسجلها فاشلة مقدماً داخل قفل، فلا تتجاوز الطلبات المتزامنة الحد.
 * عند النجاح يجب استدعاء succeeded() لحذف الحجز. يرمي 429 إن بلغ الحساب الحد.
 * الحساب غير الموجود يُعامل بالمعرّف المكتوب حتى لا يكشف الرد وجود الحساب من عدمه.
 */
export async function reserveAttempt(type: keyof typeof RESETS, who: { userId?: string | null; identifier?: string }, ip?: string, userAgent?: string) {
  const identifier = who.identifier?.trim().toLowerCase().slice(0, 64);
  const mine = who.userId ? eq(E.userId, who.userId) : and(isNull(E.userId), sql`${E.meta}->>'identifier' = ${identifier ?? ""}`);
  const id = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${type}:${who.userId ?? identifier ?? ""}`}, 0))`);
    const since = new Date(Date.now() - LOGIN_WINDOW_MS);
    const rows = await tx.select({ type: E.type, at: E.createdAt }).from(E)
      .where(and(mine, gt(E.createdAt, since), inArray(E.type, [type, ...RESETS[type]])));
    const resetAt = Math.max(0, ...rows.filter((r) => r.type !== type).map((r) => r.at.getTime()));
    const failures = rows.filter((r) => r.type === type && r.at.getTime() > resetAt).map((r) => r.at.getTime()).sort((a, b) => b - a);
    if (failures.length >= LOGIN_MAX_FAILURES) {
      const retryAfterSec = Math.max(1, Math.ceil((failures[LOGIN_MAX_FAILURES - 1] + LOGIN_WINDOW_MS - Date.now()) / 1000));
      throw tooMany("too_many_login_attempts", undefined, { retryAfterSec });
    }
    const [row] = await tx.insert(E).values({ userId: who.userId ?? null, type, ip, userAgent, meta: identifier ? { identifier } : {}, createdAt: new Date() }).returning({ id: E.id });
    return row.id;
  });
  return { succeeded: () => db.delete(E).where(eq(E.id, id)) };
}
