import { and, eq, gt, isNull, lt, ne, sql, desc } from "drizzle-orm";
import { db, schema, type DBOrTx } from "../db/index.js";
import { randomCode, sha256, safeEqual } from "./crypto.js";
import { AppError, badRequest, tooMany } from "./errors.js";
import { sendMail } from "./mailer.js";
import { sendSms } from "./sms.js";

type Purpose = (typeof schema.otpPurpose.enumValues)[number];
export const OTP_TTL_MS = 10 * 60_000;
/** أقل مدة بين رمزين لنفس الغرض والعنوان */
export const OTP_RESEND_COOLDOWN_MS = 60_000;
const MAX_SENDS_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

export type OtpIssue = { channel: "email" | "sms"; sent: boolean; expiresInSec: number; resendAfterSec: number };

/** آخر رمز صالح (غير مستهلك وغير منتهٍ) لنفس العنوان والغرض */
export async function activeOtp(targetRaw: string, purpose: Purpose, q: DBOrTx = db) {
  const [row] = await q.select({ createdAt: schema.otpCodes.createdAt, expiresAt: schema.otpCodes.expiresAt }).from(schema.otpCodes)
    .where(and(eq(schema.otpCodes.target, targetRaw.toLowerCase()), eq(schema.otpCodes.purpose, purpose), isNull(schema.otpCodes.consumedAt), gt(schema.otpCodes.expiresAt, new Date())))
    .orderBy(desc(schema.otpCodes.createdAt)).limit(1);
  if (!row) return null;
  const now = Date.now();
  return {
    expiresInSec: Math.max(0, Math.ceil((row.expiresAt.getTime() - now) / 1000)),
    resendAfterSec: Math.max(0, Math.ceil((row.createdAt.getTime() + OTP_RESEND_COOLDOWN_MS - now) / 1000)),
  };
}

/**
 * يصدر رمزاً ويرسله. لا يُعتبر الرمز صادراً إلا بعد نجاح الإرسال: عند الفشل يُحذف صفّه
 * (فلا يُحتسب في الحد ولا يُبطل رمزاً سابقاً وصل فعلاً) ويُرمى خطأ 503 واضح.
 * - skipIfRecent: إن أُرسل رمز قبل أقل من دقيقة نُعيد حالته بدل الرفض (لاستئناف التسجيل).
 * - tx: لتنفيذه داخل معاملة التسجيل فيُلغى إنشاء الحساب إن تعذّر الإرسال.
 */
export async function issueOtp(opts: { target: string; purpose: Purpose; userId?: string | null; locale?: string; channel?: "email" | "sms"; meta?: Record<string, unknown>; tx?: DBOrTx; skipIfRecent?: boolean }): Promise<OtpIssue> {
  const q = opts.tx ?? db;
  const channel = opts.channel ?? "email";
  const target = opts.target.toLowerCase();
  const active = await activeOtp(target, opts.purpose, q);
  if (active && active.resendAfterSec > 0) {
    if (opts.skipIfRecent) return { channel, sent: false, ...active };
    throw new AppError(429, "otp_resend_cooldown", undefined, { retryAfterSec: active.resendAfterSec });
  }
  const [{ n, oldest }] = await q.select({ n: sql<number>`count(*)::int`, oldest: sql<string | null>`min(${schema.otpCodes.createdAt})` }).from(schema.otpCodes)
    .where(and(eq(schema.otpCodes.target, target), gt(schema.otpCodes.createdAt, new Date(Date.now() - 3600_000))));
  if (n >= MAX_SENDS_PER_HOUR) {
    const retryAfterSec = oldest ? Math.max(60, Math.ceil((new Date(oldest).getTime() + 3600_000 - Date.now()) / 1000)) : 3600;
    throw new AppError(429, "otp_rate_limited", undefined, { retryAfterSec });
  }
  const code = randomCode(6);
  const [row] = await q.insert(schema.otpCodes).values({
    target, purpose: opts.purpose, userId: opts.userId ?? null, codeHash: sha256(`${target}:${code}`),
    expiresAt: new Date(Date.now() + OTP_TTL_MS), meta: opts.meta ?? {},
  }).returning({ id: schema.otpCodes.id });
  try {
    if (channel === "sms") await sendSms(opts.target, code, opts.locale);
    else await sendMail(opts.target, opts.purpose === "verify_email" ? "verify_email" : opts.purpose === "reset_password" ? "password_reset" : "otp", { code }, opts.locale);
  } catch (e) {
    await q.delete(schema.otpCodes).where(eq(schema.otpCodes.id, row.id)).catch(() => {});
    if (e instanceof AppError) throw e;
    throw new AppError(503, channel === "sms" ? "sms_delivery_failed" : "mail_delivery_failed");
  }
  // إبطال الرموز السابقة لنفس الغرض بعد نجاح إرسال الجديد فقط
  await q.update(schema.otpCodes).set({ consumedAt: new Date() })
    .where(and(eq(schema.otpCodes.target, target), eq(schema.otpCodes.purpose, opts.purpose), isNull(schema.otpCodes.consumedAt), ne(schema.otpCodes.id, row.id)));
  return { channel, sent: true, expiresInSec: OTP_TTL_MS / 1000, resendAfterSec: OTP_RESEND_COOLDOWN_MS / 1000 };
}

/** يتحقق من الرمز ويستهلكه. يرمي خطأ عند الفشل. */
export async function consumeOtp(targetRaw: string, purpose: Purpose, code: string) {
  const target = targetRaw.toLowerCase();
  const [row] = await db.select().from(schema.otpCodes)
    .where(and(eq(schema.otpCodes.target, target), eq(schema.otpCodes.purpose, purpose), isNull(schema.otpCodes.consumedAt)))
    .orderBy(desc(schema.otpCodes.createdAt)).limit(1);
  if (!row || row.expiresAt < new Date()) throw badRequest("otp_expired");
  const C = schema.otpCodes;
  // تُحجز المحاولة في القاعدة قبل المقارنة: الطلبات المتزامنة لا تتجاوز الحد
  const reserved = await db.update(C).set({ attempts: sql`${C.attempts} + 1` })
    .where(and(eq(C.id, row.id), isNull(C.consumedAt), lt(C.attempts, MAX_ATTEMPTS))).returning({ id: C.id });
  if (!reserved.length) throw tooMany("otp_too_many_attempts");
  if (!safeEqual(row.codeHash, sha256(`${target}:${code}`))) throw badRequest("otp_invalid");
  const used = await db.update(C).set({ consumedAt: new Date() }).where(and(eq(C.id, row.id), isNull(C.consumedAt))).returning({ id: C.id });
  if (!used.length) throw badRequest("otp_expired"); // استُخدم الرمز نفسه في طلب متزامن
  return row;
}
