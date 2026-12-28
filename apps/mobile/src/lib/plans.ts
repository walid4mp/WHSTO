import { useEffect, useState } from "react";
import { api } from "./api";
import type { I18nText } from "./verification";

/**
 * (نسخة مطابقة لملف الموقع) باقات الاشتراك كما تديرها الإدارة. تُجلب مرة للصفحة كلها وتُشارك بين كل الشارات وصفحة الباقات.
 * badges تشمل الباقات المعطّلة أيضاً: مشترك باقة أُوقف بيعها يحتفظ بشارته حتى نهاية مدته.
 */
export type PlanBenefits = { badge?: boolean; avatarFrame?: boolean; animatedAvatar?: boolean; backgroundKinds?: string[]; searchBoost?: boolean; reachBoost?: boolean; videoLinks?: boolean; liveExclusive?: boolean; prioritySupport?: boolean; advancedAnalytics?: boolean; video4k?: boolean; noWatermark?: boolean; custom?: I18nText[] };
export type Plan = { key: string; name: I18nText; description: I18nText; color: string; icon: string; priceCoins: number | null; periodDays: number; benefits: PlanBenefits; limits: { storyDurationSec: number; storyStickers: number }; renewal: "auto" | "manual"; graceDays: number; active: boolean; purchasable: boolean };
export type PlanBadgeInfo = { key: string; name: I18nText; color: string; icon: string; badge: boolean };
type Data = { items: Plan[]; badges: PlanBadgeInfo[] };
let data: Data | null = null;
let pending: Promise<Data> | null = null;
const subs = new Set<() => void>();
export function loadPlans(force = false) {
  if (data && !force) return Promise.resolve(data);
  if (pending && !force) return pending;
  pending = api<Data>("/subscriptions/plans", force ? { query: { t: String(Date.now()) } } : {}).then((r) => { data = r; subs.forEach((f) => f()); return r; })
    .catch(() => data ?? { items: [], badges: [] }).finally(() => { pending = null; });
  return pending;
}
export function usePlans() {
  const [, bump] = useState(0);
  useEffect(() => { const f = () => bump((n) => n + 1); subs.add(f); if (!data) void loadPlans(); return () => { subs.delete(f); }; }, []);
  return data ?? { items: [], badges: [] };
}
export const badgeOf = (key?: string | null) => (key ? data?.badges.find((b) => b.key === key) ?? null : null);
/** قائمة المزايا المعروضة لباقة (بالمفاتيح المترجمة subs.benefits.*) */
export const BENEFIT_ORDER = ["badge", "avatarFrame", "animatedAvatar", "backgrounds", "advancedAnalytics", "searchBoost", "reachBoost", "videoLinks", "liveExclusive", "prioritySupport", "video4k", "noWatermark"] as const;
export function benefitKeys(b: PlanBenefits): string[] {
  return BENEFIT_ORDER.filter((k) => (k === "backgrounds" ? (b.backgroundKinds?.length ?? 0) > 0 : !!(b as Record<string, unknown>)[k]));
}
