import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq, isNotNull } from "drizzle-orm";
import { endpoints as E, ROLE_PERMISSIONS, THEMES } from "@whsto/store-api";
import { notFound } from "../../lib/errors.js";
import { withPublic } from "../context.js";
import { activeRates, before, beyond, getSettings, matches, meters, paged, pagedByDistance, publicProducts, publicStore, route } from "../lib.js";
import * as T from "../schema.js";

const P = T.products, S = T.stores;
const storeCols = { id: S.id, slug: S.slug, name: S.name, currency: S.currency, commune: S.commune, lat: S.lat, lng: S.lng, pinned: S.pinned, placeNote: S.placeNote };
/** سياسات القاعدة تخفي غير المنشور أصلاً؛ الشروط هنا مكررة عمداً كطبقة ثانية */
const live = and(eq(P.status, "active"), eq(P.moderation, "ok"), eq(S.status, "active"));
const listed = and(eq(S.status, "active"), eq(S.moderation, "ok"), eq(S.marketplaceVisible, true), eq(S.marketplaceStatus, "approved"));

export default async function publicRoutes(app: FastifyInstance) {
  route(app, E.config, async () => withPublic(async ({ tx }) => ({
    openRegistration: (await getSettings(tx)).openRegistration, themes: [...THEMES], roles: Object.fromEntries(Object.entries(ROLE_PERMISSIONS).map(([k, v]) => [k, [...v]])),
  })));
  route(app, E.categories, async () => withPublic(async ({ tx }) => ({
    items: await tx.select().from(T.categories).where(eq(T.categories.active, true)).orderBy(asc(T.categories.sort), asc(T.categories.slug)),
  })));
  route(app, E.storeBySlug, async ({ params }) => withPublic(async ({ tx }) => {
    const [r] = await tx.select({ s: S }).from(T.storeSlugs).innerJoin(S, eq(S.id, T.storeSlugs.storeId)).where(and(eq(T.storeSlugs.slug, params.slug), eq(S.status, "active")));
    if (!r) throw notFound("store_not_found");
    const [{ n }] = await tx.select({ n: count() }).from(P).where(and(eq(P.storeId, r.s.id), eq(P.status, "active"), eq(P.moderation, "ok")));
    return { store: publicStore(r.s), movedTo: r.s.slug === params.slug ? null : r.s.slug, products: n, delivery: await activeRates(tx, r.s) };
  }));
  route(app, E.storeProducts, async ({ params, query: q }) => withPublic(async ({ tx }) => {
    const [s] = await tx.select({ id: S.id }).from(T.storeSlugs).innerJoin(S, eq(S.id, T.storeSlugs.storeId)).where(and(eq(T.storeSlugs.slug, params.slug), eq(S.status, "active")));
    if (!s) throw notFound("store_not_found");
    const rows = await tx.select({ p: P, s: storeCols }).from(P).innerJoin(S, eq(S.id, P.storeId))
      .where(and(live, eq(P.storeId, s.id), matches(P.searchText, q.q), q.categoryId ? eq(P.categoryId, q.categoryId) : undefined, before(q.cursor, P.createdAt, P.id)))
      .orderBy(desc(P.createdAt), desc(P.id)).limit(q.limit + 1);
    return paged(rows.map((r) => r.p), q.limit, await publicProducts(tx, rows));
  }));
  route(app, E.product, async ({ params }) => withPublic(async ({ tx }) => {
    const rows = await tx.select({ p: P, s: storeCols }).from(P).innerJoin(S, eq(S.id, P.storeId)).where(and(live, eq(P.id, params.id)));
    if (!rows.length) throw notFound("product_not_found");
    return { product: (await publicProducts(tx, rows))[0], delivery: await activeRates(tx, rows[0].s) };
  }));
  route(app, E.marketplaceProducts, async ({ query: q }) => withPublic(async ({ tx }) => {
    if (q.lat !== undefined && q.lng !== undefined) {
      const m = meters({ lat: q.lat, lng: q.lng });
      const rows = await tx.select({ p: P, s: storeCols, m }).from(P).innerJoin(S, eq(S.id, P.storeId))
        .where(and(live, listed, isNotNull(S.lat), matches(P.searchText, q.q), q.categoryId ? eq(P.categoryId, q.categoryId) : undefined, q.country ? eq(S.country, q.country) : undefined, beyond(q.cursor, m, P.id)))
        .orderBy(asc(m), asc(P.id)).limit(q.limit + 1);
      return pagedByDistance(rows.map((r) => ({ id: r.p.id, m: r.m })), q.limit, await publicProducts(tx, rows));
    }
    const rows = await tx.select({ p: P, s: storeCols }).from(P).innerJoin(S, eq(S.id, P.storeId))
      .where(and(live, listed, matches(P.searchText, q.q), q.categoryId ? eq(P.categoryId, q.categoryId) : undefined, q.country ? eq(S.country, q.country) : undefined, before(q.cursor, P.createdAt, P.id)))
      .orderBy(desc(P.createdAt), desc(P.id)).limit(q.limit + 1);
    return paged(rows.map((r) => r.p), q.limit, await publicProducts(tx, rows));
  }));
  route(app, E.marketplaceStores, async ({ query: q }) => withPublic(async ({ tx }) => {
    if (q.lat !== undefined && q.lng !== undefined) {
      const m = meters({ lat: q.lat, lng: q.lng });
      const rows = await tx.select({ s: S, m }).from(S).where(and(listed, isNotNull(S.lat), matches(S.searchText, q.q), q.country ? eq(S.country, q.country) : undefined, beyond(q.cursor, m, S.id))).orderBy(asc(m), asc(S.id)).limit(q.limit + 1);
      return pagedByDistance(rows.map((r) => ({ id: r.s.id, m: r.m })), q.limit, rows.map((r) => publicStore(r.s)));
    }
    const rows = await tx.select().from(S).where(and(listed, matches(S.searchText, q.q), q.country ? eq(S.country, q.country) : undefined, before(q.cursor, S.createdAt, S.id)))
      .orderBy(desc(S.createdAt), desc(S.id)).limit(q.limit + 1);
    return paged(rows, q.limit, rows.map(publicStore));
  }));
}
