import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { OAuth2Client } from "google-auth-library";
import { generateSecret, generateURI, verify as verifyTotp } from "otplib";
import { db, schema, type DBOrTx } from "../db/index.js";
import { config } from "../config.js";
import {
  createSession, hashPassword, verifyPassword, requireAuth, me, signPurpose, verifyPurpose, signAccess,
} from "../lib/auth.js";
import { parse, zPassword, zUsername, zLocale, zPhone, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound, unauthorized } from "../lib/errors.js";
import { activeOtp, consumeOtp, issueOtp } from "../lib/otp.js";
import { audit, securityEvent } from "../lib/audit.js";
import { encrypt, decrypt, randomToken, sha256 } from "../lib/crypto.js";
import { sendMail } from "../lib/mailer.js";
import { checkAccountDelete, eraseAccountData } from "../lib/account-hooks.js";
import { reserveAttempt } from "../lib/login-guard.js";
import { GENDERS, detectCountry, pickAvatar } from "../lib/identity.js";
import { matchNewPhone } from "./discovery.js";

const mailTime = () => `${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`;
const maskEmail = (e: string) => { const [n, d] = e.split("@"); return `${n.slice(0, 1)}***@${d ?? ""}`; };
/** وصف مختصر للجهاز من user-agent دون تخزين أو إرسال السلسلة كاملة */
function deviceLabel(ua: string | undefined, name?: string | null) {
  if (name) return name.slice(0, 60);
  const s = ua ?? "";
  const br = /Edg\//.test(s) ? "Edge" : /OPR\//.test(s) ? "Opera" : /Chrome\//.test(s) ? "Chrome" : /Firefox\//.test(s) ? "Firefox" : /Safari\//.test(s) ? "Safari" : /okhttp|Expo|WHSTO/i.test(s) ? "WHSTO app" : "Browser";
  const os = /Android/.test(s) ? "Android" : /iPhone|iPad|iOS/.test(s) ? "iOS" : /Windows/.test(s) ? "Windows" : /Mac OS/.test(s) ? "macOS" : /Linux/.test(s) ? "Linux" : "";
  return os ? `${br} · ${os}` : br;
}
const maskIp = (ip: string) => (ip.includes(".") ? ip.split(".").slice(0, 2).join(".") + ".x.x" : ip.split(":").slice(0, 3).join(":") + ":…");
/**
 * دخول من جهاز جديد: لا جلسة سابقة (حتى المنتهية) لهذا الحساب بنفس وصف الجهاز. أول جلسة للحساب لا تُعد جديدة.
 * يُرسل بريد «تسجيل دخول جديد» دون انتظار ودون إفشال الدخول إن تعذّر الإرسال.
 */
async function alertNewDevice(u: { id: string; email: string | null; locale: string | null }, req: { headers: Record<string, unknown>; ip: string }, sid: string, deviceName?: string) {
  if (!u.email) return;
  const ua = String(req.headers["user-agent"] ?? "").slice(0, 500);
  const S = schema.sessions;
  const prior = await db.select({ id: S.id, ua: S.userAgent, dn: S.deviceName }).from(S).where(and(eq(S.userId, u.id), ne(S.id, sid))).limit(200);
  if (!prior.length) return;
  const label = deviceLabel(ua, deviceName);
  if (prior.some((p) => deviceLabel(p.ua ?? undefined, p.dn) === label)) return;
  sendMail(u.email, "new_login", { device: label, ip: maskIp(req.ip), time: mailTime() }, u.locale ?? "ar").catch(() => {});
}

const U = schema.users;
const otpLimit = { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } };
const REFRESH_GRACE_MS = 2 * 60_000;
const loginLimit = { config: { rateLimit: { max: 20, timeWindow: "15 minutes" } } };

function ageFrom(birth: string) {
  const b = new Date(birth), n = new Date();
  let a = n.getUTCFullYear() - b.getUTCFullYear();
  if (n.getUTCMonth() < b.getUTCMonth() || (n.getUTCMonth() === b.getUTCMonth() && n.getUTCDate() < b.getUTCDate())) a--;
  return a;
}

async function findByIdentifier(identifier: string) {
  const id = identifier.trim();
  const where = id.includes("@") ? sql`lower(${U.email}) = lower(${id})`
    : id.startsWith("+") ? eq(U.phone, id) : sql`lower(${U.username}) = lower(${id})`;
  const [u] = await db.select().from(U).where(where).limit(1);
  return u;
}

