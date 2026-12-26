import type { FastifyReply, FastifyRequest } from "fastify";
import { requireAuth } from "./auth.js";
import { forbidden } from "./errors.js";

/** مصفوفة صلاحيات أدوار الإدارة */
export const PERMISSIONS = [
  "dashboard.view", "users.view", "users.manage", "users.ban", "users.roles", "users.vip", "users.perks",
  "content.view", "content.moderate", "content.feature", "reports.handle",
  "live.monitor", "live.moderate",
  "finance.view", "finance.manage", "finance.refund", "payouts.manage",
  "gifts.manage", "stickers.manage", "competitions.manage", "games.monitor", "games.manage",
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
  moderator: ["dashboard.view", "users.view", "users.ban", "country.review", "usernames.review", "content.view", "content.moderate", "reports.handle", "live.monitor", "live.moderate", "games.monitor", "games.manage", "store.view", "store.moderate"],
  support: ["dashboard.view", "store.view", "users.view", "content.view", "reports.handle", "finance.view", "verification.view", "country.review", "usernames.review"],
  finance_manager: ["dashboard.view", "store.view", "users.view", "finance.view", "finance.manage", "finance.refund", "payouts.manage", "gifts.manage", "audit.view"],
  ads_manager: ["dashboard.view", "users.view", "promotions.review", "ads.view", "ads.manage", "ads.review", "content.view"],
  verification_manager: ["dashboard.view", "store.view", "users.view", "verification.view", "verification.decide", "verification.documents"],
  content_manager: ["dashboard.view", "store.view", "store.categories", "social.manage", "music.manage", "identity.manage", "creators.manage", "reco.manage", "content.view", "content.moderate", "content.feature", "stickers.manage", "competitions.manage", "games.monitor", "games.manage", "site.manage", "announcements.manage", "reports.handle"],
};

export const permissionsFor = (role: string | null | undefined): Permission[] => (role ? [...(ROLE_PERMS[role] ?? [])] : []);
export const hasPermission = (role: string | null | undefined, p: Permission) => !!role && (ROLE_PERMS[role] ?? []).includes(p);

export function requirePermission(p: Permission) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    await requireAuth(req, reply);
    if (!hasPermission(req.user!.adminRole, p)) throw forbidden("missing_permission", p);
  };
}
