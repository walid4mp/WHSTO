import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { OAuth2Client } from "google-auth-library";
import { generateSecret, generateURI, verify as verifyTotp } from "otplib";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import {
  createSession, hashPassword, verifyPassword, requireAuth, me, signPurpose, verifyPurpose, signAccess,
} from "../lib/auth.js";
import { parse, zPassword, zUsername, zLocale, zPhone, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound, unauthorized } from "../lib/errors.js";
import { consumeOtp, issueOtp } from "../lib/otp.js";
import { audit, securityEvent } from "../lib/audit.js";
import { encrypt, decrypt, randomToken, sha256 } from "../lib/crypto.js";
import { sendMail } from "../lib/mailer.js";

const U = schema.users;
const otpLimit = { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } };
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

export async function bootstrapUserRows(userId: string) {
  await db.insert(schema.userSettings).values({ userId }).onConflictDoNothing();
  await db.insert(schema.wallets).values({ userId }).onConflictDoNothing();
}

export function publicSelf(u: typeof U.$inferSelect) {
  return {
    id: u.id, username: u.username, displayName: u.displayName, email: u.email, phone: u.phone,
    bio: u.bio, avatarUrl: u.avatarUrl, coverUrl: u.coverUrl, website: u.website, locale: u.locale,
    emailVerified: !!u.emailVerifiedAt, phoneVerified: !!u.phoneVerifiedAt, totpEnabled: u.totpEnabled,
    isPrivate: u.isPrivate, verifiedType: u.verifiedType, adminRole: u.adminRole, isVip: u.isVip,
    xp: u.xp, level: u.level, followerCount: u.followerCount, followingCount: u.followingCount,
    postCount: u.postCount, birthDate: u.birthDate, createdAt: u.createdAt, hasPassword: !!u.passwordHash,
  };
}

