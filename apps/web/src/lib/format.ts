import type { Locale } from "./i18n";
const tag = (l: Locale) => (l === "ar" ? "ar-MA" : l === "fr" ? "fr-FR" : "en-US");
export const fmtNum = (n: number | string | null | undefined, l: Locale) => new Intl.NumberFormat(tag(l), { notation: Number(n ?? 0) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n ?? 0));
export const fmtMoney = (cents: number, currency: string, l: Locale) => new Intl.NumberFormat(tag(l), { style: "currency", currency }).format((cents || 0) / 100 + 0);
export const fmtDate = (d: string | Date, l: Locale) => new Intl.DateTimeFormat(tag(l), { dateStyle: "medium", timeStyle: "short" }).format(new Date(d));
export const fmtDay = (d: string | Date, l: Locale) => new Intl.DateTimeFormat(tag(l), { dateStyle: "medium" }).format(new Date(d));
export function timeAgo(d: string | Date, t: (k: string) => string) {
  const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
  if (s < 45) return t("common.now");
  for (const [lim, div, u] of [[3600, 60, "m"], [86400, 3600, "h"], [604800, 86400, "d"], [Infinity, 604800, "w"]] as const) if (s < lim) return `${Math.floor(s / div)}${t(`time.${u}`)}`;
  return "";
}
