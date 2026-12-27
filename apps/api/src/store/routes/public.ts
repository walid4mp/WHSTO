import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq, gte, isNotNull, lte, sql, type SQL } from "drizzle-orm";
import { endpoints as E, ROLE_PERMISSIONS, THEMES, type Sort } from "@whsto/store-api";
import { notFound } from "../../lib/errors.js";
import type { Tx } from "../../db/index.js";
import { withPublic } from "../context.js";
import { activeRates, before, beyond, getSettings, imageUrl, matches, meters, paged, pagedByNumber, publicProducts, publicStore, route } from "../lib.js";
import { config } from "../../config.js";
import * as T from "../schema.js";

const P = T.products, S = T.stores;
export const storeCols = { id: S.id, slug: S.slug, name: S.name, currency: S.currency, commune: S.commune, lat: S.lat, lng: S.lng, pinned: S.pinned, placeNote: S.placeNote, ratingSum: S.ratingSum, ratingCount: S.ratingCount, theme: S.theme };
/** سياسات القاعدة تخفي غير المنشور أصلاً؛ الشروط هنا مكررة عمداً كطبقة ثانية */
const live = and(eq(P.status, "active"), eq(P.moderation, "ok"), eq(S.status, "active"));
const listed = and(eq(S.status, "active"), eq(S.moderation, "ok"), eq(S.marketplaceVisible, true), eq(S.marketplaceStatus, "approved"));

/** السعر الذي يراه الزبون على البطاقة: أرخص خيار متوفر، وإلا أرخص خيار */
const price = sql<number>`(SELECT coalesce(min(v.price_minor) FILTER (WHERE NOT v.track_stock OR v.stock > 0), min(v.price_minor)) FROM store.product_variants v WHERE v.store_id = ${P.storeId} AND v.product_id = ${P.id} AND v.active)`.mapWith(Number);
const variant = (cond: SQL) => sql`EXISTS (SELECT 1 FROM store.product_variants v WHERE v.store_id = ${P.storeId} AND v.product_id = ${P.id} AND v.active AND ${cond})`;
/** كل ترتيب رقم صاعد. التقييم موزون: منتج بتقييم واحد من خمس نجوم لا يسبق منتجاً بخمسين تقييماً */
const ORDER: Record<Exclude<Sort, "new">, SQL<number>> = {
  cheap: price, dear: sql<number>`(-${price})`.mapWith(Number), sold: sql<number>`(-${P.sold})`.mapWith(Number),
  rating: sql<number>`(-round(1000 * (${P.ratingSum} + 17.5) / (${P.ratingCount} + 5))::int)`.mapWith(Number),
};
type Filters = { q?: string; cursor?: string; limit: number; categoryId?: string; sort?: Sort; minPrice?: number; maxPrice?: number; sale?: "1"; stock?: "1"; stars?: number; lat?: number; lng?: number };
async function listProducts(tx: Tx, scope: SQL | undefined, q: Filters) {
  const here = !q.sort && q.lat !== undefined && q.lng !== undefined, by = here ? meters({ lat: q.lat!, lng: q.lng! }) : q.sort && q.sort !== "new" ? ORDER[q.sort] : null;
  const where = and(live, scope, here ? isNotNull(S.lat) : undefined, matches(P.searchText, q.q),
    q.categoryId ? sql`${P.categoryId} IN (SELECT c.id FROM store.categories c WHERE ${q.categoryId}::uuid IN (c.id, c.parent_id))` : undefined,
    q.minPrice !== undefined ? gte(price, q.minPrice) : undefined, q.maxPrice !== undefined ? lte(price, q.maxPrice) : undefined,
    q.sale ? variant(sql`v.compare_at_minor > v.price_minor`) : undefined, q.stock ? variant(sql`(NOT v.track_stock OR v.stock > 0)`) : undefined,
    q.stars ? sql`${P.ratingCount} > 0 AND ${P.ratingSum} >= ${q.stars} * ${P.ratingCount}` : undefined);
  if (by) {
    const rows = await tx.select({ p: P, s: storeCols, m: by }).from(P).innerJoin(S, eq(S.id, P.storeId)).where(and(where, beyond(q.cursor, by, P.id))).orderBy(asc(by), asc(P.id)).limit(q.limit + 1);
    return pagedByNumber(rows.map((r) => ({ id: r.p.id, m: r.m })), q.limit, await publicProducts(tx, rows));
  }
  const rows = await tx.select({ p: P, s: storeCols }).from(P).innerJoin(S, eq(S.id, P.storeId)).where(and(where, before(q.cursor, P.createdAt, P.id))).orderBy(desc(P.createdAt), desc(P.id)).limit(q.limit + 1);
  return paged(rows.map((r) => r.p), q.limit, await publicProducts(tx, rows));
}

