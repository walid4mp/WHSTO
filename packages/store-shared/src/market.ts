import { currencyExponent, type endpoints, type PublicProduct, type CallArgs, type Sort } from "@whsto/store-api";

/** ما تعرضه بطاقة المنتج: أرخص خيار متوفر، ونسبة التخفيض الحقيقية من السعر السابق الذي كتبه البائع */
export function cardOf(p: PublicProduct) {
  const stock = p.variants.some((v) => v.inStock), pool = stock ? p.variants.filter((v) => v.inStock) : p.variants;
  const low = pool.reduce<PublicProduct["variants"][number] | undefined>((a, b) => (!a || b.price.amount < a.price.amount ? b : a), undefined);
  return { low, stock, varies: pool.some((v) => v.price.amount !== low?.price.amount), off: offOf(low), /** يُضاف بلمسة: خيار واحد لا يحتاج اختياراً */ quick: p.store.acceptsOrders && stock && p.variants.length === 1 ? p.variants[0] : null };
}
export const offOf = (v?: { price: { amount: number }; compareAt: { amount: number } | null } | null) => (v?.compareAt && v.compareAt.amount > v.price.amount ? Math.floor((1 - v.price.amount / v.compareAt.amount) * 100) || null : null);

/** ترتيب وتصفية قائمة منتجات. near: الأقرب، ويحتاج مكان الزبون */
export type Browse = { sort: Sort | "near"; min: string; max: string; sale: boolean; stock: boolean; stars: boolean };
export const BROWSE: Browse = { sort: "new", min: "", max: "", sale: false, stock: false, stars: false };
export const SORT_KEYS = ["new", "near", "sold", "rating", "cheap", "dear"] as const;
export const filterCount = (b: Browse) => [b.min.trim() || b.max.trim(), b.sale, b.stock, b.stars].filter(Boolean).length;
const minor = (s: string, currency: string) => { const n = Number(s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[\s,٬]/g, "").replace("٫", ".")); return s.trim() && Number.isFinite(n) && n >= 0 ? Math.round(n * 10 ** currencyExponent(currency)) : undefined; };
type Q = NonNullable<CallArgs<typeof endpoints.marketplaceProducts>["query"]>;
/** currency: عملة المتجر أو عملة السوق المعروضة. الأسعار بعملات مختلفة لا تُقارن، فتُرسل عند الحاجة فقط */
export function browseQuery(b: Browse, currency: string, at?: { lat: number; lng: number } | null): Q {
  const minPrice = minor(b.min, currency), maxPrice = minor(b.max, currency), priced = minPrice !== undefined || maxPrice !== undefined || b.sort === "cheap" || b.sort === "dear";
  return { ...(b.sort === "near" ? at ?? {} : { sort: b.sort }), minPrice, maxPrice, sale: b.sale ? "1" : undefined, stock: b.stock ? "1" : undefined, stars: b.stars ? 4 : undefined, currency: priced ? currency : undefined };
}
export const rangeBad = (b: Browse) => { const a = minor(b.min, "DZD"), z = minor(b.max, "DZD"); return a !== undefined && z !== undefined && a > z; };