export async function bootstrapUserRows(userId: string, q: DBOrTx = db) {
  await q.insert(schema.userSettings).values({ userId }).onConflictDoNothing();
  await q.insert(schema.wallets).values({ userId }).onConflictDoNothing();
}

/** رمز خطأ قيد التفرد في Postgres واسم القيد (لتحديد الحقل المكرر عند سباق تسجيلين) */
function uniqueViolation(e: unknown): string | null {
  const c = (e as { cause?: { code?: string; constraint?: string } }).cause ?? (e as { code?: string; constraint?: string });
  return c?.code === "23505" ? (c.constraint ?? "") : null;
}

export function publicSelf(u: typeof U.$inferSelect) {
  return {
    id: u.id, username: u.username, displayName: u.displayName, email: u.email, phone: u.phone,
    bio: u.bio, avatarUrl: u.avatarUrl, coverUrl: u.coverUrl, website: u.website, location: u.location, showProfileViews: u.showProfileViews, locale: u.locale,
    emailVerified: !!u.emailVerifiedAt, phoneVerified: !!u.phoneVerifiedAt, totpEnabled: u.totpEnabled,
    isPrivate: u.isPrivate, verifiedType: u.verifiedType, adminRole: u.adminRole, isVip: u.isVip,
    xp: u.xp, level: u.level, followerCount: u.followerCount + (u.followerBoost ?? 0), followingCount: u.followingCount,
    postCount: u.postCount, birthDate: u.birthDate, createdAt: u.createdAt, hasPassword: !!u.passwordHash,
    gender: u.gender, country: u.country, countrySource: u.countrySource, avatarAssetId: u.avatarAssetId,
  };
}

/** إيقاف مؤقت لم تنتهِ مدته (نفس شرط التحقق في كل طلب) */
const suspendedNow = (u: { status: string; suspendedUntil: Date | null }) => u.status === "suspended" && (!u.suspendedUntil || u.suspendedUntil > new Date());