export default async function publicRoutes(app: FastifyInstance) {
  route(app, E.config, async () => withPublic(async ({ tx }) => ({
    webUrl: config.STORE_WEB_URL.replace(/\/$/, ""), openRegistration: (await getSettings(tx)).openRegistration, themes: [...THEMES], roles: Object.fromEntries(Object.entries(ROLE_PERMISSIONS).map(([k, v]) => [k, [...v]])),
  })));
  route(app, E.categories, async () => withPublic(async ({ tx }) => {
    const items = await tx.select().from(T.categories).where(eq(T.categories.active, true)).orderBy(asc(T.categories.sort), asc(T.categories.slug));
    // عدد المعروض في كل تصنيف وصورة أحدثه، ثم يُجمع الفرع إلى أصله
    const rows = await tx.select({ id: P.categoryId, n: count(), media: sql<string | null>`(array_agg((SELECT m.media_id FROM store.product_media m WHERE m.store_id = ${P.storeId} AND m.product_id = ${P.id} ORDER BY m.position LIMIT 1) ORDER BY ${P.createdAt} DESC))[1]` })
      .from(P).innerJoin(S, eq(S.id, P.storeId)).where(and(live, listed, isNotNull(P.categoryId))).groupBy(P.categoryId);
    return { items: items.map((c) => { const mine = rows.filter((r) => r.id === c.id || items.find((x) => x.id === r.id)?.parentId === c.id); return { ...c, count: mine.reduce((n, r) => n + r.n, 0), image: imageUrl(mine.find((r) => r.media)?.media ?? null) }; }) };
  }));
  route(app, E.storeBySlug, async ({ params }) => withPublic(async ({ tx }) => {
    const [r] = await tx.select({ s: S }).from(T.storeSlugs).innerJoin(S, eq(S.id, T.storeSlugs.storeId)).where(and(eq(T.storeSlugs.slug, params.slug), eq(S.status, "active")));
    if (!r) throw notFound("store_not_found");
    const [{ n }] = await tx.select({ n: count() }).from(P).where(and(eq(P.storeId, r.s.id), eq(P.status, "active"), eq(P.moderation, "ok")));
    return { store: publicStore(r.s), movedTo: r.s.slug === params.slug ? null : r.s.slug, products: n, delivery: await activeRates(tx, r.s) };
  }));
  route(app, E.storeProducts, async ({ params, query: q }) => withPublic(async ({ tx }) => {
    const [s] = await tx.select({ id: S.id }).from(T.storeSlugs).innerJoin(S, eq(S.id, T.storeSlugs.storeId)).where(and(eq(T.storeSlugs.slug, params.slug), eq(S.status, "active")));
    if (!s) throw notFound("store_not_found");
    return listProducts(tx, eq(P.storeId, s.id), q);
  }));
  route(app, E.product, async ({ params }) => withPublic(async ({ tx }) => {
    const rows = await tx.select({ p: P, s: storeCols }).from(P).innerJoin(S, eq(S.id, P.storeId)).where(and(live, eq(P.id, params.id)));
    if (!rows.length) throw notFound("product_not_found");
    return { product: (await publicProducts(tx, rows))[0], delivery: await activeRates(tx, rows[0].s) };
  }));
  route(app, E.marketplaceProducts, async ({ query: q }) => withPublic(({ tx }) => listProducts(tx, and(listed, q.country ? eq(S.country, q.country) : undefined, q.currency ? eq(S.currency, q.currency) : undefined), q)));
  route(app, E.marketplaceStores, async ({ query: q }) => withPublic(async ({ tx }) => {
    if (q.lat !== undefined && q.lng !== undefined) {
      const m = meters({ lat: q.lat, lng: q.lng });
      const rows = await tx.select({ s: S, m }).from(S).where(and(listed, isNotNull(S.lat), matches(S.searchText, q.q), q.country ? eq(S.country, q.country) : undefined, beyond(q.cursor, m, S.id))).orderBy(asc(m), asc(S.id)).limit(q.limit + 1);
      return pagedByNumber(rows.map((r) => ({ id: r.s.id, m: r.m })), q.limit, rows.map((r) => publicStore(r.s)));
    }
    const rows = await tx.select().from(S).where(and(listed, matches(S.searchText, q.q), q.country ? eq(S.country, q.country) : undefined, before(q.cursor, S.createdAt, S.id)))
      .orderBy(desc(S.createdAt), desc(S.id)).limit(q.limit + 1);
    return paged(rows, q.limit, rows.map(publicStore));
  }));
}
