/** القواميس المشتركة بين الويب والجوال. ar هو المرجع، و en/fr ملزمان بنفس البنية. */
import ar, { type Dict } from "./ar";
import en from "./en";
import fr from "./fr";

export type { Dict };
export * from "./shop";
export type Locale = "ar" | "en" | "fr";
export const DICTS: Record<Locale, Dict> = { ar, en, fr };
export const LOCALES: Array<{ code: Locale; label: string }> = [{ code: "ar", label: "العربية" }, { code: "en", label: "English" }, { code: "fr", label: "Français" }];
export const isRtl = (l: Locale) => l === "ar";

function lookup(d: Dict, key: string): string | undefined {
  let cur: unknown = d;
  for (const k of key.split(".")) { if (cur && typeof cur === "object" && k in cur) cur = (cur as Record<string, unknown>)[k]; else return undefined; }
  return typeof cur === "string" ? cur : undefined;
}

/** يترجم المفتاح مع استبدال {var}؛ يرجع للإنجليزية ثم للمفتاح نفسه */
export function translate(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  let s = lookup(DICTS[locale], key) ?? lookup(en, key) ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** نص محلي من حقل متعدد اللغات {ar,en,fr} */
export const localized = (locale: Locale, v: { ar?: string; en?: string; fr?: string } | null | undefined) => (v ? v[locale] || v.en || v.ar || "" : "");

const tag = (l: Locale) => (l === "ar" ? "ar-MA" : l === "fr" ? "fr-FR" : "en-US");
export const fmtNum = (n: number | string | null | undefined, l: Locale) => new Intl.NumberFormat(tag(l), { notation: Number(n ?? 0) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n ?? 0));
export const fmtMoney = (cents: number, currency: string, l: Locale) => new Intl.NumberFormat(tag(l), { style: "currency", currency }).format((cents || 0) / 100 + 0);
export const fmtDate = (d: string | Date, l: Locale) => new Intl.DateTimeFormat(tag(l), { dateStyle: "medium", timeStyle: "short" }).format(new Date(d));
export const fmtDay = (d: string | Date, l: Locale) => new Intl.DateTimeFormat(tag(l), { dateStyle: "medium" }).format(new Date(d));
export function timeAgo(d: string | Date, t: (k: string) => string) {
  const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
  if (s < 45) return t("common.now");
  for (const [lim, div, u] of [[3600, 60, "m"], [86400, 3600, "h"], [604800, 86400, "d"], [Infinity, 604800, "w"]] as const) if (s < lim) return `${Math.max(1, Math.floor(s / div))}${t(`time.${u}`)}`; // بين 45 و60 ثانية: "1د" لا "0د"
  return "";
}

/** تفضيلات الإشعارات: المفتاح هو فئة الخادم (NOTIF_CATEGORY)، والتسمية من settings.notif.* */
export const NOTIF_PREFS: Array<{ category: string; label: string }> = [
  { category: "likes", label: "like" }, { category: "comments", label: "comment" }, { category: "followers", label: "follow" },
  { category: "messages", label: "message" }, { category: "mentions", label: "mention" }, { category: "gifts", label: "gift" },
  { category: "live", label: "live" }, { category: "friends", label: "friend_request" }, { category: "games", label: "games" },
  { category: "visits", label: "profile_visit" },
];