export default async function authRoutes(app: FastifyInstance) {
  // ── التسجيل ──
  // لا يُحفظ الحساب إلا بعد نجاح إرسال رمز التحقق (معاملة واحدة)، وحساب غير مؤكد بنفس البريد
  // وكلمة المرور يُستأنف بإرسال رمز جديد بدل رسالة "موجود مسبقاً".
  app.post("/auth/register", otpLimit, async (req) => {
    const b = parse(z.object({
      email: z.string().trim().email().max(254).optional(),
      phone: zPhone.optional(),
      password: zPassword,
      username: zUsername,
      displayName: z.string().trim().min(1).max(64),
      birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      locale: zLocale.default("ar"),
      deviceName: z.string().max(120).optional(),
      acceptTerms: z.literal(true),
      // اختياريان لتوافق إصدارات التطبيق القديمة
      gender: z.enum(GENDERS).optional(),
      deviceRegion: z.string().trim().length(2).optional(),
    }).refine((v) => v.email || v.phone, "email_or_phone_required"), req.body);
    if (ageFrom(b.birthDate) < 13) throw badRequest("age_requirement", "Minimum age is 13");
    const channel = b.email ? "email" : "sms";
    const contactTaken = b.email ? "email_taken" : "phone_taken";

    // 1) حساب موجود بنفس البريد/الهاتف
    const [existing] = await db.select().from(U).where(b.email ? sql`lower(${U.email}) = lower(${b.email})` : eq(U.phone, b.phone!)).limit(1);
    if (existing) {
      const verified = b.email ? !!existing.emailVerifiedAt : !!existing.phoneVerifiedAt;
      if (verified || existing.status === "deleted") throw conflict(contactTaken);
      if (existing.status === "banned") throw forbidden("account_banned");
      // غير مؤكد: نفس الشخص إن طابقت كلمة المرور؛ وإلا نوجهه لتسجيل الدخول أو استعادة كلمة المرور
      const attempt = await reserveAttempt("login_failed", { userId: existing.id, identifier: b.email ?? b.phone }, req.ip, req.headers["user-agent"]);
      if (!(await verifyPassword(existing.passwordHash, b.password))) throw conflict(b.email ? "email_pending_verification" : "phone_pending_verification");
      await attempt.succeeded();
      if (b.username.toLowerCase() !== existing.username.toLowerCase()) {
        const [taken] = await db.select({ id: U.id }).from(U).where(and(sql`lower(${U.username}) = lower(${b.username})`, ne(U.id, existing.id))).limit(1);
        if (taken) throw conflict("username_taken");
      }
      const verification = await issueOtp({ target: (b.email ?? b.phone)!, purpose: b.email ? "verify_email" : "verify_phone", userId: existing.id, locale: b.locale, channel, skipIfRecent: true });
      let u = existing;
      try {
        [u] = await db.update(U).set({ username: b.username, displayName: b.displayName, birthDate: b.birthDate, locale: b.locale, ...(b.gender && !existing.gender ? { gender: b.gender } : {}), updatedAt: new Date() }).where(eq(U.id, existing.id)).returning();
      } catch (e) { if (uniqueViolation(e) !== null) throw conflict("username_taken"); throw e; }
      await bootstrapUserRows(u.id);
      await securityEvent(u.id, "register_resumed", req.ip, req.headers["user-agent"]);
      const tokens = await createSession(u.id, req, b.deviceName);
      return { user: publicSelf(u), ...tokens, resumed: true, verification };
    }

    // 2) اسم المستخدم
    const [taken] = await db.select({ id: U.id }).from(U).where(sql`lower(${U.username}) = lower(${b.username})`).limit(1);
    if (taken) throw conflict("username_taken");

    // 3) الإنشاء والإرسال في معاملة واحدة: فشل الإرسال يلغي الحساب فلا تبقى حسابات يتيمة
    const passwordHash = await hashPassword(b.password);
    const superadmin = !!(b.email && config.BOOTSTRAP_SUPERADMIN_EMAIL && b.email.toLowerCase() === config.BOOTSTRAP_SUPERADMIN_EMAIL.toLowerCase());
    let created: { u: typeof U.$inferSelect; verification: Awaited<ReturnType<typeof issueOtp>> };
    try {
      const geo = detectCountry(req, b.deviceRegion);
      created = await db.transaction(async (tx) => {
        const av = await pickAvatar(b.gender, tx);
        const [u] = await tx.insert(U).values({
          email: b.email ?? null, phone: b.phone ?? null, passwordHash, username: b.username,
          displayName: b.displayName, birthDate: b.birthDate, locale: b.locale,
          adminRole: superadmin ? "super_admin" : null,
          gender: b.gender ?? null, country: geo.country, countrySource: geo.source, signupCountry: geo.country,
          avatarUrl: av?.url ?? null, avatarAssetId: av?.id ?? null,
        }).returning();
        await bootstrapUserRows(u.id, tx);
        const verification = await issueOtp({ target: (b.email ?? b.phone)!, purpose: b.email ? "verify_email" : "verify_phone", userId: u.id, locale: b.locale, channel, tx });
        return { u, verification };
      });
    } catch (e) {
      const c = uniqueViolation(e);
      if (c !== null) throw conflict(c.includes("username") ? "username_taken" : contactTaken);
      throw e;
    }
    const { u, verification } = created;
    await securityEvent(u.id, "register", req.ip, req.headers["user-agent"]);
    if (superadmin) await audit({ actorId: u.id, action: "bootstrap_super_admin", targetType: "user", targetId: u.id });
    const tokens = await createSession(u.id, req, b.deviceName);
    return { user: publicSelf(u), ...tokens, verification };
  });

  // ── تأكيد البريد/الهاتف ──
  const pendingChannel = (u: { email: string | null; emailVerifiedAt: Date | null; phone: string | null }) => (u.email && !u.emailVerifiedAt) || !u.phone ? "email" as const : "phone" as const;
  app.post("/auth/verify-contact", { preHandler: requireAuth, ...otpLimit }, async (req) => {
    const b = parse(z.object({ code: z.string().length(6), channel: z.enum(["email", "phone"]).optional() }), req.body);
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    // دون قناة صريحة: القناة غير المؤكدة (من سجّل بالهاتف يُؤكد هاتفه)
    const channel = b.channel ?? pendingChannel(u);
    const target = channel === "email" ? u.email : u.phone;
    if (!target) throw badRequest("no_contact");
    await consumeOtp(target, channel === "email" ? "verify_email" : "verify_phone", b.code);
    await db.update(U).set(channel === "email" ? { emailVerifiedAt: new Date() } : { phoneVerifiedAt: new Date() }).where(eq(U.id, u.id));
    if (channel === "phone" && u.phone) matchNewPhone(u.id, u.phone).catch(() => {});
    // أول تأكيد للحساب: رسالة ترحيب (مرة واحدة؛ منع التكرار في المرسل يغطي إعادة الطلب)
    if (channel === "email" && u.email && !u.emailVerifiedAt && !u.phoneVerifiedAt) await sendMail(u.email, "welcome", { name: u.displayName }, u.locale).catch(() => {});
    return { ok: true };
  });
  app.post("/auth/resend-verification", { preHandler: requireAuth, ...otpLimit }, async (req) => {
    const b = parse(z.object({ channel: z.enum(["email", "phone"]).optional() }), req.body ?? {});
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    const channel = b.channel ?? pendingChannel(u);
    if (channel === "email") {
      if (!u.email || u.emailVerifiedAt) throw badRequest("nothing_to_verify");
      return { ok: true, verification: await issueOtp({ target: u.email, purpose: "verify_email", userId: u.id, locale: u.locale }) };
    }
    if (!u.phone || u.phoneVerifiedAt) throw badRequest("nothing_to_verify");
    return { ok: true, verification: await issueOtp({ target: u.phone, purpose: "verify_phone", userId: u.id, locale: u.locale, channel: "sms" }) };
  });
  // حالة التأكيد: هل يوجد رمز صالح أُرسل؟ تستخدمها الواجهات لإرسال رمز تلقائياً لمن دخل بحساب غير مؤكد
  app.get("/auth/verification", { preHandler: requireAuth }, async (req) => {
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    const pendingEmail = !!u.email && !u.emailVerifiedAt;
    const channel = pendingEmail ? "email" : u.phone && !u.phoneVerifiedAt ? "phone" : null;
    const active = channel ? await activeOtp(channel === "email" ? u.email! : u.phone!, channel === "email" ? "verify_email" : "verify_phone") : null;
    return { verified: !!(u.emailVerifiedAt || u.phoneVerifiedAt), channel, target: channel === "email" ? u.email : channel === "phone" ? u.phone : null, activeCode: !!active, expiresInSec: active?.expiresInSec ?? 0, resendAfterSec: active?.resendAfterSec ?? 0 };
  });

  // ── تسجيل الدخول ──
  app.post("/auth/login", loginLimit, async (req) => {
    const b = parse(z.object({ identifier: z.string().min(3).max(254), password: z.string().min(1).max(128), deviceName: z.string().max(120).optional() }), req.body);
    const u = await findByIdentifier(b.identifier);
    // حد لكل حساب لا يعتمد على IP. المحاولة تُسجَّل login_failed مقدماً وتُحذف عند النجاح
    const attempt = await reserveAttempt("login_failed", { userId: u?.id, identifier: b.identifier }, req.ip, req.headers["user-agent"]);
    const ok = u ? await verifyPassword(u.passwordHash, b.password) : await verifyPassword(null, b.password);
    if (!u || !ok || u.status === "deleted") throw unauthorized("invalid_credentials");
    await attempt.succeeded();
    if (u.status === "banned") throw forbidden("account_banned");
    // الإيقاف الساري يُرفض عند الدخول بنفس رمز الطلبات اللاحقة، فيظهر للمستخدم سببه وزر الاستئناف بدل جلسة لا تعمل
    if (suspendedNow(u)) throw forbidden("account_suspended");
    if (u.totpEnabled) return { mfaRequired: true, mfaToken: await signPurpose(u.id, "mfa") };
    const tokens = await createSession(u.id, req, b.deviceName);
    await securityEvent(u.id, "login", req.ip, req.headers["user-agent"]);
    void alertNewDevice(u, req, tokens.sessionId, b.deviceName).catch(() => {});
    return { user: publicSelf(u), ...tokens };
  });

  app.post("/auth/login/2fa", loginLimit, async (req) => {
    const b = parse(z.object({ mfaToken: z.string(), code: z.string().min(6).max(20), deviceName: z.string().max(120).optional() }), req.body);
    const userId = await verifyPurpose(b.mfaToken, "mfa");
    const [u] = await db.select().from(U).where(eq(U.id, userId));
    if (!u?.totpEnabled || !u.totpSecretEnc) throw unauthorized();
    const attempt = await reserveAttempt("mfa_failed", { userId: u.id }, req.ip, req.headers["user-agent"]);
    let ok = false;
    if (/^\d{6}$/.test(b.code)) ok = (await verifyTotp({ secret: decrypt(u.totpSecretEnc), token: b.code, epochTolerance: 30 })).valid;
    else {
      const h = sha256(b.code.trim().toUpperCase());
      const codes = u.recoveryCodesHash ?? [];
      if (codes.includes(h)) {
        ok = true;
        await db.update(U).set({ recoveryCodesHash: codes.filter((c) => c !== h) }).where(eq(U.id, u.id));
        await securityEvent(u.id, "recovery_code_used", req.ip, req.headers["user-agent"]);
      }
    }
    if (!ok) throw unauthorized("invalid_2fa_code");
    await attempt.succeeded();
    const tokens = await createSession(u.id, req, b.deviceName);
    await securityEvent(u.id, "login", req.ip, req.headers["user-agent"], { mfa: true });
    void alertNewDevice(u, req, tokens.sessionId, b.deviceName).catch(() => {});
    return { user: publicSelf(u), ...tokens };
  });

  // ── Google ──
  app.post("/auth/google", loginLimit, async (req) => {
    const b = parse(z.object({ idToken: z.string(), deviceName: z.string().max(120).optional(), birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), locale: zLocale.default("ar"), gender: z.enum(GENDERS).optional(), deviceRegion: z.string().trim().length(2).optional() }), req.body);
    const audiences = config.GOOGLE_CLIENT_IDS?.split(",").map((s) => s.trim()).filter(Boolean);
    if (!audiences?.length) throw badRequest("google_not_configured", "GOOGLE_CLIENT_IDS is not set");
    const client = new OAuth2Client();
    let payload;
    try { payload = (await client.verifyIdToken({ idToken: b.idToken, audience: audiences })).getPayload(); }
    catch { throw unauthorized("invalid_google_token"); }
    if (!payload?.sub || !payload.email || !payload.email_verified) throw unauthorized("google_email_unverified");
    let [u] = await db.select().from(U).where(eq(U.googleSub, payload.sub)).limit(1);
    if (!u) {
      const [byEmail] = await db.select().from(U).where(sql`lower(${U.email}) = lower(${payload.email})`).limit(1);
      if (byEmail) {
        [u] = await db.update(U).set({ googleSub: payload.sub, emailVerifiedAt: byEmail.emailVerifiedAt ?? new Date() }).where(eq(U.id, byEmail.id)).returning();
      } else {
        if (!b.birthDate) return { needsBirthDate: true };
        if (ageFrom(b.birthDate) < 13) throw badRequest("age_requirement");
        const base = (payload.email.split("@")[0].replace(/[^a-zA-Z0-9_.]/g, "") || "user").slice(0, 24);
        let username = base.length >= 3 ? base : `user_${base}`;
        for (let i = 0; i < 5; i++) {
          const [taken] = await db.select({ id: U.id }).from(U).where(sql`lower(${U.username}) = lower(${username})`).limit(1);
          if (!taken) break;
          username = `${base.slice(0, 22)}${Math.floor(Math.random() * 9000 + 1000)}`;
        }
        const geo = detectCountry(req, b.deviceRegion);
        const av = await pickAvatar(b.gender);
        [u] = await db.insert(U).values({
          email: payload.email, googleSub: payload.sub, username, displayName: (payload.name ?? username).slice(0, 64),
          avatarUrl: payload.picture ?? av?.url ?? null, avatarAssetId: av?.id ?? null, emailVerifiedAt: new Date(), birthDate: b.birthDate, locale: b.locale,
          gender: b.gender ?? null, country: geo.country, countrySource: geo.source, signupCountry: geo.country,
        }).returning();
        await bootstrapUserRows(u.id);
        sendMail(u.email!, "welcome", { name: u.displayName }, u.locale).catch(() => {});
      }
    }
    if (u.status === "banned" || u.status === "deleted") throw forbidden("account_" + u.status);
    if (suspendedNow(u)) throw forbidden("account_suspended");
    if (u.totpEnabled) return { mfaRequired: true, mfaToken: await signPurpose(u.id, "mfa") };
    const tokens = await createSession(u.id, req, b.deviceName);
    await securityEvent(u.id, "login", req.ip, req.headers["user-agent"], { google: true });
    void alertNewDevice(u, req, tokens.sessionId, b.deviceName).catch(() => {});
    return { user: publicSelf(u), ...tokens };
  });

  // ── تجديد الرمز (تدوير) ──
  // حد أوسع من تسجيل الدخول: التطبيق يجدد عند كل فتح، وعدة أجهزة قد تشترك في عنوان IP واحد
  app.post("/auth/refresh", { config: { rateLimit: { max: 120, timeWindow: "15 minutes" } } }, async (req) => {
    const { refreshToken } = parse(z.object({ refreshToken: z.string().min(20) }), req.body);
    const h = sha256(refreshToken);
    const S = schema.sessions;
    let [s] = await db.select().from(S).where(eq(S.refreshTokenHash, h)).limit(1);
    // ضاع رد التجديد السابق (شبكة ضعيفة أو أُغلق التطبيق قبل الحفظ): الرمز السابق مقبول لدقيقتين بعد التدوير
    let viaPrev = false;
    if (!s) {
      [s] = await db.select().from(S).where(and(eq(S.prevRefreshTokenHash, h), gt(S.rotatedAt, new Date(Date.now() - REFRESH_GRACE_MS)))).limit(1);
      viaPrev = !!s;
    }
    if (!s || s.revokedAt || s.expiresAt < new Date()) throw unauthorized("invalid_refresh_token");
    const next = randomToken(48);
    const updated = await db.update(S).set({ refreshTokenHash: sha256(next), prevRefreshTokenHash: viaPrev ? s.prevRefreshTokenHash : s.refreshTokenHash, rotatedAt: new Date(), lastUsedAt: new Date(), ip: req.ip })
      .where(and(eq(S.id, s.id), eq(S.refreshTokenHash, s.refreshTokenHash))).returning({ id: S.id });
    if (!updated.length) throw unauthorized("invalid_refresh_token"); // سباق: استُخدم الرمز مرتين
    return { accessToken: await signAccess(s.userId, s.id), refreshToken: next, expiresIn: config.ACCESS_TOKEN_TTL_SEC };
  });

  app.get("/auth/me", { preHandler: requireAuth }, async (req) => {
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    return { user: publicSelf(u) };
  });

  // ── الجلسات والأجهزة ──
  app.get("/auth/sessions", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({
      id: schema.sessions.id, deviceName: schema.sessions.deviceName, userAgent: schema.sessions.userAgent,
      ip: schema.sessions.ip, createdAt: schema.sessions.createdAt, lastUsedAt: schema.sessions.lastUsedAt,
    }).from(schema.sessions).where(and(eq(schema.sessions.userId, me(req).id), isNull(schema.sessions.revokedAt), sql`${schema.sessions.expiresAt} > now()`))
      .orderBy(sql`${schema.sessions.lastUsedAt} desc`);
    return { items: rows.map((r) => ({ ...r, current: r.id === me(req).sid })) };
  });
  app.delete("/auth/sessions/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await db.update(schema.sessions).set({ revokedAt: new Date() })
      .where(and(eq(schema.sessions.id, id), eq(schema.sessions.userId, me(req).id))).returning({ id: schema.sessions.id });
    if (!r.length) throw notFound();
    return { ok: true };
  });
  app.post("/auth/logout", { preHandler: requireAuth }, async (req) => {
    await db.update(schema.sessions).set({ revokedAt: new Date() }).where(eq(schema.sessions.id, me(req).sid));
    return { ok: true };
  });
  app.post("/auth/logout-all", { preHandler: requireAuth }, async (req) => {
    const { keepCurrent } = parse(z.object({ keepCurrent: z.boolean().default(false) }), req.body ?? {});
    await db.update(schema.sessions).set({ revokedAt: new Date() }).where(and(
      eq(schema.sessions.userId, me(req).id), isNull(schema.sessions.revokedAt),
      keepCurrent ? ne(schema.sessions.id, me(req).sid) : undefined));
    await securityEvent(me(req).id, "logout_all", req.ip);
    return { ok: true };
  });

  // ── كلمة المرور ──
  app.post("/auth/password/forgot", otpLimit, async (req) => {
    const { identifier } = parse(z.object({ identifier: z.string().min(3).max(254) }), req.body);
    const u = await findByIdentifier(identifier);
    // لا نكشف وجود الحساب: نفس الرد لحساب غير موجود. لكن فشل الإرسال الفعلي يُعاد كخطأ واضح
    // بدل "تم" كاذبة يبقى بعدها المستخدم ينتظر رمزاً لن يصل.
    if (u && u.status !== "deleted" && (u.email || u.phone)) {
      const verification = await issueOtp({ target: (u.email ?? u.phone)!, purpose: "reset_password", userId: u.id, locale: u.locale, channel: u.email ? "email" : "sms", skipIfRecent: true });
      return { ok: true, resendAfterSec: verification.resendAfterSec };
    }
    return { ok: true, resendAfterSec: 60 };
  });
  app.post("/auth/password/reset", otpLimit, async (req) => {
    const b = parse(z.object({ identifier: z.string(), code: z.string().length(6), newPassword: zPassword }), req.body);
    const u = await findByIdentifier(b.identifier);
    if (!u) throw badRequest("otp_invalid");
    const row = await consumeOtp((u.email ?? u.phone)!, "reset_password", b.code);
    // الرمز وصل إلى البريد/الهاتف واستُخدم: هذا يثبت ملكيته، فيُؤكَّد إن لم يكن مؤكداً
    const proved = u.email && row.target === u.email.toLowerCase() && !u.emailVerifiedAt ? { emailVerifiedAt: new Date() }
      : !u.email && u.phone && row.target === u.phone.toLowerCase() && !u.phoneVerifiedAt ? { phoneVerifiedAt: new Date() } : {};
    await db.update(U).set({ passwordHash: await hashPassword(b.newPassword), updatedAt: new Date(), ...proved }).where(eq(U.id, u.id));
    await db.update(schema.sessions).set({ revokedAt: new Date() }).where(and(eq(schema.sessions.userId, u.id), isNull(schema.sessions.revokedAt)));
    await securityEvent(u.id, "password_reset", req.ip, req.headers["user-agent"]);
    if (u.email) sendMail(u.email, "password_changed", { time: mailTime() }, u.locale).catch(() => {});
    return { ok: true };
  });
  app.post("/auth/password/change", { preHandler: requireAuth, ...loginLimit }, async (req) => {
    const b = parse(z.object({ currentPassword: z.string().optional(), newPassword: zPassword }), req.body);
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    if (u.passwordHash && !(await verifyPassword(u.passwordHash, b.currentPassword ?? ""))) throw unauthorized("invalid_credentials");
    await db.update(U).set({ passwordHash: await hashPassword(b.newPassword), updatedAt: new Date() }).where(eq(U.id, u.id));
    await db.update(schema.sessions).set({ revokedAt: new Date() }).where(and(eq(schema.sessions.userId, u.id), ne(schema.sessions.id, me(req).sid), isNull(schema.sessions.revokedAt)));
    await securityEvent(u.id, "password_changed", req.ip, req.headers["user-agent"]);
    if (u.email) sendMail(u.email, "password_changed", { time: mailTime() }, u.locale).catch(() => {});
    return { ok: true };
  });

  // ── المصادقة الثنائية ──
  app.post("/auth/2fa/setup", { preHandler: requireAuth }, async (req) => {
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    if (u.totpEnabled) throw conflict("2fa_already_enabled");
    const secret = generateSecret();
    await db.update(U).set({ totpSecretEnc: encrypt(secret) }).where(eq(U.id, u.id));
    return { secret, otpauthUrl: generateURI({ issuer: "WHSTO", label: u.email ?? u.username, secret }) };
  });
  app.post("/auth/2fa/enable", { preHandler: requireAuth, ...loginLimit }, async (req) => {
    const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    if (!u.totpSecretEnc || u.totpEnabled) throw badRequest("2fa_not_pending");
    if (!(await verifyTotp({ secret: decrypt(u.totpSecretEnc), token: code, epochTolerance: 30 })).valid) throw badRequest("invalid_2fa_code");
    const recovery = Array.from({ length: 10 }, () => randomToken(6).toUpperCase().replace(/[^A-Z0-9]/g, "X").slice(0, 8));
    await db.update(U).set({ totpEnabled: true, recoveryCodesHash: recovery.map(sha256) }).where(eq(U.id, u.id));
    await securityEvent(u.id, "2fa_enabled", req.ip);
    return { recoveryCodes: recovery };
  });
  app.post("/auth/2fa/disable", { preHandler: requireAuth, ...loginLimit }, async (req) => {
    const b = parse(z.object({ password: z.string(), code: z.string().regex(/^\d{6}$/) }), req.body);
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    if (!u.totpEnabled || !u.totpSecretEnc) throw badRequest("2fa_not_enabled");
    if (!(await verifyPassword(u.passwordHash, b.password))) throw unauthorized("invalid_credentials");
    if (!(await verifyTotp({ secret: decrypt(u.totpSecretEnc), token: b.code, epochTolerance: 30 })).valid) throw badRequest("invalid_2fa_code");
    await db.update(U).set({ totpEnabled: false, totpSecretEnc: null, recoveryCodesHash: null }).where(eq(U.id, u.id));
    await securityEvent(u.id, "2fa_disabled", req.ip);
    return { ok: true };
  });

  // ── تغيير البريد/الهاتف ──
  app.post("/auth/contact/change", { preHandler: requireAuth, ...otpLimit }, async (req) => {
    const b = parse(z.object({ email: z.string().email().optional(), phone: zPhone.optional(), password: z.string() }).refine((v) => !!v.email !== !!v.phone, "one_of_email_phone"), req.body);
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    if (u.passwordHash && !(await verifyPassword(u.passwordHash, b.password))) throw unauthorized("invalid_credentials");
    const [dup] = await db.select({ id: U.id }).from(U).where(b.email ? sql`lower(${U.email}) = lower(${b.email})` : eq(U.phone, b.phone!)).limit(1);
    if (dup) throw conflict(b.email ? "email_taken" : "phone_taken");
    if (b.email) await issueOtp({ target: b.email, purpose: "change_email", userId: u.id, locale: u.locale });
    else await issueOtp({ target: b.phone!, purpose: "change_phone", userId: u.id, locale: u.locale, channel: "sms" });
    return { ok: true };
  });
  app.post("/auth/contact/confirm", { preHandler: requireAuth, ...otpLimit }, async (req) => {
    const b = parse(z.object({ email: z.string().email().optional(), phone: zPhone.optional(), code: z.string().length(6) }), req.body);
    const target = b.email ?? b.phone;
    if (!target) throw badRequest("one_of_email_phone");
    const row = await consumeOtp(target, b.email ? "change_email" : "change_phone", b.code);
    if (row.userId !== me(req).id) throw forbidden();
    const [old] = await db.select({ email: U.email, locale: U.locale }).from(U).where(eq(U.id, me(req).id));
    try {
      await db.update(U).set(b.email ? { email: b.email, emailVerifiedAt: new Date() } : { phone: b.phone, phoneVerifiedAt: new Date() }).where(eq(U.id, me(req).id));
    } catch { throw conflict(b.email ? "email_taken" : "phone_taken"); }
    await securityEvent(me(req).id, b.email ? "email_changed" : "phone_changed", req.ip);
    if (b.phone) matchNewPhone(me(req).id, b.phone).catch(() => {});
    if (old.email && b.email) sendMail(old.email, "email_changed", { email: maskEmail(b.email), time: mailTime() }, old.locale).catch(() => {});
    return { ok: true };
  });

  // ── حذف الحساب ──
  app.post("/auth/account/delete/request", { preHandler: requireAuth, ...otpLimit }, async (req) => {
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    const target = u.email ?? u.phone!;
    await issueOtp({ target, purpose: "delete_account", userId: u.id, locale: u.locale, channel: u.email ? "email" : "sms" });
    return { ok: true };
  });
  app.post("/auth/account/delete", { preHandler: requireAuth, ...otpLimit }, async (req) => {
    const b = parse(z.object({ code: z.string().length(6), password: z.string().optional() }), req.body);
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    if (u.passwordHash && !(await verifyPassword(u.passwordHash, b.password ?? ""))) throw unauthorized("invalid_credentials");
    await db.transaction((tx) => checkAccountDelete(tx, u.id)); // قبل استهلاك الرمز
    await consumeOtp((u.email ?? u.phone)!, "delete_account", b.code);
    await deleteAccount(u.id);
    await securityEvent(u.id, "account_deleted", req.ip);
    return { ok: true };
  });
}

