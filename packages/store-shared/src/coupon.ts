import { formatMoney, parseMoney, zCouponCode, type Coupon, type CouponTerms } from "@whsto/store-api";
import { dateTime, join, type Lang } from "./text";
import type { Key } from "./strings";

type T = (k: Key, v?: Record<string, string | number>) => string;
export const couponWorth = (t: T, c: CouponTerms, lang: Lang) => t("coupon.off", { v: c.percent !== null ? `\u2066${c.percent}%\u2069` : formatMoney(c.amount!, lang) });
export const couponTone = (c: Coupon) => (c.endsAt && Date.parse(c.endsAt) <= Date.now()) || (c.maxUses !== null && c.used >= c.maxUses) ? "over" as const : c.active ? "on" as const : "paused" as const;
export const couponFacts = (t: T, c: Coupon, lang: Lang) => join([c.min.amount > 0 && t("coupon.from", { v: formatMoney(c.min, lang) }), c.maxUses === null ? t("coupon.used", { n: c.used }) : t("coupon.used_of", { n: c.used, max: c.maxUses }), c.endsAt && t("coupon.until", { d: dateTime(c.endsAt, lang) })], lang);
export const COUPON_DAYS = [3, 7, 14, 30] as const;
export const COUPON = { code: "", kind: "percent" as "percent" | "amount", value: "", min: "", max: "", days: "" };
export type CouponDraft = typeof COUPON;
/** ما كتبه البائع إلى ما يقبله الخادم. يرمي رمز الخطأ */
export function couponInput(f: CouponDraft, currency: string, now = Date.now()) {
  const code = zCouponCode.safeParse(f.code), digits = (s: string) => Number(s.trim().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)) || NaN);
  if (!code.success) throw "coupon_format";
  const percent = f.kind === "percent" ? digits(f.value) : null, amount = f.kind === "amount" ? parseMoney(f.value, currency) : null;
  if (percent !== null ? !(Number.isInteger(percent) && percent >= 1 && percent <= 90) : !amount) throw "coupon_value";
  const min = f.min.trim() ? parseMoney(f.min, currency) : 0, maxUses = f.max.trim() ? digits(f.max) : null;
  if (min === null) throw "price_invalid";
  if (maxUses !== null && !(Number.isInteger(maxUses) && maxUses >= 1 && maxUses <= 1_000_000)) throw "coupon_uses";
  return { code: code.data, percent, amount, min, maxUses, endsAt: f.days ? new Date(now + Number(f.days) * 86400_000).toISOString() : null };
}
