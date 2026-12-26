import { hash, verify } from "@node-rs/argon2";
import { SignJWT, jwtVerify } from "jose";
import { and, eq, isNull, gt } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.js";
import { db, schema } from "../db/index.js";
import { forbidden, unauthorized } from "./errors.js";
import { randomToken, sha256 } from "./crypto.js";

const secret = new TextEncoder().encode(config.JWT_SECRET);

export const hashPassword = (p: string) => hash(p, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
/** تجزئة وهمية تُفحص عند غياب الحساب أو كلمة المرور، فلا يكشف زمن الرد وجود الحساب */
let dummyHash: Promise<string> | undefined;
export const verifyPassword = async (h: string | null, p: string) => {
  if (!h) { await verify(await (dummyHash ??= hashPassword(randomToken(24))), p).catch(() => false); return false; }
  try { return await verify(h, p); } catch { return false; }
};

export type AuthUser = {
  id: string; sid: string; username: string; adminRole: string | null;
  emailVerified: boolean; status: string; locale: string;
};

export async function signAccess(userId: string, sid: string) {
  return new SignJWT({ sid }).setProtectedHeader({ alg: "HS256" }).setSubject(userId)
    .setIssuedAt().setIssuer("whsto").setAudience("whsto-api")
    .setExpirationTime(`${config.ACCESS_TOKEN_TTL_SEC}s`).sign(secret);
}

/** رمز قصير العمر لخطوة 2FA أثناء تسجيل الدخول */
export async function signPurpose(userId: string, purpose: string, ttlSec = 300) {
  return new SignJWT({ p: purpose }).setProtectedHeader({ alg: "HS256" }).setSubject(userId)
    .setIssuedAt().setIssuer("whsto").setAudience(`whsto-${purpose}`).setExpirationTime(`${ttlSec}s`).sign(secret);
}
export async function verifyPurpose(token: string, purpose: string) {
  try {
    const { payload } = await jwtVerify(token, secret, { issuer: "whsto", audience: `whsto-${purpose}` });
    return payload.sub as string;
  } catch { throw unauthorized("invalid_token"); }
}

export async function createSession(userId: string, req: FastifyRequest, deviceName?: string) {
  const refreshToken = randomToken(48);
  const [s] = await db.insert(schema.sessions).values({
    userId, refreshTokenHash: sha256(refreshToken), deviceName: deviceName?.slice(0, 120) ?? null,
    userAgent: req.headers["user-agent"]?.slice(0, 500), ip: req.ip,
    expiresAt: new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86400_000),
  }).returning({ id: schema.sessions.id });
  const accessToken = await signAccess(userId, s.id);
  return { accessToken, refreshToken, sessionId: s.id, expiresIn: config.ACCESS_TOKEN_TTL_SEC };
}

export async function authenticateToken(token: string): Promise<AuthUser> {
  let sub: string, sid: string;
  try {
    const { payload } = await jwtVerify(token, secret, { issuer: "whsto", audience: "whsto-api" });
    sub = payload.sub as string; sid = payload.sid as string;
  } catch { throw unauthorized("invalid_token"); }
  const [row] = await db.select({
    id: schema.users.id, username: schema.users.username, adminRole: schema.users.adminRole,
    emailVerifiedAt: schema.users.emailVerifiedAt, phoneVerifiedAt: schema.users.phoneVerifiedAt,
    status: schema.users.status, suspendedUntil: schema.users.suspendedUntil, locale: schema.users.locale,
  }).from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.id, sid), eq(schema.sessions.userId, sub), isNull(schema.sessions.revokedAt), gt(schema.sessions.expiresAt, new Date())))
    .limit(1);
  if (!row) throw unauthorized("session_revoked");
  if (row.status === "banned" || row.status === "deleted") throw forbidden("account_" + row.status);
  if (row.status === "suspended" && (!row.suspendedUntil || row.suspendedUntil > new Date())) throw forbidden("account_suspended");
  return {
    id: row.id, sid, username: row.username, adminRole: row.adminRole, status: row.status, locale: row.locale,
    emailVerified: !!(row.emailVerifiedAt || row.phoneVerifiedAt),
  };
}

declare module "fastify" {
  interface FastifyRequest { user?: AuthUser }
}

function bearer(req: FastifyRequest) {
  const h = req.headers.authorization;
  return h?.startsWith("Bearer ") ? h.slice(7) : null;
}

/** يتطلب مستخدماً مسجلاً */
export async function requireAuth(req: FastifyRequest, _reply: FastifyReply) {
  const t = bearer(req);
  if (!t) throw unauthorized("missing_token");
  req.user = await authenticateToken(t);
}
/** يتطلب حساباً مؤكداً (بريد أو هاتف) لإنشاء المحتوى والتعاملات المالية */
export async function requireVerified(req: FastifyRequest, reply: FastifyReply) {
  await requireAuth(req, reply);
  if (!req.user!.emailVerified) throw forbidden("contact_not_verified");
}
/** مصادقة اختيارية */
export async function optionalAuth(req: FastifyRequest) {
  const t = bearer(req);
  if (t) { try { req.user = await authenticateToken(t); } catch { /* زائر */ } }
}
export const me = (req: FastifyRequest) => {
  if (!req.user) throw unauthorized();
  return req.user;
};
