import { and, eq, gt, isNull, sql, desc } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { randomCode, sha256, safeEqual } from "./crypto.js";
import { badRequest, tooMany } from "./errors.js";
import { sendMail } from "./mailer.js";
import { sendSms } from "./sms.js";

type Purpose = (typeof schema.otpPurpose.enumValues)[number];
const TTL_MS = 10 * 60_000;
const MAX_SENDS_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

export async function issueOtp(opts: { target: string; purpose: Purpose; userId?: string | null; locale?: string; channel?: "email" | "sms"; meta?: Record<string, unknown> }) {
  const target = opts.target.toLowerCase();
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.otpCodes)
    .where(and(eq(schema.otpCodes.target, target), gt(schema.otpCodes.createdAt, new Date(Date.now() - 3600_000))));
  if (n >= MAX_SENDS_PER_HOUR) throw tooMany("otp_rate_limited");
  const code = randomCode(6);
  // إبطال الرموز السابقة لنفس الغرض
  await db.update(schema.otpCodes).set({ consumedAt: new Date() })
    .where(and(eq(schema.otpCodes.target, target), eq(schema.otpCodes.purpose, opts.purpose), isNull(schema.otpCodes.consumedAt)));
  await db.insert(schema.otpCodes).values({
    target, purpose: opts.purpose, userId: opts.userId ?? null, codeHash: sha256(`${target}:${code}`),
    expiresAt: new Date(Date.now() + TTL_MS), meta: opts.meta ?? {},
  });
  if ((opts.channel ?? "email") === "sms") await sendSms(opts.target, code, opts.locale);
  else await sendMail(opts.target, "otp", { code }, opts.locale);
}

/** يتحقق من الرمز ويستهلكه. يرمي خطأ عند الفشل. */
export async function consumeOtp(targetRaw: string, purpose: Purpose, code: string) {
  const target = targetRaw.toLowerCase();
  const [row] = await db.select().from(schema.otpCodes)
    .where(and(eq(schema.otpCodes.target, target), eq(schema.otpCodes.purpose, purpose), isNull(schema.otpCodes.consumedAt)))
    .orderBy(desc(schema.otpCodes.createdAt)).limit(1);
  if (!row || row.expiresAt < new Date()) throw badRequest("otp_expired");
  if (row.attempts >= MAX_ATTEMPTS) throw tooMany("otp_too_many_attempts");
  if (!safeEqual(row.codeHash, sha256(`${target}:${code}`))) {
    await db.update(schema.otpCodes).set({ attempts: row.attempts + 1 }).where(eq(schema.otpCodes.id, row.id));
    throw badRequest("otp_invalid");
  }
  await db.update(schema.otpCodes).set({ consumedAt: new Date() }).where(eq(schema.otpCodes.id, row.id));
  return row;
}
