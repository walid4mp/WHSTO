import type { FastifyReply, FastifyRequest } from "fastify";
import { requireAuth } from "./auth.js";
import { forbidden } from "./errors.js";
import { db, schema } from "../db/index.js";
import { and, eq, gt, isNull, or } from "drizzle-orm";

/** مصفوفة صلاحيات أدوار الإدارة */
export const PERMISSIONS = [
  "dashboard.view", "users.view", "users.manage", "users.ban", "users.roles", "users.vip", "users.perks",
  "content.view", "content.moderate", "content.feature", "reports.handle",
  "live.monitor", "live.moderate",
  "finance.view", "finance.manage", "finance.refund", "payouts.manage", "subscriptions.manage",
  "gifts.manage", "stickers.manage", "competitions.manage", "games.monitor", "games.manage", "quiz.manage",
  "verification.view", "verification.decide", "verification.documents", "verification.types",
  "promotions.review", "ads.view", "ads.manage", "ads.review",
  "ai.view", "ai.manage",
  "site.manage", "flags.manage", "audit.view", "announcements.manage",
  "stats.adjust",
  "identity.manage", "country.review", "creators.manage", "reco.manage",
  "social.manage", "usernames.review", "music.manage",
  "store.view", "store.moderate", "store.categories", "store.settings",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMS: Record<string, readonly Permission[]> = {
  super_admin: PERMISSIONS,
  // تعديل الأرقام المعروضة (مشاهدات/متابعون) للمدير العام وحده
  admin: PERMISSIONS.filter((p) => p !== "users.roles" && p !== "stats.adjust" && p !== "store.settings"),
  moderator: ["dashboard.view", "users.view", "users.ban", "country.review", "usernames.review", "content.view", "content.moderate", "reports.handle", "live.monitor", "live.moderate", "games.monitor", "games.manage", "quiz.manage", "store.view", "store.moderate"],
  support: ["dashboard.view", "store.view", "users.view", "content.view", "reports.handle", "finance.view", "verification.view", "country.review", "usernames.review"],
  finance_manager: ["dashboard.view", "store.view", "users.view", "finance.view", "finance.manage", "finance.refund", "payouts.manage", "subscriptions.manage", "gifts.manage", "audit.view"],
  ads_manager: ["dashboard.view", "users.view", "promotions.review", "ads.view", "ads.manage", "ads.review", "content.view"],
  verification_manager: ["dashboard.view", "store.view", "users.view", "verification.view", "verification.decide", "verification.documents"],
  content_manager: ["dashboard.view", "store.view", "store.categories", "social.manage", "music.manage", "identity.manage", "creators.manage", "reco.manage", "content.view", "content.moderate", "content.feature", "stickers.manage", "competitions.manage", "games.monitor", "games.manage", "quiz.manage", "site.manage", "announcements.manage", "reports.handle"],
};

export const permissionsFor = (role: string | null | undefined): Permission[] => (role ? [...(ROLE_PERMS[role] ?? [])] : []);
export const hasPermission = (role: string | null | undefined, p: Permission) => !!role && (ROLE_PERMS[role] ?? []).includes(p);

/** صلاحيات لا تُمنح لحساب بعينه أبداً (تبقى مرتبطة بدور المدير العام): منعاً لتصعيد الصلاحيات */
export const NON_GRANTABLE: readonly Permission[] = ["users.roles"];

/** الصلاحيات الإضافية الفعّالة لحساب (غير ملغاة ولم تنتهِ) — مع ذاكرة قصيرة تُمسح عند المنح/الإلغاء */
const grantCache = new Map<string, { at: number; v: Permission[] }>();
export const invalidateGrants = (userId?: string) => { if (userId) grantCache.delete(userId); else grantCache.clear(); };
export async function activeGrants(userId: string): Promise<Permission[]> {
  const c = grantCache.get(userId);
  if (c && Date.now() - c.at < 10_000) return c.v;
  const G = schema.adminGrants;
  const rows = await db.select({ p: G.permission }).from(G).where(and(eq(G.userId, userId), isNull(G.revokedAt), or(isNull(G.expiresAt), gt(G.expiresAt, new Date()))));
  const v = rows.map((r) => r.p as Permission).filter((p) => (PERMISSIONS as readonly string[]).includes(p) && !NON_GRANTABLE.includes(p));
  grantCache.set(userId, { at: Date.now(), v });
  return v;
}
/** صلاحيات الدور + الصلاحيات الممنوحة للحساب (للموظفين فقط: من لديه دور إداري) */
export async function effectivePermissions(user: { id: string; adminRole: string | null }): Promise<Permission[]> {
  if (!user.adminRole) return [];
  return [...new Set([...permissionsFor(user.adminRole), ...(await activeGrants(user.id))])];
}
export async function can(user: { id: string; adminRole: string | null } | undefined, p: Permission) {
  if (!user?.adminRole) return false;
  return hasPermission(user.adminRole, p) || (await activeGrants(user.id)).includes(p);
}

// محاولة موظف لإجراء خارج صلاحياته تُسجَّل (مرة في الدقيقة لكل صلاحية) بنتيجة denied
const deniedSeen = new Map<string, number>();
async function logDenied(req: FastifyRequest, p: Permission) {
  const key = `${req.user!.id}:${p}`;
  const now = Date.now();
  if ((deniedSeen.get(key) ?? 0) > now - 60_000) return;
  deniedSeen.set(key, now);
  if (deniedSeen.size > 5000) deniedSeen.clear();
  const { audit } = await import("./audit.js");
  await audit({ actorId: req.user!.id, actorRole: req.user!.adminRole, action: "permission.denied", targetType: "permission", targetId: p, after: { method: req.method, route: req.routeOptions?.url ?? null }, result: "denied", ip: req.ip }).catch(() => {});
}

export function requirePermission(p: Permission) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    await requireAuth(req, reply);
    if (await can(req.user!, p)) return;
    if (req.user!.adminRole) await logDenied(req, p);
    throw forbidden("missing_permission", p);
  };
}
