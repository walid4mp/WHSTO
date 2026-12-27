import { getSetting } from "./identity.js";

/**
 * إعدادات الميزات الاجتماعية التي تتحكم بها الإدارة (site_settings). كل مفتاح له قيم افتراضية آمنة،
 * والقيمة المخزنة تُدمج فوقها سطحياً، فلا تتعطل ميزة إن لم يُحفظ إعدادها بعد.
 */
export const SOCIAL_DEFAULTS = {
  "social.comments": { enabled: true, reactions: true, pinning: true, maxLength: 2000, perHour: 120 },
  "social.mentions": { enabled: true, maxPerItem: 15, notify: true },
  "social.reels": { enabled: true, maxDurationSec: 180, allowDownloadDefault: true, allowRemixDefault: true },
  "social.reelEditor": { text: true, music: true, stickers: true, drawing: true, filters: true, speed: true, trim: true, cover: true, drafts: true, maxDrafts: 20 },
  "social.music": { library: true, userUpload: true, maxClipSec: 60 },
  "social.stickers": { emoji: true, whsto: true, gif: true, poll: true, question: true, mention: true, location: true },
  "social.presence": { enabled: true, lastSeen: true, typing: true },
  "social.messaging": { readReceipts: true, deliveryReceipts: true, profileShare: true, maxFileMb: 100 },
  "social.calls": { logInChat: true },
  /** سياسة الأرقام المعدّلة إدارياً: عند التفعيل تظهر علامة «يتضمن تعديلاً إدارياً» بجانب أعداد الحساب */
  "stats.policy": { discloseAdjusted: false },
  "username.policy": { mode: "approval" as "auto" | "approval" | "admin_only", cooldownDays: 30, requireReason: false, reserved: [] as string[] },
} as const;
export type SocialKey = keyof typeof SOCIAL_DEFAULTS;
export const SOCIAL_KEYS = Object.keys(SOCIAL_DEFAULTS) as SocialKey[];

type Widen<T> = { -readonly [K in keyof T]: T[K] extends boolean ? boolean : T[K] extends number ? number : T[K] extends readonly string[] ? string[] : T[K] };
const cache = new Map<string, { v: unknown; at: number }>();
/** قراءة مع ذاكرة 15 ثانية (تُمسح فوراً عند الحفظ من لوحة الإدارة) */
export async function social<K extends SocialKey>(key: K): Promise<Widen<(typeof SOCIAL_DEFAULTS)[K]>> {
  const c = cache.get(key);
  if (c && Date.now() - c.at < 15_000) return c.v as Widen<(typeof SOCIAL_DEFAULTS)[K]>;
  const v = await getSetting(key, { ...SOCIAL_DEFAULTS[key] } as Record<string, unknown>);
  cache.set(key, { v, at: Date.now() });
  return v as Widen<(typeof SOCIAL_DEFAULTS)[K]>;
}
export const invalidateSocial = (key?: string) => { if (key) cache.delete(key); else cache.clear(); };

/** أسماء محجوزة دائماً (إضافة إلى ما تحدده الإدارة) */
export const BUILTIN_RESERVED = ["admin", "administrator", "whsto", "whsto_official", "support", "help", "root", "system", "moderator", "staff", "official", "security", "api", "www", "settings", "null", "undefined", "me"];

/** الأعداد المعروضة للحساب = الحقيقية + الزيادات الإدارية (منفصلة في قاعدة البيانات)؛ المستوى المعروض من النقاط المعروضة */
type StatRow = { followerCount: number; followerBoost?: number | null; followingCount: number; followingBoost?: number | null; postCount: number; postBoost?: number | null; xp: number; xpBoost?: number | null; level: number };
export const hasBoost = (u: StatRow) => !!(u.followerBoost || u.followingBoost || u.postBoost || u.xpBoost);
export function shownStats(u: StatRow) {
  const xp = u.xp + (u.xpBoost ?? 0);
  return {
    followerCount: u.followerCount + (u.followerBoost ?? 0),
    followingCount: u.followingCount + (u.followingBoost ?? 0),
    postCount: u.postCount + (u.postBoost ?? 0),
    xp, level: u.xpBoost ? Math.floor(Math.sqrt(Math.max(xp, 0) / 100)) + 1 : u.level,
  };
}
