import type { FastifyInstance } from "fastify";
import { and, count, desc, eq } from "drizzle-orm";
import type { z } from "zod";
import { endpoints as E, type zCreateVariant } from "@whsto/store-api";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { log, withStore, type StoreScope } from "../context.js";
import { assertClean, assertImages, before, getSettings, matches, merchantProducts, normalize, paged, pgCode, route } from "../lib.js";
import { tellFans } from "../notify.js";
import { assertProductRoom } from "../plans.js";
import * as T from "../schema.js";

const P = T.products, V = T.variants, I = T.movements;
const search = (title: object, description: object) => normalize([...Object.values(title), ...Object.values(description)].join(" "));

async function find(s: StoreScope, id: string) {
  // «for update» يسلسل التعديلات على المنتج نفسه (عدد المتغيرات، ترتيب الصور)
  const [p] = await s.tx.select().from(P).where(and(eq(P.id, id), eq(P.storeId, s.store.id))).for("update");
  if (!p) throw notFound("product_not_found");
  return p;
}
const view = async (s: StoreScope, id: string) => ({ product: (await merchantProducts(s.tx, await s.tx.select().from(P).where(eq(P.id, id)), s.store.currency))[0] });
async function assertCategory(s: StoreScope, id: string | null | undefined) {
  if (id && !(await s.tx.select({ id: T.categories.id }).from(T.categories).where(and(eq(T.categories.id, id), eq(T.categories.active, true)))).length) throw badRequest("invalid_category");
}
async function setImages(s: StoreScope, productId: string, ids: string[]) {
  if (ids.length > (await getSettings(s.tx)).maxImagesPerProduct) throw badRequest("too_many_images");
  const old = await s.tx.select({ id: T.productMedia.mediaId }).from(T.productMedia).where(eq(T.productMedia.productId, productId));
  await assertImages(s.tx, s.userId, ids, old.map((o) => o.id));
  await s.tx.delete(T.productMedia).where(eq(T.productMedia.productId, productId));
  if (ids.length) await s.tx.insert(T.productMedia).values(ids.map((mediaId, position) => ({ storeId: s.store.id, productId, mediaId, position })));
}
async function addVariants(s: StoreScope, productId: string, list: Array<z.output<typeof zCreateVariant>>, from: number) {
  if (from + list.length > (await getSettings(s.tx)).maxVariantsPerProduct) throw conflict("variant_limit_reached");
  for (const v of list) if (v.compareAt !== null && v.compareAt <= v.price) throw badRequest("compare_at_must_exceed_price");
  try {
    const rows = await s.tx.insert(V).values(list.map((v, i) => ({
      storeId: s.store.id, productId, sku: v.sku, options: v.options, priceMinor: v.price, compareAtMinor: v.compareAt, trackStock: v.trackStock, weightG: v.weightG, position: from + i,
    }))).returning({ id: V.id, position: V.position });
    const stock = rows.map((r) => ({ storeId: s.store.id, variantId: r.id, delta: list[r.position - from].initialStock, reason: "initial" as const, actorId: s.userId })).filter((m) => m.delta > 0);
    if (stock.length) await s.tx.insert(I).values(stock);
  } catch (e) { throw duplicate(e); }
}
const duplicate = (e: unknown) => {
  const c = (e as { cause?: { constraint?: string } }).cause?.constraint;
  return pgCode(e) !== "23505" ? e : conflict(c === "variants_sku_uq" ? "sku_taken" : "duplicate_options");
};
async function assertSellable(s: StoreScope, productId: string) {
  if (!(await s.tx.select({ id: V.id }).from(V).where(and(eq(V.productId, productId), eq(V.active, true))).limit(1)).length) throw conflict("product_needs_active_variant");
}

