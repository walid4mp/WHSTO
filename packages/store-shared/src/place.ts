import type { PublicRate } from "@whsto/store-api";
import { communeOf, placeName, wilayaOf, wilayas, type Wilaya } from "@whsto/store-api/dz";
import { join, translate, type Lang, type Tr } from "./text";

export * from "@whsto/store-api/dz";

/** «باب الزوار، الجزائر» */
export const communeLabel = (code: number | null | undefined, lang: string) => { const c = communeOf(code); return c ? join([placeName(c, lang), placeName(wilayaOf(c.wilaya)!, lang)], lang) : ""; };
export const wilayaLabel = (w: Wilaya, lang: string) => `${String(w.code).padStart(2, "0")} ${placeName(w, lang)}`;
/** بلديات الولاية مرتبة بلغة المستخدم */
export const communesOf = (wilaya: number, lang: string) => [...(wilayaOf(wilaya)?.communes ?? [])].sort((a, b) => placeName(a, lang).localeCompare(placeName(b, lang), lang));

// ── مناطق البيع: قائمة رموز فيها الولاية الكاملة أو بلديات منها ──
export const wilayaState = (zones: number[], w: Wilaya): "all" | "some" | "none" => (zones.includes(w.code) ? "all" : w.communes.some((c) => zones.includes(c.code)) ? "some" : "none");
const without = (zones: number[], w: Wilaya) => { const own = new Set([w.code, ...w.communes.map((c) => c.code)]); return zones.filter((z) => !own.has(z)); };
export const toggleWilaya = (zones: number[], w: Wilaya) => (wilayaState(zones, w) === "all" ? without(zones, w) : [...without(zones, w), w.code]);
export function toggleCommune(zones: number[], code: number) {
  const w = wilayaOf(communeOf(code)!.wilaya)!, on = zones.includes(w.code) ? w.communes.map((c) => c.code) : w.communes.map((c) => c.code).filter((c) => zones.includes(c));
  const next = on.includes(code) ? on.filter((c) => c !== code) : [...on, code];
  return [...without(zones, w), ...(next.length === w.communes.length ? [w.code] : next)];
}
/** ولاية كاملة باسمها، وغيرها بأسماء بلدياتها أو عددها */
export const zoneNames = (zones: number[], lang: Lang): string[] => wilayas().flatMap((w) => {
  if (zones.includes(w.code)) return [w.code === 16 ? translate(lang, "place.wilaya_of", { name: placeName(w, lang) }) : placeName(w, lang)]; // الجزائر الولاية لا البلد
  const some = w.communes.filter((c) => zones.includes(c.code));
  return !some.length ? [] : some.length <= 2 ? some.map((c) => (c[lang === "ar" ? "ar" : "fr"] === placeName(w, lang) ? translate(lang, "place.commune_of", { name: placeName(c, lang) }) : placeName(c, lang))) : [translate(lang, "place.some", { name: placeName(w, lang), n: some.length })];
});
const simple = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f\u064b-\u065f]/g, "").toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
export function findWilayas(q: string) {
  const x = simple(q.trim()); if (!x) return wilayas();
  const hit = (p: { ar: string; fr: string }) => simple(p.ar).includes(x) || simple(p.fr).includes(x);
  return wilayas().filter((w) => hit(w) || String(w.code) === x || w.communes.some(hit));
}
/** أين يوصل المتجر، بأسماء قليلة تكفي للعرض */
export function deliveryPlaces(rates: PublicRate[], lang: Lang, t: Tr): { all: boolean; names: string[] } {
  const dz = rates.filter((r) => r.kind !== "pickup" && (!r.countries.length || r.countries.includes("DZ")));
  return dz.some((r) => !r.zones.length) ? { all: true, names: [t("store.delivers_dz")] } : { all: false, names: zoneNames([...new Set(dz.flatMap((r) => r.zones))], lang) };
}
