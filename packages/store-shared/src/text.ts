import { awaitsPayment, currencyExponent, StoreApiError, type endpoints, type Order, type Result } from "@whsto/store-api";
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
export const errorText = (lang: Lang, e: unknown) => { const k = `err.${e instanceof StoreApiError ? e.code : typeof e === "string" ? e : "generic"}`; const why = (e instanceof StoreApiError ? (e.details as { message?: unknown } | undefined)?.message : null), s = translate(lang, hasKey(k) ? k : "err.generic"); return typeof why === "string" && why ? `${s} (\u2068${why}\u2069)` : s; };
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
/** عناصر مفصولة بفاصلة اللغة. كل عنصر معزول الاتجاه، فلا ينقلب عنوان لاتيني داخل نص عربي. وناتج join سابق يبقى كما هو، لأن العزل فوق العزل يقلب ترتيبه */
export const join = (parts: Array<string | null | undefined | false>, lang: string) => parts.filter(Boolean).map((p) => (String(p).startsWith("\u2068") ? p : `\u2068${p}\u2069`)).join(lang === "ar" ? "، " : ", ");
export const dateTime = (iso: string, lang: string) => new Intl.DateTimeFormat(lang === "ar" ? "ar-MA" : lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));


export const dateOnly = (iso: string, lang: string) => new Intl.DateTimeFormat(lang === "ar" ? "ar-MA" : lang, { dateStyle: "medium" }).format(new Date(iso));
export const options = (o: Record<string, string>) => Object.values(o).join(" / ");
export const days = (t: Tr, r: { minDays: number | null; maxDays: number | null }) => (r.minDays === null || r.maxDays === null ? "" : r.minDays === r.maxDays ? t("cart.days", { n: r.maxDays }) : t("cart.days_range", { a: r.minDays, b: r.maxDays }));
/** المبلغ كما يُكتب في الحقل، بلا أصفار زائدة */
export const plain = (m: { amount: number; currency: string } | null) => { if (!m) return ""; const e = currencyExponent(m.currency), s = String(m.amount).padStart(e + 1, "0"); return e ? `${s.slice(0, -e)}.${s.slice(-e)}`.replace(/\.?0+$/, "") : s; };

type N = Result<typeof endpoints.notifications>["items"][number];
export const noticeText = (n: N, t: Tr, lang: string) => {
  const d = n.data as Record<string, string | undefined>, { title } = n.data as { title?: Text }, suffix = n.type === "moderation" ? (d.moderation === "ok" ? "_ok" : "_bad") : n.type === "marketplace" ? `_${d.marketplaceStatus}` : n.type === "product_moderation" ? `_${d.moderation}` : n.type === "order_update" || n.type.startsWith("case_") ? `_${d.status}` : "", k = `notif.${n.type}${suffix}`, role = `role.${d.role}`;
  return hasKey(k) ? t(k, { store: d.storeName ?? "", reason: d.reason ?? "", name: d.name ?? "", title: title ? pick(title, lang) : "", left: d.left ?? "", plan: d.plan ? pick(d.plan as Text, lang) : "", until: d.until ? dateOnly(d.until, lang) : "", number: d.number ?? "", role: hasKey(role) ? t(role) : "" }) : n.type;
};
/** سُئل عن الوصول ولم يُسأل بعدُ عن التقييم، أي لم يُعرف أنه وصل */
export const asksArrival = (n: N, all: N[]) => n.type === "order_ask" && !all.some((x) => x.type === "rate_ask" && x.data.orderId === n.data.orderId);
/** وجهة الإشعار، بالمسارات المشتركة بين الموقع والتطبيق */
export const noticeLink = (n: Pick<N, "type" | "storeId" | "data">) => {
  const { orderId: id, productId } = n.data as { orderId?: string; productId?: string };
  if (n.type === "chat_reply") return `/chats/${n.storeId}`;
  if (n.type === "chat_new") return `/sell/${n.storeId}/chats/${(n.data as { chatId?: string }).chatId}`;
  if (n.type === "order_update" || n.type === "review_reply" || n.type === "review_hidden" || n.type === "pay_ask" || n.type === "order_ask" || n.type === "rate_ask") return `/orders/${id}`;
  if (n.type.startsWith("fav_")) return `/p/${productId}`;
  if (n.type === "cart_left") return "/cart";
  if (!n.storeId || n.type === "store_invite" || n.type === "case_report" || n.type.startsWith("admin_")) return null;
  if (n.type.startsWith("plan_")) return `/sell/${n.storeId}/plan`;
  if (n.type.startsWith("stock_")) return `/sell/${n.storeId}/products/${productId}`;
  return id ? `/sell/${n.storeId}/orders/${id}` : `/sell/${n.storeId}`;
};
export const orderTone = (s: Order["status"]) => (s === "delivered" ? "good" : s === "cancelled" || s === "returned" ? "bad" : "plain") as "good" | "bad" | "plain";

/** سطر الدفع في الطلب، بالمال الذي وصل فعلاً */
export const payText = (t: Tr, o: Order) => o.paymentMethod === "cod" || o.paymentStatus === "refunded" ? t(`order.pay.${o.paymentStatus}`) : o.paymentStatus === "paid" ? t(o.testPayment ? "pay.test_paid" : "pay.online_paid") : t(awaitsPayment(o) ? "pay.awaiting" : "pay.never");
export const eventText = (t: Tr, e: Order["events"][number]) => e.by === "system" && e.type === "paid" ? t("pay.event") : e.by === "system" && e.type === "cancelled" ? t("pay.auto_cancelled") : t(`order.event.${e.type}`);
/** أسماء المزودين كما هي في كل لغة */
export const PROVIDER_NAMES = { chargily: "Chargily Pay", yalidine: "Yalidine", zrexpress: "ZR Express" } as const;
/** يقبل الرقم كما يكتبه الجزائريون (0555...) ويحوّله إلى الصيغة الدولية */
export const phoneOf = (country: string, s: string) => {
  const p = s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[\s().-]/g, "").replace(/^00/, "+");
  return country === "DZ" && /^0[1-9]\d{7,8}$/.test(p) ? `+213${p.slice(1)}` : p;
};
export const distanceText = (t: Tr, km: number) => (km < 0.95 ? t("place.m", { n: Math.max(50, Math.round(km * 20) * 50) }) : t("place.km", { n: km < 10 ? Math.round(km * 10) / 10 : Math.round(km) }));
export const mapLink = (p: { lat: number; lng: number }) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
/** يُرسل للخادم موقع تقريبي (نحو كيلومتر)، والمسافة الدقيقة تُحسب على الجهاز */
export const rough = (p: { lat: number; lng: number }) => ({ lat: Math.round(p.lat * 100) / 100, lng: Math.round(p.lng * 100) / 100 });
/** المسافة بالكيلومتر، هنا كي لا يُحمَّل ملف البلديات لحسابها */
export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180, h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** مكان الزبون المحفوظ على جهازه، بالاسم كي يُعرض فوراً */
export type Place = { commune: number; wilaya: number; ar: string; fr: string; lat: number; lng: number };
export const placeLabel = (p: { ar: string; fr: string }, lang: string) => (lang === "ar" ? p.ar : p.fr);
/** شركات توصيل معروفة في الجزائر، اقتراحاً لاسم الشركة عند كتابة رقم التتبع يدوياً */
export const CARRIERS = ["Yalidine", "ZR Express", "Maystro Delivery", "EMS Champion Post", "Algérie Poste", "Ecotrack", "Noest Express", "Guepex"];