export default async function authRoutes(app: FastifyInstance) {
  // ── التسجيل ──
  app.post("/auth/register", otpLimit, async (req) => {
    const b = parse(z.object({
      email: z.string().email().max(254).optional(),
      phone: zPhone.optional(),
      password: zPassword,
      username: zUsername,
      displayName: z.string().trim().min(1).max(64),
      birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      locale: zLocale.default("ar"),
      deviceName: z.string().max(120).optional(),
      acceptTerms: z.literal(true),
    }).refine((v) => v.email || v.phone, "email_or_phone_required"), req.body);
    if (ageFrom(b.birthDate) < 13) throw badRequest("age_requirement", "Minimum age is 13");
    const [dup] = await db.select({ email: U.email, username: U.username, phone: U.phone }).from(U).where(sql`
      ${b.email ? sql`lower(${U.email}) = lower(${b.email}) OR` : sql``}
      ${b.phone ? sql`${U.phone} = ${b.phone} OR` : sql``}
      lower(${U.username}) = lower(${b.username})`).limit(1);
    if (dup) throw conflict(dup.username.toLowerCase() === b.username.toLowerCase() ? "username_taken" : b.email && dup.email?.toLowerCase() === b.email.toLowerCase() ? "email_taken" : "phone_taken");
    const passwordHash = await hashPassword(b.password);
    const superadmin = b.email && config.BOOTSTRAP_SUPERADMIN_EMAIL && b.email.toLowerCase() === config.BOOTSTRAP_SUPERADMIN_EMAIL.toLowerCase();
    const [u] = await db.insert(U).values({
      email: b.email ?? null, phone: b.phone ?? null, passwordHash, username: b.username,
      displayName: b.displayName, birthDate: b.birthDate, locale: b.locale,
      adminRole: superadmin ? "super_admin" : null,
    }).returning();
    await bootstrapUserRows(u.id);
    if (b.email) await issueOtp({ target: b.email, purpose: "verify_email", userId: u.id, locale: b.locale });
    else await issueOtp({ target: b.phone!, purpose: "verify_phone", userId: u.id, locale: b.locale, channel: "sms" });
    await securityEvent(u.id, "register", req.ip, req.headers["user-agent"]);
    if (superadmin) await audit({ actorId: u.id, action: "bootstrap_super_admin", targetType: "user", targetId: u.id });
    const tokens = await createSession(u.id, req, b.deviceName);
    return { user: publicSelf(u), ...tokens };
  });

  // ── تأكيد البريد/الهاتف ──
  app.post("/auth/verify-contact", { preHandler: requireAuth, ...otpLimit }, async (req) => {
    const { code, channel } = parse(z.object({ code: z.string().length(6), channel: z.enum(["email", "phone"]).default("email") }), req.body);
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    const target = channel === "email" ? u.email : u.phone;
    if (!target) throw badRequest("no_contact");
    await consumeOtp(target, channel === "email" ? "verify_email" : "verify_phone", code);
    await db.update(U).set(channel === "email" ? { emailVerifiedAt: new Date() } : { phoneVerifiedAt: new Date() }).where(eq(U.id, u.id));
    return { ok: true };
  });
  app.post("/auth/resend-verification", { preHandler: requireAuth, ...otpLimit }, async (req) => {
    const { channel } = parse(z.object({ channel: z.enum(["email", "phone"]).default("email") }), req.body ?? {});
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    if (channel === "email") {
      if (!u.email || u.emailVerifiedAt) throw badRequest("nothing_to_verify");
      await issueOtp({ target: u.email, purpose: "verify_email", userId: u.id, locale: u.locale });
    } else {
      if (!u.phone || u.phoneVerifiedAt) throw badRequest("nothing_to_verify");
      await issueOtp({ target: u.phone, purpose: "verify_phone", userId: u.id, locale: u.locale, channel: "sms" });
    }
    return { ok: true };
  });

  // ── تسجيل الدخول ──
  app.post("/auth/login", loginLimit, async (req) => {
    const b = parse(z.object({ identifier: z.string().min(3).max(254), password: z.string().min(1).max(128), deviceName: z.string().max(120).optional() }), req.body);
    const u = await findByIdentifier(b.identifier);
    const ok = u ? await verifyPassword(u.passwordHash, b.password) : await verifyPassword(null, b.password);
    if (!u || !ok || u.status === "deleted") {
      await securityEvent(u?.id ?? null, "login_failed", req.ip, req.headers["user-agent"], { identifier: b.identifier.slice(0, 64) });
      throw unauthorized("invalid_credentials");
    }
    if (u.status === "banned") throw forbidden("account_banned");
    if (u.totpEnabled) return { mfaRequired: true, mfaToken: await signPurpose(u.id, "mfa") };
    const tokens = await createSession(u.id, req, b.deviceName);
    await securityEvent(u.id, "login", req.ip, req.headers["user-agent"]);
    return { user: publicSelf(u), ...tokens };
  });

  app.post("/auth/login/2fa", loginLimit, async (req) => {
    const b = parse(z.object({ mfaToken: z.string(), code: z.string().min(6).max(20), deviceName: z.string().max(120).optional() }), req.body);
    const userId = await verifyPurpose(b.mfaToken, "mfa");
    const [u] = await db.select().from(U).where(eq(U.id, userId));
    if (!u?.totpEnabled || !u.totpSecretEnc) throw unauthorized();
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
    if (!ok) { await securityEvent(u.id, "mfa_failed", req.ip); throw unauthorized("invalid_2fa_code"); }
    const tokens = await createSession(u.id, req, b.deviceName);
    await securityEvent(u.id, "login", req.ip, req.headers["user-agent"], { mfa: true });
    return { user: publicSelf(u), ...tokens };
  });

  // ── Google ──
  app.post("/auth/google", loginLimit, async (req) => {
    const b = parse(z.object({ idToken: z.string(), deviceName: z.string().max(120).optional(), birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), locale: zLocale.default("ar") }), req.body);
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
        [u] = await db.insert(U).values({
          email: payload.email, googleSub: payload.sub, username, displayName: (payload.name ?? username).slice(0, 64),
          avatarUrl: payload.picture ?? null, emailVerifiedAt: new Date(), birthDate: b.birthDate, locale: b.locale,
        }).returning();
        await bootstrapUserRows(u.id);
      }
    }
    if (u.status === "banned" || u.status === "deleted") throw forbidden("account_" + u.status);
    if (u.totpEnabled) return { mfaRequired: true, mfaToken: await signPurpose(u.id, "mfa") };
    const tokens = await createSession(u.id, req, b.deviceName);
    await securityEvent(u.id, "login", req.ip, req.headers["user-agent"], { google: true });
    return { user: publicSelf(u), ...tokens };
  });

  // ── تجديد الرمز (تدوير) ──
  app.post("/auth/refresh", loginLimit, async (req) => {
    const { refreshToken } = parse(z.object({ refreshToken: z.string().min(20) }), req.body);
    const h = sha256(refreshToken);
    const [s] = await db.select().from(schema.sessions).where(eq(schema.sessions.refreshTokenHash, h)).limit(1);
    if (!s || s.revokedAt || s.expiresAt < new Date()) throw unauthorized("invalid_refresh_token");
    const next = randomToken(48);
    const updated = await db.update(schema.sessions).set({ refreshTokenHash: sha256(next), lastUsedAt: new Date(), ip: req.ip })
      .where(and(eq(schema.sessions.id, s.id), eq(schema.sessions.refreshTokenHash, h))).returning({ id: schema.sessions.id });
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
    // لا نكشف وجود الحساب
    if (u && u.status !== "deleted") {
      if (u.email) await issueOtp({ target: u.email, purpose: "reset_password", userId: u.id, locale: u.locale }).catch(() => {});
      else if (u.phone) await issueOtp({ target: u.phone, purpose: "reset_password", userId: u.id, locale: u.locale, channel: "sms" }).catch(() => {});
    }
    return { ok: true };
  });
  app.post("/auth/password/reset", otpLimit, async (req) => {
    const b = parse(z.object({ identifier: z.string(), code: z.string().length(6), newPassword: zPassword }), req.body);
    const u = await findByIdentifier(b.identifier);
    if (!u) throw badRequest("otp_invalid");
    await consumeOtp((u.email ?? u.phone)!, "reset_password", b.code);
    await db.update(U).set({ passwordHash: await hashPassword(b.newPassword), updatedAt: new Date() }).where(eq(U.id, u.id));
    await db.update(schema.sessions).set({ revokedAt: new Date() }).where(and(eq(schema.sessions.userId, u.id), isNull(schema.sessions.revokedAt)));
    await securityEvent(u.id, "password_reset", req.ip, req.headers["user-agent"]);
    if (u.email) sendMail(u.email, "security_alert", { event: "password reset" }, u.locale).catch(() => {});
    return { ok: true };
  });
  app.post("/auth/password/change", { preHandler: requireAuth, ...loginLimit }, async (req) => {
    const b = parse(z.object({ currentPassword: z.string().optional(), newPassword: zPassword }), req.body);
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    if (u.passwordHash && !(await verifyPassword(u.passwordHash, b.currentPassword ?? ""))) throw unauthorized("invalid_credentials");
    await db.update(U).set({ passwordHash: await hashPassword(b.newPassword), updatedAt: new Date() }).where(eq(U.id, u.id));
    await db.update(schema.sessions).set({ revokedAt: new Date() }).where(and(eq(schema.sessions.userId, u.id), ne(schema.sessions.id, me(req).sid), isNull(schema.sessions.revokedAt)));
    await securityEvent(u.id, "password_changed", req.ip, req.headers["user-agent"]);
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
    if (old.email && b.email) sendMail(old.email, "security_alert", { event: "email changed" }, old.locale).catch(() => {});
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
    await consumeOtp((u.email ?? u.phone)!, "delete_account", b.code);
    await deleteAccount(u.id);
    await securityEvent(u.id, "account_deleted", req.ip);
    return { ok: true };
  });
}

/** حذف/إخفاء هوية الحساب: نحذف البيانات الشخصية ونحتفظ بالسجلات المالية المطلوبة قانونياً */
export async function deleteAccount(userId: string) {
  await db.transaction(async (tx) => {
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
