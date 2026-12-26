import { useEffect, useState } from "react";
import { api } from "./api";

/**
 * أنواع التوثيق كما تديرها الإدارة (الاسم واللون والرمز والمزايا).
 * تُجلب مرة واحدة للصفحة كلها وتُشارك بين كل الشارات؛ الشارة تعمل بلون افتراضي حتى تصل.
 */
export type I18nText = { ar?: string; en?: string; fr?: string };
export type VerificationType = {
  key: string; name: I18nText; description: I18nText; requirements: I18nText; color: string; icon: string;
  benefits: { avatarFrame?: boolean; animatedAvatar?: boolean; backgroundKinds?: string[]; searchBoost?: boolean; reachBoost?: boolean; videoLinks?: boolean; liveExclusive?: boolean; prioritySupport?: boolean };
  requestable: boolean; active: boolean; defaultMonths: number | null; priceCoins?: number | null; purchasable?: boolean; priceCents?: number | null; trialDays?: number;
};
let types: VerificationType[] | null = null;
let pending: Promise<VerificationType[]> | null = null;
const subs = new Set<() => void>();
export function loadVerificationTypes(force = false) {
  if (types && !force) return Promise.resolve(types);
  if (pending && !force) return pending;
  pending = api<{ items: VerificationType[] }>("/verification/types", force ? { query: { t: String(Date.now()) } } : {}).then((r) => { types = r.items; subs.forEach((f) => f()); return r.items; })
    .catch(() => types ?? []).finally(() => { pending = null; });
  return pending;
}
export function useVerificationTypes() {
  const [, bump] = useState(0);
  useEffect(() => { const f = () => bump((n) => n + 1); subs.add(f); if (!types) void loadVerificationTypes(); return () => { subs.delete(f); }; }, []);
  return types ?? [];
}
export const typeOf = (key?: string | null) => (key ? types?.find((t) => t.key === key) ?? null : null);
export const txt = (o: I18nText | undefined, locale: string) => (o ? (o as Record<string, string | undefined>)[locale] || o.en || o.ar || o.fr || "" : "");

/** رسوم الرموز داخل الشارة (مربع 24): الأبيض فوق لون النوع */
export const BADGE_GLYPHS: Record<string, { d: string; fill?: boolean }> = {
  check: { d: "M8 12.4l2.7 2.7L16.2 9.6" },
  star: { d: starPath(12, 12.2, 4.9, 2.1), fill: true },
  crown: { d: "M7.4 15.6h9.2l.9-6.2-3.2 2.5L12 7.8l-2.3 4.1-3.2-2.5z", fill: true },
  shield: { d: "M12 6.9l4.6 1.8v3.2c0 2.7-1.9 4.5-4.6 5.3-2.7-.8-4.6-2.6-4.6-5.3V8.7z", fill: true },
  building: { d: "M8.2 16.6V8.6L12 7.1l3.8 1.5v8M10.2 10.4h.01M13.8 10.4h.01M10.2 12.9h.01M13.8 12.9h.01M11 16.6v-2h2v2" },
  mic: { d: "M12 7.3a1.8 1.8 0 0 1 1.8 1.8v2.5a1.8 1.8 0 0 1-3.6 0V9.1A1.8 1.8 0 0 1 12 7.3zM9 11.6a3 3 0 0 0 6 0M12 14.7v1.9" },
  flame: { d: "M12 6.8c.6 2.1 2.9 3.1 2.9 5.8A2.9 2.9 0 0 1 12 15.6a2.9 2.9 0 0 1-2.9-3c0-1.3.7-2.1 1.3-2.7.1 1 .6 1.6 1.1 1.8-.3-1.6-.1-3.3.5-4.9z", fill: true },
  diamond: { d: "M9 8.6h6l2 2.6-5 5.5-5-5.5z", fill: true },
};
function starPath(cx: number, cy: number, r1: number, r2: number) {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) { const r = i % 2 ? r2 : r1, a = -Math.PI / 2 + (i * Math.PI) / 5; pts.push(`${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`); }
  return `M${pts.join("L")}z`;
}
/** الختم المسنّن حول الرمز (12 سناً) */
export const SEAL_PATH = (() => {
  const pts: string[] = [];
  for (let i = 0; i < 24; i++) { const r = i % 2 ? 9.6 : 11.2, a = -Math.PI / 2 + (i * Math.PI) / 12; pts.push(`${(12 + r * Math.cos(a)).toFixed(2)} ${(12 + r * Math.sin(a)).toFixed(2)}`); }
  return `M${pts.join("L")}z`;
})();

/** مزايا تُعرض في بطاقة الشراء بالترتيب */
export const BENEFIT_KEYS = ["reachBoost", "videoLinks", "liveExclusive", "prioritySupport", "searchBoost", "avatarFrame", "animatedAvatar"] as const;
/** مفتاح عدم تكرار لكل محاولة شراء (يمنع الخصم مرتين عند النقر المزدوج أو إعادة الإرسال) */
export const purchaseKey = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
