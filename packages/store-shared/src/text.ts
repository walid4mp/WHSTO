import { currencyExponent, StoreApiError, type endpoints, type Order, type Result } from "@whsto/store-api";
import { STRINGS, type Key } from "./strings";

export const LANGS = { ar: "العربية", en: "English", fr: "Français" } as const;
export type Lang = keyof typeof LANGS;
export type Vars = Record<string, string | number>;
export type Tr = (k: Key, v?: Vars) => string;
export const translate = (lang: Lang, k: Key, v?: Vars) => {
  const s: string = STRINGS[k][lang === "ar" ? 0 : lang === "en" ? 1 : 2];
  return v ? s.replace(/\{(\w+)\}/g, (_, n: string) => String(v[n] ?? "")) : s;
};
export const hasKey = (k: string): k is Key => Object.hasOwn(STRINGS, k);
/** رسالة خطأ من رمز الخادم، أو رمز نصي من فحص محلي */
export const errorText = (lang: Lang, e: unknown) => { const k = `err.${e instanceof StoreApiError ? e.code : typeof e === "string" ? e : "generic"}`; return translate(lang, hasKey(k) ? k : "err.generic"); };
export const isGone = (e: unknown) => e instanceof StoreApiError && (e.status === 404 || e.status === 400);

export type Text = { ar?: string; en?: string; fr?: string };
/** نص بلغة الزائر، ثم لغة المتجر، ثم أي لغة متاحة */
export const pick = (t: Text, lang: string, fallback?: string) => t[lang as keyof Text] || t[fallback as keyof Text] || t.ar || t.en || t.fr || "";
/** الحقول الفارغة تُحذف: العقد لا يقبل نصاً فارغاً */
export const compact = (t: Text): Text => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v?.trim()]).filter(([, v]) => v));

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
/** لون كتابة مقروء فوق لون المتجر */
export const inkOn = (hex: string) => (contrast(hex, "#ffffff") >= contrast(hex, "#1b1033") ? "#ffffff" : "#1b1033");
export const ACCENTS = ["#5b34c4", "#0b6e4f", "#b3261e", "#0f5c8c", "#c2570c", "#8a1c5b", "#f0b429", "#26324a"];
/** متجر لم يختر لوناً يأخذ لوناً ثابتاً من اسمه، فلا يتشابه الشارع كله */
export const accentOf = (s: { slug: string; theme: { accent?: string } }) => s.theme.accent ?? ACCENTS[[...s.slug].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % ACCENTS.length];

export const slugify = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
/** عناصر مفصولة بفاصلة اللغة. كل عنصر معزول الاتجاه، فلا ينقلب عنوان لاتيني داخل نص عربي */
export const join = (parts: Array<string | null | undefined | false>, lang: string) => parts.filter(Boolean).map((p) => `\u2068${p}\u2069`).join(lang === "ar" ? "، " : ", ");
export const dateTime = (iso: string, lang: string) => new Intl.DateTimeFormat(lang === "ar" ? "ar-MA" : lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));


export const options = (o: Record<string, string>) => Object.values(o).join(" / ");
export const days = (t: Tr, r: { minDays: number | null; maxDays: number | null }) => (r.minDays === null || r.maxDays === null ? "" : r.minDays === r.maxDays ? t("cart.days", { n: r.maxDays }) : t("cart.days_range", { a: r.minDays, b: r.maxDays }));
/** المبلغ كما يُكتب في الحقل، بلا أصفار زائدة */
export const plain = (m: { amount: number; currency: string } | null) => { if (!m) return ""; const e = currencyExponent(m.currency), s = String(m.amount).padStart(e + 1, "0"); return e ? `${s.slice(0, -e)}.${s.slice(-e)}`.replace(/\.?0+$/, "") : s; };

type N = Result<typeof endpoints.notifications>["items"][number];
export const noticeText = (n: N, t: Tr) => {
  const d = n.data as Record<string, string | undefined>, suffix = n.type === "moderation" ? (d.moderation === "ok" ? "_ok" : "_bad") : n.type === "marketplace" ? `_${d.marketplaceStatus}` : n.type === "product_moderation" ? `_${d.moderation}` : n.type === "order_update" || n.type.startsWith("case_") ? `_${d.status}` : "", k = `notif.${n.type}${suffix}`, role = `role.${d.role}`;
  return hasKey(k) ? t(k, { store: d.storeName ?? "", reason: d.reason ?? "", number: d.number ?? "", role: hasKey(role) ? t(role) : "" }) : n.type;
};
/** وجهة الإشعار، بالمسارات المشتركة بين الموقع والتطبيق */
export const noticeLink = (n: N) => {
  const id = (n.data as { orderId?: string }).orderId;
  if (n.type === "order_update") return `/orders/${id}`;
  if (!n.storeId || n.type === "store_invite" || n.type === "case_report") return null;
  return id ? `/sell/${n.storeId}/orders/${id}` : `/sell/${n.storeId}`;
};
export const orderTone = (s: Order["status"]) => (s === "delivered" ? "good" : s === "cancelled" || s === "returned" ? "bad" : "plain") as "good" | "bad" | "plain";
