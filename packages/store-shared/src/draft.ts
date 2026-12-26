import { currencyExponent, endpoints as E, parseMoney, type MerchantProduct, type StoreClient } from "@whsto/store-api";
import { compact, type Text } from "./text";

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

/**
 * يحفظ المسودة: ينشئ المنتج أو يرسل ما تغيّر فقط. يرمي رمز مشكلة أو خطأ الخادم.
 * on.server: آخر حالة وصلت من الخادم، حتى لو فشلت خطوة لاحقة. on.made: نوع جديد أُنشئ. on.at: النوع الذي فيه المشكلة.
 */
export async function saveProduct(client: StoreClient, o: { storeId: string; currency: string; draft: Draft; server: MerchantProduct | null; status?: "draft" | "active" | "archived" },
  on: { server(p: MerchantProduct): void; made(key: string, x: Partial<DraftVariant>): void; at(key?: string): void }) {
  const params = { storeId: o.storeId }, r = toInput(o.draft, o.currency);
  on.at("problem" in r ? r.at : undefined);
  if ("problem" in r) throw r.problem;
  const { variants, ...top } = r.input;
  let cur = o.server;
  if (!cur) {
    cur = (await client.call(E.createProduct, { params, body: { ...top, variants: variants.map((v) => ({ ...v.fields, initialStock: v.initialStock })) } })).product;
    on.server(cur);
    if (o.status === "active") { cur = (await client.call(E.updateProduct, { params: { ...params, productId: cur.id }, body: { status: "active" } })).product; on.server(cur); }
    return cur;
  }
  const productId = cur.id, before = toInput(fromProduct(cur), o.currency), old = "input" in before ? before.input : null;
  try {
    // إيقاف نوع قبل إضافة بديل له الخيارات نفسها، ثم البقية
    for (const v of [...variants].sort((a, b) => Number(a.active) - Number(b.active))) {
      const was = old?.variants.find((x) => x.id === v.id);
      if (v.id) { const body = { ...(was ? changed(v.fields, was.fields) : v.fields), ...(was?.active === v.active ? {} : { active: v.active }) }; if (Object.keys(body).length) cur = (await client.call(E.updateVariant, { params: { ...params, variantId: v.id }, body })).product; }
    }
    for (const v of variants.filter((x) => !x.id)) {
      const known = new Set(cur.variants.map((x) => x.id));
      cur = (await client.call(E.createVariant, { params: { ...params, productId }, body: { ...v.fields, initialStock: v.initialStock } })).product;
      const made = cur.variants.find((x) => !known.has(x.id));
      if (made) on.made(v.key, { id: made.id, onHand: made.stock, stock: "0" }); // إن فشلت خطوة لاحقة لا يُنشأ مرتين
    }
    const body = { ...(old ? changed(top, { title: old.title, description: old.description, categoryId: old.categoryId, mediaIds: old.mediaIds }) : top), ...(o.status && o.status !== cur.status ? { status: o.status } : {}) };
    if (Object.keys(body).length) cur = (await client.call(E.updateProduct, { params: { ...params, productId }, body })).product;
  } finally { on.server(cur); }
  return cur;
}