export default async function catalogRoutes(app: FastifyInstance) {
  route(app, E.merchantProducts, async ({ userId, params, query: q }) => withStore(userId, params.storeId, "products.read", async (s) => {
    const rows = await s.tx.select().from(P).where(and(eq(P.storeId, s.store.id), q.status ? eq(P.status, q.status) : undefined, matches(P.searchText, q.q), before(q.cursor, P.createdAt, P.id)))
      .orderBy(desc(P.createdAt), desc(P.id)).limit(q.limit + 1);
    return paged(rows, q.limit, await merchantProducts(s.tx, rows, s.store.currency));
  }));
  route(app, E.merchantProduct, async ({ userId, params }) => withStore(userId, params.storeId, "products.read", async (s) => {
    const r = await view(s, params.productId);
    if (!r.product) throw notFound("product_not_found");
    return r;
  }));

  route(app, E.createProduct, async ({ userId, params, body }) => {
    await assertClean(body.title, body.description);
    // صف المتجر مقفل داخل withStore، فالحد لا يتجاوزه طلبان متزامنان
    return withStore(userId, params.storeId, "products.write", async (s) => {
      const [{ n }] = await s.tx.select({ n: count() }).from(P).where(eq(P.storeId, s.store.id)), max = (await getSettings(s.tx)).maxProductsPerStore;
      if (n >= max) throw conflict("product_limit_reached", undefined, { max });
      await assertProductRoom(s.tx, s.store.id);
      await assertCategory(s, body.categoryId);
      const [p] = await s.tx.insert(P).values({ storeId: s.store.id, productType: body.type, title: body.title, description: body.description, categoryId: body.categoryId, searchText: search(body.title, body.description) }).returning({ id: P.id });
      await addVariants(s, p.id, body.variants, 0);
      await setImages(s, p.id, body.mediaIds);
      await log(s, s.store.id, "product.created", p.id);
      return view(s, p.id);
    });
  }, { perHour: 600 });

  route(app, E.updateProduct, async ({ userId, params, body }) => {
    await assertClean(body.title, body.description);
    return withStore(userId, params.storeId, "products.write", async (s) => {
      const p = await find(s, params.productId), { mediaIds, ...rest } = body;
      await assertCategory(s, body.categoryId);
      if (body.status && body.status !== "archived" && p.status === "archived") await assertProductRoom(s.tx, s.store.id);
      if (body.status === "active") await assertSellable(s, p.id);
      if (mediaIds) await setImages(s, p.id, mediaIds);
      await s.tx.update(P).set({ ...rest, searchText: search(body.title ?? p.title, body.description ?? p.description), updatedAt: new Date() }).where(eq(P.id, p.id));
      await log(s, s.store.id, "product.updated", p.id, { fields: Object.keys(body), ...(body.status ? { status: body.status } : {}) });
      return view(s, p.id);
    });
  });

  route(app, E.createVariant, async ({ userId, params, body }) => withStore(userId, params.storeId, "products.write", async (s) => {
    const p = await find(s, params.productId);
    const [{ n }] = await s.tx.select({ n: count() }).from(V).where(eq(V.productId, p.id));
    await addVariants(s, p.id, [body], n);
    await log(s, s.store.id, "variant.created", p.id);
    return view(s, p.id);
  }));
  const fans = (id: string, type: "fav_price" | "fav_stock") => void tellFans(id, type).catch((err) => app.log.error({ err }, "store: favourite alert failed"));
  const variant = async (s: StoreScope, id: string) => {
    const [v] = await s.tx.select().from(V).where(and(eq(V.id, id), eq(V.storeId, s.store.id)));
    if (!v) throw notFound("variant_not_found");
    return v;
  };
  route(app, E.updateVariant, async ({ userId, params, body }) => withStore(userId, params.storeId, "products.write", async (s) => {
    const v = await variant(s, params.variantId), { price, compareAt, ...rest } = body;
    const p = await find(s, v.productId);
    const priceMinor = price ?? v.priceMinor, compareAtMinor = compareAt === undefined ? v.compareAtMinor : compareAt;
    if (compareAtMinor !== null && compareAtMinor <= priceMinor) throw badRequest("compare_at_must_exceed_price");
    try { await s.tx.update(V).set({ ...rest, priceMinor, compareAtMinor }).where(eq(V.id, v.id)); } catch (e) { throw duplicate(e); }
    if (body.active === false && p.status === "active") await assertSellable(s, p.id);
    await log(s, s.store.id, "variant.updated", v.id, { fields: Object.keys(body), ...(price !== undefined && price !== v.priceMinor ? { priceFrom: v.priceMinor, priceTo: price } : {}) });
    if (priceMinor < v.priceMinor && v.active) s.after.push(() => fans(p.id, "fav_price"));
    return view(s, p.id);
  }));
  route(app, E.adjustStock, async ({ userId, params, body }) => withStore(userId, params.storeId, "inventory.write", async (s) => {
    const v = await variant(s, params.variantId);
    try { await s.tx.insert(I).values({ storeId: s.store.id, variantId: v.id, delta: body.delta, reason: body.reason, note: body.note, actorId: userId }); }
    catch (e) { if (pgCode(e) === "22003") throw badRequest("stock_too_large"); if (pgCode(e) === "23514") throw conflict("insufficient_stock", undefined, { stock: v.stock }); throw e; }
    const { stock } = await variant(s, v.id);
    if (!v.stock && stock && v.trackStock && v.active) s.after.push(() => fans(v.productId, "fav_stock"));
    return { stock };
  }));
  route(app, E.stockMovements, async ({ userId, params, query: q }) => withStore(userId, params.storeId, "products.read", async (s) => {
    const v = await variant(s, params.variantId);
    const rows = await s.tx.select().from(I).where(and(eq(I.variantId, v.id), before(q.cursor, I.createdAt, I.id))).orderBy(desc(I.createdAt), desc(I.id)).limit(q.limit + 1);
    return paged(rows, q.limit, rows.map((m) => ({ id: m.id, variantId: m.variantId, delta: m.delta, reason: m.reason, note: m.note, actorId: m.actorId, createdAt: m.createdAt.toISOString() })));
  }));
}