/** حذف/إخفاء هوية الحساب: نحذف البيانات الشخصية ونحتفظ بالسجلات المالية المطلوبة قانونياً */
export async function deleteAccount(userId: string) {
  await (await import("../lib/verification-billing.js")).cancelSubscriptionsNow(userId); // قبل الحذف: لا خصم بعده
  await db.transaction(async (tx) => {
    await checkAccountDelete(tx, userId);
    await eraseAccountData(tx, userId);
    await tx.update(U).set({
      status: "deleted", email: null, phone: null, passwordHash: null, googleSub: null, totpSecretEnc: null,
      totpEnabled: false, recoveryCodesHash: null, username: `deleted_${userId.slice(0, 8)}`, displayName: "Deleted user",
      bio: "", avatarUrl: null, coverUrl: null, website: null, birthDate: null, deletedAt: new Date(),
    }).where(eq(U.id, userId));
    await tx.update(schema.sessions).set({ revokedAt: new Date() }).where(eq(schema.sessions.userId, userId));
    await tx.update(schema.posts).set({ status: "removed", deletedAt: new Date(), removedReason: "account_deleted" }).where(eq(schema.posts.authorId, userId));
    await tx.update(schema.stories).set({ deletedAt: new Date() }).where(eq(schema.stories.authorId, userId));
    await tx.delete(schema.follows).where(sql`${schema.follows.followerId} = ${userId} OR ${schema.follows.followeeId} = ${userId}`);
    await tx.delete(schema.friendships).where(sql`${schema.friendships.userA} = ${userId} OR ${schema.friendships.userB} = ${userId}`);
    await tx.delete(schema.pushTokens).where(eq(schema.pushTokens.userId, userId));
  });
}
