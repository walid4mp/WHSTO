import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { z } from "zod";
import { communeOf, isZone, wilayaOf } from "@whsto/store-api/dz";
import { ROLE_PERMISSIONS, type Destination, type Endpoint, type MerchantProduct, type PublicProduct, type StoreRole, type StoreSettings } from "@whsto/store-api";
import { schema, type Tx } from "../db/index.js";
import { me, optionalAuth, requireAuth, requireVerified } from "../lib/auth.js";
import { badRequest } from "../lib/errors.js";
import { COUNTRY_CODES } from "../lib/identity.js";
import { moderateText } from "../lib/moderation.js";
import { requirePermission, type Permission } from "../lib/rbac.js";
import { publicMediaUrl } from "../lib/storage.js";
import { parse } from "../lib/validate.js";
import * as T from "./schema.js";

// ── تسجيل مسار من عقده: يتحقق من المدخلات، ويمرر الرد عبر العقد فلا يخرج حقل غير معلن ──
type Out<S> = S extends z.ZodType ? z.output<S> : undefined;
type Handler<E> = E extends Endpoint<infer P, infer Q, infer B, infer R> ? (c: { req: FastifyRequest; userId: string; params: Out<P>; query: Out<Q>; body: Out<B> }) => Promise<z.input<R>> : never;
export function route<E extends Endpoint>(app: FastifyInstance, e: E, handler: Handler<E>, o: { permission?: Permission; perHour?: number } = {}) {
  if ((e.access === "admin") !== !!o.permission) throw new Error(`store: ${e.method} ${e.path} needs an admin permission`);
  const guard = e.access === "public" ? optionalAuth : e.access === "user" ? requireAuth : e.access === "verified" ? requireVerified : requirePermission(o.permission!);
  app.route({
    method: e.method, url: e.path, preHandler: guard, ...(o.perHour ? { config: { rateLimit: { max: o.perHour, timeWindow: "1 hour" } } } : {}),
    handler: async (req) => {
      const c = {
        req, userId: e.access === "public" ? "" : me(req).id,
        params: e.params && parse(e.params, req.params), query: e.query && parse(e.query, req.query), body: e.body && parse(e.body, req.body ?? {}),
      };
      return e.response.parse(await (handler as unknown as (x: typeof c) => Promise<unknown>)(c));
    },
  });
}

