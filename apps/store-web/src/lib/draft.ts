import { parseMoney, type MerchantProduct } from "@whsto/store-api";
import { currencyExponent } from "@whsto/store-api";
import { compact } from "./util";

type Text = { ar?: string; en?: string; fr?: string };
export type DraftVariant = { key: string; id?: string; values: string[]; price: string; compareAt: string; sku: string; stock: string; trackStock: boolean; active: boolean; onHand: number };
export type Draft = { title: Text; description: Text; categoryId: string; images: Array<{ mediaId: string; url: string }>; options: string[]; variants: DraftVariant[] };

let n = 0;
export const blankVariant = (values: string[] = []): DraftVariant => ({ key: `n${++n}`, values, price: "", compareAt: "", sku: "", stock: "0", trackStock: true, active: true, onHand: 0 });
export const blankDraft = (): Draft => ({ title: {}, description: {}, categoryId: "", images: [], options: [], variants: [blankVariant()] });
/** المبلغ كما يُكتب في الحقل، بأرقام لاتينية وبمنازل العملة */
export const major = (minor: number, currency: string) => (minor / 10 ** currencyExponent(currency)).toFixed(currencyExponent(currency));

export function fromProduct(p: MerchantProduct): Draft {
  const options = [...new Set(p.variants.flatMap((v) => Object.keys(v.options)))];
  return {
    title: p.title, description: p.description, categoryId: p.categoryId ?? "", images: p.images, options,
    variants: p.variants.map((v) => ({
      key: v.id, id: v.id, values: options.map((o) => v.options[o] ?? ""), price: major(v.price.amount, v.price.currency), compareAt: v.compareAt ? major(v.compareAt.amount, v.compareAt.currency) : "",
      sku: v.sku ?? "", stock: "0", trackStock: v.trackStock, active: v.active, onHand: v.stock,
    })),
  };
}

export type Problem = "title_required" | "price_invalid" | "compare_at_must_exceed_price" | "option_name_required" | "option_value_required" | "duplicate_options" | "stock_invalid";
/** يفحص المسودة قبل الإرسال ويحولها إلى ما يقبله الخادم */
export function toInput(d: Draft, currency: string): { problem: Problem; at?: string } | { input: ReturnType<typeof build> } {
  const names = d.options.map((o) => o.trim());
  if (!Object.keys(compact(d.title)).length) return { problem: "title_required" };
  if (names.some((o) => !o) || new Set(names).size !== names.length) return { problem: "option_name_required" };
  const seen = new Set<string>();
  for (const v of d.variants) {
    const price = parseMoney(v.price, currency), was = v.compareAt.trim() ? parseMoney(v.compareAt, currency) : undefined;
    if (price === null || was === null) return { problem: "price_invalid", at: v.key };
    if (was !== undefined && was <= price) return { problem: "compare_at_must_exceed_price", at: v.key };
    if (names.length && names.some((_, i) => !v.values[i]?.trim())) return { problem: "option_value_required", at: v.key };
    if (!v.id && !/^\d{1,7}$/.test(v.stock.trim() || "0")) return { problem: "stock_invalid", at: v.key };
    const k = JSON.stringify(names.map((_, i) => v.values[i].trim()));
    if (v.active && seen.has(k)) return { problem: "duplicate_options", at: v.key };
    if (v.active) seen.add(k);
  }
  return { input: build(d, names, currency) };
}
function build(d: Draft, names: string[], currency: string) {
  return {
    title: compact(d.title), description: compact(d.description), categoryId: d.categoryId || null, mediaIds: d.images.map((i) => i.mediaId),
    variants: d.variants.map((v) => ({
      key: v.key, id: v.id, active: v.active, initialStock: Number(v.stock.trim() || 0),
      fields: { sku: v.sku.trim() || null, options: Object.fromEntries(names.map((o, i) => [o, v.values[i].trim()])), price: parseMoney(v.price, currency)!, compareAt: v.compareAt.trim() ? parseMoney(v.compareAt, currency)! : null, trackStock: v.trackStock },
    })),
  };
}
export type ProductInput = ReturnType<typeof build>;
/** الحقول التي تغيّرت فقط، حتى لا يكتب محرر فوق تعديل زميله على حقل آخر */
export function changed<T extends object>(next: T, prev: T): Partial<T> {
  const norm = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
  return Object.fromEntries(Object.entries(next).filter(([k, v]) => norm(v) !== norm(prev[k as keyof T]))) as Partial<T>;
}
