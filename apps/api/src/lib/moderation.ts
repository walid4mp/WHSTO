import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";

/**
 * إشراف أولي سريع قائم على القواعد (كلمات محظورة يحددها المشرف + كشف الرسائل المزعجة).
 * الإشراف بالذكاء الاصطناعي يعمل لاحقاً بشكل غير متزامن عبر lib/ai.ts ويُنشئ بلاغات للمراجعة.
 */
let cache: { at: number; blocked: string[]; sensitive: string[] } | null = null;
async function lists() {
  if (cache && Date.now() - cache.at < 60_000) return cache;
  const [b] = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, "moderation"));
  const v = (b?.value ?? {}) as { blockedTerms?: string[]; sensitiveTerms?: string[] };
  cache = { at: Date.now(), blocked: (v.blockedTerms ?? []).map((s) => s.toLowerCase()), sensitive: (v.sensitiveTerms ?? []).map((s) => s.toLowerCase()) };
  return cache;
}
export function invalidateModerationCache() { cache = null; }

export async function moderateText(text: string, _userId?: string) {
  const t = text.toLowerCase().normalize("NFKC");
  const l = await lists();
  const hit = l.blocked.find((w) => w && t.includes(w));
  if (hit) return { blocked: true, sensitive: false, reason: "blocked_term" };
  const links = (t.match(/https?:\/\//g) ?? []).length;
  if (links > 5) return { blocked: true, sensitive: false, reason: "too_many_links" };
  if (/(.)\1{30,}/.test(t)) return { blocked: true, sensitive: false, reason: "spam_pattern" };
  return { blocked: false, sensitive: l.sensitive.some((w) => w && t.includes(w)), reason: null as string | null };
}