// ── ترقيم بالمؤشر (الأحدث أولاً) ──
export function before(cursor: string | undefined, at: AnyPgColumn, id: AnyPgColumn): SQL | undefined {
  if (!cursor) return undefined;
  const [t, i] = Buffer.from(cursor, "base64url").toString().split("|");
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(t) || Number.isNaN(Date.parse(t)) || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(i ?? "")) throw badRequest("invalid_cursor");
  return sql`(${at}, ${id}) < (${t}::timestamptz, ${i}::uuid)`;
}
export function paged<T extends { id: string; createdAt: Date }, R>(rows: T[], limit: number, items: R[]) {
  const last = rows[limit - 1];
  return { items: items.slice(0, limit), nextCursor: rows.length > limit && last ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`).toString("base64url") : null };
}

// ── النصوص ──
/** توحيد للبحث: بلا تشكيل، وألف وياء وتاء مربوطة موحدة، وأرقام لاتينية */
export const normalize = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, "").toLowerCase()
  .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/\s+/g, " ").trim();
export const matches = (col: AnyPgColumn, q: string | undefined) => q ? and(...normalize(q).split(" ").filter(Boolean).slice(0, 8).map((w) => sql`strpos(${col}, ${w}) > 0`)) : undefined;
export async function assertClean(...texts: Array<string | null | undefined | Record<string, string | undefined>>) {
  const all = texts.flatMap((t) => (t && typeof t === "object" ? Object.values(t) : [t])).filter((t): t is string => !!t);
  if (all.length && (await moderateText(all.join("\n"))).blocked) throw badRequest("content_policy_violation");
}
const CURRENCIES = new Set(Intl.supportedValuesOf("currency"));
export const assertCurrency = (c: string | null | undefined) => { if (c && !CURRENCIES.has(c)) throw badRequest("unknown_currency"); };
export const assertCountry = (c: string | null | undefined) => { if (c && !COUNTRY_CODES.has(c)) throw badRequest("unknown_country"); };

/** رمز خطأ Postgres الأصلي داخل خطأ Drizzle */
export const pgCode = (e: unknown) => ((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code);

// ── الأماكن ──
/** البلدية تحدد ولايتها، فلا يُصدَّق ما يرسله العميل عنها */
export const destination = (country: string, commune?: number | null): Destination => {
  if (!commune) return { country };
  const c = communeOf(commune);
  if (country !== "DZ" || !c) throw badRequest("unknown_commune");
  return { country, commune, wilaya: c.wilaya };
};
/** ولايات وبلديات بلا تكرار: بلدية داخل ولاية مختارة كاملة لا تُحفظ معها */
export function cleanZones(zones: number[]) {
  if (!zones.every(isZone)) throw badRequest("unknown_commune");
  const set = new Set(zones);
  return [...set].filter((z) => z < 100 || !set.has(communeOf(z)!.wilaya)).sort((a, b) => a - b);
}
export const placeNames = (commune: number) => { const c = communeOf(commune); if (!c) throw badRequest("unknown_commune"); return { city: c.ar, region: wilayaOf(c.wilaya)!.ar }; };
type Point = { lat: number; lng: number };
export const meters = (at: Point) => sql<number>`round(12742000 * asin(sqrt(least(1, power(sin(radians(${T.stores.lat} - ${at.lat}) / 2), 2) + cos(radians(${at.lat})) * cos(radians(${T.stores.lat})) * power(sin(radians(${T.stores.lng} - ${at.lng}) / 2), 2)))))::int`;
/** ترقيم برقم صاعد (مسافة، أو سعر، أو سالب التقييم) ثم المعرّف */
export function beyond(cursor: string | undefined, dist: SQL, id: AnyPgColumn): SQL | undefined {
  if (!cursor) return undefined;
  const [m, i] = Buffer.from(cursor, "base64url").toString().split("|");
  if (!/^-?\d{1,13}$/.test(m) || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(i ?? "")) throw badRequest("invalid_cursor");
  return sql`(${dist}, ${id}) > (${Number(m)}::bigint, ${i}::uuid)`;
}
export function pagedByNumber<R>(rows: Array<{ id: string; m: number }>, limit: number, items: R[]) {
  const last = rows[limit - 1];
  return { items: items.slice(0, limit), nextCursor: rows.length > limit && last ? Buffer.from(`${last.m}|${last.id}`).toString("base64url") : null };
}

// ── الإعدادات التي تتحكم بها الإدارة ──
export const SETTINGS_DEFAULTS: StoreSettings = { openRegistration: true, maxStoresPerOwner: 3, maxProductsPerStore: 1000, maxVariantsPerProduct: 100, maxImagesPerProduct: 10, marketplaceRequiresReview: true, subscriptions: false, payInfo: "" };
export async function getSettings(tx: Tx): Promise<StoreSettings> {
  const [r] = await tx.select().from(T.settings).where(eq(T.settings.key, "platform"));
  return { ...SETTINGS_DEFAULTS, ...(r?.value ?? {}) };
}

// ── الصور ──
export const imageUrl = (mediaId: string | null) => (mediaId ? publicMediaUrl(mediaId, "lg") : null);
/** صور يرفعها المستخدم نفسه: جاهزة وعامة. الموجود مسبقاً (existing) يبقى مقبولاً ولو رفعه موظف آخر */
export async function assertImages(tx: Tx, userId: string, ids: string[], existing: string[] = []) {
  if (new Set(ids).size !== ids.length) throw badRequest("duplicate_media");
  const fresh = ids.filter((i) => !existing.includes(i));
  if (!fresh.length) return;
  const M = schema.media;
  const ok = await tx.select({ id: M.id }).from(M).where(and(inArray(M.id, fresh), eq(M.ownerId, userId), eq(M.kind, "image"), eq(M.status, "ready"), eq(M.isPrivate, false), eq(M.purpose, "product")));
  if (ok.length !== fresh.length) throw badRequest("invalid_media");
}

// ── تحويل الصفوف إلى العقد ──
type StoreRow = typeof T.stores.$inferSelect;
type PlaceCols = Pick<StoreRow, "commune" | "lat" | "lng" | "pinned" | "placeNote">;
export const locationOf = (s: PlaceCols) => (s.lat === null || s.lng === null ? null : { commune: s.commune, lat: s.lat, lng: s.lng, exact: s.pinned, note: s.placeNote });
export const ratingOf = (r: { ratingSum: number; ratingCount: number }) => ({ average: r.ratingCount ? Math.round((r.ratingSum / r.ratingCount) * 10) / 10 : null, count: r.ratingCount });
type RateRow = typeof T.rates.$inferSelect;
export const publicRate = (r: RateRow, c: string) => ({ id: r.id, name: r.name, kind: r.kind, countries: r.countries, zones: r.zones, price: money(r.priceMinor, c), freeOver: r.freeOverMinor === null ? null : money(r.freeOverMinor, c), minDays: r.minDays, maxDays: r.maxDays });
export const activeRates = async (tx: Tx, s: { id: string; currency: string }) => (await tx.select().from(T.rates).where(and(eq(T.rates.storeId, s.id), eq(T.rates.active, true))).orderBy(asc(T.rates.priceMinor), asc(T.rates.createdAt))).map((r) => publicRate(r, s.currency));
export const publicStore = (s: StoreRow) => ({
  id: s.id, slug: s.slug, name: s.name, description: s.description, country: s.country, currency: s.currency, defaultLocale: s.defaultLocale,
  logoUrl: imageUrl(s.logoMediaId), coverUrl: imageUrl(s.coverMediaId), theme: s.theme, location: locationOf(s), createdAt: s.createdAt.toISOString(), rating: ratingOf(s),
});
export const adminStore = (s: StoreRow) => ({
  ...publicStore(s), ownerId: s.ownerId, status: s.status, moderation: s.moderation, moderationReason: s.moderationReason, marketplaceVisible: s.marketplaceVisible,
  marketplaceStatus: s.marketplaceStatus, showOnProfile: s.showOnProfile, contactEmail: s.contactEmail, contactPhone: s.contactPhone, updatedAt: s.updatedAt.toISOString(), planLocked: s.planLocked, planUntil: s.planUntil?.toISOString() ?? null,
});
export const merchantStore = (s: StoreRow, role: StoreRole) => ({ ...adminStore(s), role, permissions: [...ROLE_PERMISSIONS[role]] });

type ProductRow = typeof T.products.$inferSelect;
async function related(tx: Tx, rows: ProductRow[]) {
  const ids = rows.map((r) => r.id);
  if (!ids.length) return { variants: [], media: [] };
  return {
    variants: await tx.select().from(T.variants).where(inArray(T.variants.productId, ids)).orderBy(asc(T.variants.position), asc(T.variants.createdAt), asc(T.variants.id)),
    media: await tx.select().from(T.productMedia).where(inArray(T.productMedia.productId, ids)).orderBy(asc(T.productMedia.position)),
  };
}
const money = (amount: number, currency: string) => ({ amount, currency });
const images = (m: Array<typeof T.productMedia.$inferSelect>, id: string) => m.filter((x) => x.productId === id).map((x) => ({ mediaId: x.mediaId, url: imageUrl(x.mediaId)! }));

export async function merchantProducts(tx: Tx, rows: ProductRow[], currencyOf: string | ((p: ProductRow) => string)): Promise<MerchantProduct[]> {
  const r = await related(tx, rows);
  return rows.map((p) => { const currency = typeof currencyOf === "string" ? currencyOf : currencyOf(p); return {
    id: p.id, status: p.status, moderation: p.moderation, moderationReason: p.moderationReason, type: p.productType, title: p.title, description: p.description,
    categoryId: p.categoryId, images: images(r.media, p.id), createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(),
    variants: r.variants.filter((v) => v.productId === p.id).map((v) => ({
      id: v.id, sku: v.sku, options: v.options, price: money(v.priceMinor, currency), compareAt: v.compareAtMinor === null ? null : money(v.compareAtMinor, currency),
      stock: v.stock, trackStock: v.trackStock, weightG: v.weightG, active: v.active,
    })),
  }; });
}
/** للعموم: لا كمية ولا SKU، بل «متوفر» فقط */
export async function publicProducts(tx: Tx, rows: Array<{ p: ProductRow; s: { id: string; slug: string; name: string; currency: string; ratingSum: number; ratingCount: number; theme: typeof T.stores.$inferSelect["theme"] } & PlaceCols }>): Promise<PublicProduct[]> {
  const r = await related(tx, rows.map((x) => x.p));
  const ship = new Set(rows.length ? (await tx.selectDistinct({ id: T.rates.storeId }).from(T.rates).where(and(inArray(T.rates.storeId, [...new Set(rows.map((x) => x.s.id))]), eq(T.rates.active, true)))).map((x) => x.id) : []);
  return rows.map(({ p, s }) => ({
    id: p.id, title: p.title, description: p.description, categoryId: p.categoryId, type: p.productType, images: images(r.media, p.id), createdAt: p.createdAt.toISOString(), rating: ratingOf(p), sold: p.sold,
    store: { id: s.id, slug: s.slug, name: s.name, accent: s.theme.accent ?? null, acceptsOrders: ship.has(s.id), location: locationOf(s), rating: ratingOf(s) },
    variants: r.variants.filter((v) => v.productId === p.id && v.active).map((v) => ({
      id: v.id, options: v.options, price: money(v.priceMinor, s.currency), compareAt: v.compareAtMinor === null ? null : money(v.compareAtMinor, s.currency), inStock: !v.trackStock || v.stock > 0,
    })),
  }));
}
