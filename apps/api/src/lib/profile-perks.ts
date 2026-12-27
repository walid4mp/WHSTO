import { and, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import type { ProfileBg, VerificationBenefits } from "../db/schema.js";
import { benefitsOf } from "./verification.js";

/**
 * صلاحيات الملف الشخصي التي تمنحها الإدارة فقط:
 * - animated_background: خلفية متحركة، محصورة في الأنواع الممنوحة (kinds)
 * - animated_avatar: صورة شخصية متحركة
 * التحقق يتم هنا على الخادم عند الحفظ وعند العرض؛ إخفاء الزر في الواجهة ليس حماية.
 */
export const PERKS = ["animated_background", "animated_avatar"] as const;
export type Perk = (typeof PERKS)[number];
export const BG_KINDS = ["gradient", "light", "seasonal", "tier", "video", "animated_image"] as const;
export type BgKind = (typeof BG_KINDS)[number];

/** الإعدادات الجاهزة لكل نوع (الرسم نفسه في الواجهات؛ الخادم يقبل هذه الأسماء فقط) */
export const BG_PRESETS: Record<"gradient" | "light" | "seasonal" | "tier", readonly string[]> = {
  gradient: ["aurora", "sunset", "royal", "ocean", "neon"],
  light: ["sparkles", "glow", "stars"],
  seasonal: ["ramadan", "eid", "winter", "summer", "newyear"],
  tier: ["vip_gold", "verified_royal", "creator_neon"],
};

/** خلفيات نوع الحساب: تحتاج أيضاً أن يكون الحساب من هذا النوع */
export function tierAllowed(preset: string, u: { isVip: boolean; verifiedType: string | null }) {
  if (preset === "vip_gold") return u.isVip;
  if (preset === "verified_royal") return !!u.verifiedType;
  if (preset === "creator_neon") return u.verifiedType === "creator";
  return false;
}

const P = schema.profilePerks;
const activeCond = () => and(isNull(P.revokedAt), or(isNull(P.expiresAt), gt(P.expiresAt, new Date())));

export async function activePerks(userId: string) {
  return db.select().from(P).where(and(eq(P.userId, userId), activeCond())).orderBy(P.createdAt);
}

/** ملخص الصلاحيات الفعّالة: هل الصورة المتحركة مسموحة، وما أنواع الخلفية المسموحة، وأقرب انتهاء */
export function summarize(rows: Array<typeof P.$inferSelect>, vb?: VerificationBenefits | null, vUntil?: Date | null) {
  const bg = rows.filter((r) => r.perk === "animated_background");
  const av = rows.filter((r) => r.perk === "animated_avatar");
  const vKinds = vb?.backgroundKinds ?? [];
  const kinds = [...new Set([...bg.flatMap((r) => (r.kinds?.length ? r.kinds : [...BG_KINDS])), ...vKinds])].filter((k): k is BgKind => (BG_KINDS as readonly string[]).includes(k));
  const until = (l: typeof rows) => (l.some((r) => !r.expiresAt) ? null : l.reduce<Date | null>((m, r) => (r.expiresAt && (!m || r.expiresAt > m) ? r.expiresAt : m), null));
  // مزايا نوع التوثيق تُضاف إلى منح الإدارة الفردية (ولا تلغيها)؛ وتنتهي بانتهاء التوثيق
  const later = (a: Date | null, b: Date | null | undefined) => (a === null || b === null || b === undefined ? null : a > b ? a : b);
  const vAv = !!vb?.animatedAvatar;
  return {
    animatedAvatar: av.length > 0 || vAv,
    animatedAvatarUntil: vAv ? (av.length ? later(until(av), vUntil ?? null) : vUntil ?? null) : av.length ? until(av) : null,
    backgroundKinds: kinds,
    backgroundUntil: vKinds.length ? (bg.length ? later(until(bg), vUntil ?? null) : vUntil ?? null) : bg.length ? until(bg) : null,
    fromVerification: { animatedAvatar: vAv, backgroundKinds: vKinds.filter((k) => (BG_KINDS as readonly string[]).includes(k)) },
  };
}

/** ملخص الصلاحيات الفعّالة لحساب: منح الإدارة الفردية + مزايا نوع توثيقه */
export async function perkSummary(userId: string) {
  const [[u], rows] = await Promise.all([
    db.select({ t: schema.users.verifiedType, until: schema.users.verifiedUntil }).from(schema.users).where(eq(schema.users.id, userId)),
    activePerks(userId),
  ]);
  const live = u?.t && (!u.until || u.until > new Date()) ? u.t : null;
  const vb = await benefitsOf(live);
  // مزايا باقة الاشتراك الفعّالة تُدمج مع مزايا التوثيق (الأوسع يغلب، والانتهاء الأبعد)
  const { planBenefitsOf } = await import("./plans.js");
  const pb = await planBenefitsOf(userId);
  if (!pb) return summarize(rows, vb, live ? u!.until : null);
  const merged = { ...(vb ?? {}), animatedAvatar: !!vb?.animatedAvatar || !!pb.benefits.animatedAvatar,
    backgroundKinds: [...new Set([...(vb?.backgroundKinds ?? []), ...(pb.benefits.backgroundKinds ?? [])])] };
  const vUntil = live ? u!.until : null;
  const until = live && vUntil === null ? null : vUntil && vUntil > pb.until ? vUntil : pb.until;
  return summarize(rows, merged, until);
}

/** ما يُعرض فعلاً: ما لم تعد صلاحيته فعّالة لا يُعرض حتى قبل أن تنظّفه المهمة الدورية */
export function effectiveDecor(u: { avatarAnimUrl: string | null; profileBg: ProfileBg | null; isVip: boolean; verifiedType: string | null }, s: ReturnType<typeof summarize>) {
  const bg = u.profileBg;
  const bgOk = !!bg && s.backgroundKinds.includes(bg.kind) && (bg.kind !== "tier" || tierAllowed(bg.preset ?? "", u));
  return { avatarAnimUrl: s.animatedAvatar ? u.avatarAnimUrl : null, profileBg: bgOk ? bg : null };
}

/** إزالة الزينة التي لم تعد مسموحة (بعد السحب أو الانتهاء) من حساب واحد */
export async function enforceDecor(userId: string) {
  const [u] = await db.select({ avatarAnimUrl: schema.users.avatarAnimUrl, profileBg: schema.users.profileBg, isVip: schema.users.isVip, verifiedType: schema.users.verifiedType }).from(schema.users).where(eq(schema.users.id, userId));
  if (!u) return;
  const eff = effectiveDecor(u, await perkSummary(userId));
  const patch: Partial<typeof schema.users.$inferInsert> = {};
  if (u.avatarAnimUrl && !eff.avatarAnimUrl) patch.avatarAnimUrl = null;
  if (u.profileBg && !eff.profileBg) patch.profileBg = null;
  if (Object.keys(patch).length) await db.update(schema.users).set(patch).where(eq(schema.users.id, userId));
}

/** مهمة دورية: الحسابات التي انتهت صلاحياتها مؤخراً */
export async function sweepExpiredPerks() {
  const rows = await db.selectDistinct({ userId: P.userId }).from(P)
    .where(and(isNull(P.revokedAt), lte(P.expiresAt, new Date()), gt(P.expiresAt, sql`now() - interval '2 days'`)));
  for (const r of rows) await enforceDecor(r.userId);
  return rows.length;
}
