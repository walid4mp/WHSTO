/** وصل WHSTO SOCIAL بالمتجر: مشترك بين الموقع والتطبيق. منفصل عن القواميس الكبيرة عمداً */
import type { Locale } from "./index";

const TEXT = {
  store: ["المتجر", "Store", "Boutique"], storeHint: ["تسوّق أو افتح متجرك", "Shop or open your store", "Achetez ou ouvrez votre boutique"],
  visit: ["زيارة المتجر", "Visit store", "Voir la boutique"], view: ["عرض المنتج", "View product", "Voir le produit"],
  noOpen: ["تعذّر فتح المتجر", "Couldn't open the store", "Impossible d'ouvrir la boutique"], gone: ["هذا المنتج لم يعد معروضاً", "This product is no longer listed", "Ce produit n'est plus en vente"], from: ["من {store}", "From {store}", "Chez {store}"], out: ["نفد", "Sold out", "Épuisé"],
} satisfies Record<string, [string, string, string]>;
export const shopText = (l: Locale, k: keyof typeof TEXT, v?: { store: string }) => TEXT[k][l === "ar" ? 0 : l === "fr" ? 2 : 1].replace("{store}", v?.store ?? "");

/** عناوين المتجر المعروفة: المنشورات القديمة تبقى تعمل بعد تغيير النطاق */
const HOSTS = ["store.whsto.com", "whsto-store.onrender.com"];
const LINK = /(?<!\S)https?:\/\/([^\s/]+)\/p\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?=$|[\s?#])[^\s]*/;
export const hasShopLink = (text: string) => LINK.test(text);
/** رابط منتج من متجرنا في نص المنشور، والنص بلا الرابط إن كان في آخره */
export function shopLink(text: string, storeUrl?: string | null) {
  const m = LINK.exec(text); if (!m) return null;
  const own = storeUrl ? /^https?:\/\/([^/]+)/.exec(storeUrl)?.[1] : undefined;
  if (m[1] !== own && !HOSTS.includes(m[1])) return null;
  return { id: m[2], url: m[0], text: text.trimEnd().endsWith(m[0]) ? text.trimEnd().slice(0, -m[0].length).trimEnd() : text };
}

export type ShopStore = { id: string; slug: string; name: string; logoUrl: string | null };
type Money = { amount: number; currency: string };
export type ShopProduct = { id: string; title: Partial<Record<Locale, string>>; images: Array<{ url: string }>; store: { slug: string; name: string }; variants: Array<{ price: Money; compareAt: Money | null; inStock: boolean }> };
const TAG = { ar: "ar-MA", fr: "fr-FR", en: "en-US" };
/** نفس حساب المتجر: المبلغ بأصغر وحدة للعملة */
export function shopPrice(m: Money, l: Locale) {
  const o = { style: "currency", currency: m.currency } as const, exp = new Intl.NumberFormat("en", o).resolvedOptions().maximumFractionDigits ?? 2;
  return new Intl.NumberFormat(TAG[l], { ...o, trailingZeroDisplay: "stripIfInteger" } as Intl.NumberFormatOptions).format(m.amount / 10 ** exp);
}
/** ما يظهر على بطاقة المنتج: أرخص المتوفر */
export function shopCard(p: ShopProduct, l: Locale) {
  const on = p.variants.filter((v) => v.inStock), v = [...(on.length ? on : p.variants)].sort((a, b) => a.price.amount - b.price.amount)[0];
  return { title: p.title[l] || Object.values(p.title).find(Boolean) || "", image: p.images[0]?.url ?? null, store: p.store.name, out: !on.length, price: v ? shopPrice(v.price, l) : "", was: v?.compareAt ? shopPrice(v.compareAt, l) : null };
}