/** رسم خطي لكل تصنيف (24×24)، يظهر حتى تُنشر فيه منتجات بصور. تصنيف أضافته الإدارة لاحقاً يأخذ «other» */
export const CATEGORY_ICONS: Record<string, string> = {
  women: "M9 3c0 2 1.2 3 3 3s3-1 3-3M9 3 7.5 9.5 9.5 12 6 21h12l-3.5-9 2-2.5L15 3",
  men: "M8.5 3 3 6l1.8 4.5L7 9.7V21h10V9.7l2.2.8L21 6l-5.5-3M8.5 3c.4 1.8 1.7 2.8 3.5 2.8S15.1 4.800 15.500 3M12 6v5",
  kids: "M12 20a7.500 7.500 0 1 0 0-15 7.500 7.500 0 0 0 0 15ZM12 5c-1.600-1.300-.6-3 1-2.500M9.300 11.500h.01M14.700 11.500h.01M9 15c1.700 1.700 4.300 1.700 6 0",
  "shoes-bags": "M3 8.500V17h18v-1.500c0-1.800-1.300-2.700-3.500-3.100-2.700-.5-4.200-1.900-5.200-4.400L9.500 9.500C7.300 10.500 5 10 3 8.500ZM3 17v2h18v-2M12.500 10.800l1.500-1M14.500 12.300l1.200-1.300",
  beauty: "M9 10V5.500L14 3v7M8 10h7v3.500H8zM7 13.500h9V21H7z",
  jewelry: "M7.500 4h9L21 9.500 12 20.500 3 9.500 7.500 4ZM3 9.500h18M9 9.500l3 11 3-11M7.500 4 9 9.500l3-5.500 3 5.500L16.500 4",
  phones: "M7.500 2.500h9A1.500 1.500 0 0 1 18 4v16a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 6 20V4a1.500 1.500 0 0 1 1.500-1.500ZM10.500 18.500h3M6 15.500h12",
  electronics: "M4.500 5h15v10h-15zM2.500 18.500h19M9 15l-1 3.500M15 15l1 3.500",
  appliances: "M5 3h14v18H5zM5 7.500h14M8 5.300h.01M11 5.300h.01M12 18a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM9 14.500c1.500-1.300 4 1 6-.8",
  kitchen: "M4 10h16v5.500a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V10ZM2 12h2M20 12h2M6.500 7h11M12 7V4.500",
  home: "M5 11V8a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3M3 12.500a2 2 0 0 1 4 0V14h10v-1.500a2 2 0 0 1 4 0V18H3v-5.500ZM5.500 18v2M18.500 18v2",
  sports: "M6.500 7v10M3.500 9v6M17.500 7v10M20.500 9v6M6.500 12h11",
  "auto-tools": "M4 16.500v-4l2-6h12l2 6v4M4 12.500h16M4 16.500h16v2.500h-3v-2.500M4 16.500V19h3v-2.500M7.300 14.500h.01M16.700 14.500h.01",
  books: "M12 6.500C10 5 7 4.500 3.500 4.800v13.400C7 18 10 18.500 12 20c2-1.500 5-2 8.500-1.800V4.800C17 4.500 14 5 12 6.500ZM12 6.500V20",
  crafts: "M9 3h6M9.800 3c.3 3-4.300 4.800-4.300 10.500 0 4.500 3 7.500 6.500 7.500s6.500-3 6.500-7.500C18.500 7.800 13.900 6 14.200 3M6 11.500l3 2.500 3-2.500 3 2.500 3-2.500",
  food: "M12 7.500C10 5.500 5 5.800 5 11.500S8.800 21 10.500 21c.7 0 1-.4 1.500-.4s.8.4 1.500.4c1.700 0 5.500-3.800 5.500-9.500S14 5.500 12 7.500ZM12 7.500c0-2.500 1-4 3-4.500",
  other: "M4 4h6.500v6.500H4zM13.500 4H20v6.500h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z",
};
export const categoryIcon = (slug: string) => CATEGORY_ICONS[slug] ?? CATEGORY_ICONS.other;
export const STAR = "M12 2.800l2.850 5.900 6.450.9-4.700 4.500 1.150 6.450L12 17.450 6.250 20.550 7.400 14.100 2.700 9.600l6.450-.9L12 2.800Z";
/** 1250 ← «1.2K»: رقم قصير بلا مبالغة، يُقرّب للأسفل دائماً */
export const short = (n: number) => (n < 1000 ? String(n) : n < 1e6 ? `${Math.floor(n / 100) / 10}K` : `${Math.floor(n / 1e5) / 10}M`);

/** بيانات زبون بلا حساب، تبقى على جهازه وحده */
export type Contact = { recipient: string; phone: string; country: string; commune: number | null; city: string; line1: string };
export const CONTACT: Contact = { recipient: "", phone: "", country: "DZ", commune: null, city: "", line1: "" };
export type GuestLine = { variantId: string; qty: number };
/** حدود تجعل المحفوظ صغيراً: مخزن الهاتف الآمن لا يناسب نصوصاً طويلة */
export const GUEST_LINES = 40, GUEST_KEYS = 20;
export const packLines = (l: GuestLine[]) => l.map((x) => `${x.variantId}:${x.qty}`).join(",");
export const readLines = (s: string | null): GuestLine[] => (s ?? "").split(",").flatMap((x) => { const [variantId, n] = x.split(":"), qty = Number(n); return /^[0-9a-f-]{36}$/.test(variantId) && Number.isInteger(qty) && qty > 0 && qty < 100 ? [{ variantId, qty }] : []; });
export const readKeys = (s: string | null) => (s ?? "").split(",").filter((k) => /^[0-9a-f-]{36}$/.test(k));
