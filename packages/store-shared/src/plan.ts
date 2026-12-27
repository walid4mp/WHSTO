import { PLAN_FEATURES, PLAN_MONTHS, type MerchantStore, type Plan } from "@whsto/store-api";
import type { Tr } from "./text";

export type Months = (typeof PLAN_MONTHS)[number];
export const planTotal = (p: Plan, months: number) => ({ amount: p.price!.amount * months, currency: p.price!.currency });
export const daysLeft = (until: string, now = Date.now()) => Math.max(0, Math.ceil((Date.parse(until) - now) / 86400_000));
/** ما في الباقة وما ليس فيها، بترتيب واحد كي تسهل المقارنة */
export const planPerks = (t: Tr, p: Plan, lang: string) => {
  const n = (v: number) => new Intl.NumberFormat(lang === "ar" ? "ar-MA" : lang).format(v);
  return [{ text: t("plan.products", { n: n(p.maxProducts) }), on: true }, { text: t("plan.members", { n: n(p.maxMembers) }), on: true }, ...PLAN_FEATURES.map((f) => ({ text: t(`plan.f.${f}`), on: p[f] }))];
};
/** هل نسأل الخادم عن الاشتراك لنعرض شريط التنبيه؟ خادم قديم لا يرسل الحقلين */
export const planDue = (s: Pick<MerchantStore, "planLocked" | "planUntil">) => !!s.planLocked || (!!s.planUntil && daysLeft(s.planUntil) <= 7);
export const STATS_DAYS = [7, 30, 90] as const;
