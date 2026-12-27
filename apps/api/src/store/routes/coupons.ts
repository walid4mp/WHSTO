import type { FastifyInstance } from "fastify";
import { and, count, desc, eq } from "drizzle-orm";
import { endpoints as E } from "@whsto/store-api";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { enterStore, log, withPublic, withStore, withUser } from "../context.js";
import { couponTerms, liveCoupon, type CouponRow } from "../coupons.js";
import { pgCode, publicProducts, route } from "../lib.js";
import { requireFeature } from "../plans.js";
import * as T from "../schema.js";
import { storeCols } from "./public.js";
import { customer } from "./shopper.js";

const C = T.coupons, F = T.favorites, P = T.products, S = T.stores;
const MAX_COUPONS = 100, MAX_FAVORITES = 200;

/** القسائم والمفضلة */
export default async function couponRoutes(app: FastifyInstance) {
  const view = (c: CouponRow, currency: string) => ({ ...couponTerms(c, currency), id: c.id, maxUses: c.maxUses, used: c.used, endsAt: c.endsAt?.toISOString() ?? null, active: c.active, createdAt: c.createdAt.toISOString() });

  route(app, E.checkCoupon, async ({ body }) => withPublic(async ({ tx }) => {
    const [s] = await tx.select({ id: S.id, currency: S.currency }).from(S).where(and(eq(S.id, body.storeId), eq(S.status, "active")));
    if (!s) throw notFound("store_not_found");
    await enterStore(tx, s.id);
    return { coupon: couponTerms(await liveCoupon(tx, s.id, body.code), s.currency) };
  }), { perHour: 60 }); // الرموز لا تُخمَّن

  route(app, E.coupons, async ({ userId, params }) => withStore(userId, params.storeId, "orders.read", async ({ tx, store }) => ({
    items: (await tx.select().from(C).where(eq(C.storeId, store.id)).orderBy(desc(C.createdAt), desc(C.id))).map((c) => view(c, store.currency)),
  })));
  route(app, E.createCoupon, async ({ userId, params, body }) => {
    if (body.endsAt && Date.parse(body.endsAt) <= Date.now()) throw badRequest("coupon_past");
    try {
      return await withStore(userId, params.storeId, "store.update", async (s) => {
        await requireFeature(s.tx, s.store.id, "coupons");
        if ((await s.tx.select({ n: count() }).from(C).where(eq(C.storeId, s.store.id)))[0].n >= MAX_COUPONS) throw conflict("coupon_limit");
        const [c] = await s.tx.insert(C).values({ storeId: s.store.id, code: body.code, percent: body.percent, amountMinor: body.amount, minMinor: body.min, maxUses: body.maxUses, endsAt: body.endsAt ? new Date(body.endsAt) : null }).returning();
        await log(s, s.store.id, "coupon.created", c.id, { code: c.code });
        return { coupon: view(c, s.store.currency) };
      });
    } catch (e) { if (pgCode(e) === "23505") throw conflict("coupon_exists"); throw e; }
  });
  route(app, E.setCoupon, async ({ userId, params, body }) => withStore(userId, params.storeId, "store.update", async (s) => {
    if (body.active) await requireFeature(s.tx, s.store.id, "coupons");
    const [c] = await s.tx.update(C).set({ active: body.active }).where(and(eq(C.id, params.couponId), eq(C.storeId, s.store.id))).returning();
    if (!c) throw notFound("coupon_not_found");
    await log(s, s.store.id, body.active ? "coupon.on" : "coupon.off", c.id, { code: c.code });
    return { coupon: view(c, s.store.currency) };
  }));

  route(app, E.favorites, async ({ userId }) => withUser(userId, async ({ tx }) => {
    const rows = await tx.select({ p: P, s: storeCols }).from(F).innerJoin(P, eq(P.id, F.productId)).innerJoin(S, eq(S.id, P.storeId))
      .where(and(eq(F.userId, userId), eq(P.status, "active"), eq(P.moderation, "ok"), eq(S.status, "active"))).orderBy(desc(F.createdAt), desc(F.productId));
    return { items: await publicProducts(tx, rows) };
  }));
  route(app, E.favoriteIds, async ({ userId }) => withUser(userId, async ({ tx }) => ({ ids: (await tx.select({ id: F.productId }).from(F).where(eq(F.userId, userId))).map((x) => x.id) })));
  route(app, E.addFavorite, async ({ userId, params }) => withUser(userId, async (s) => {
    await customer(s, userId); // قفل: لا يتجاوز طلبان متزامنان الحد
    const [p] = await s.tx.select({ id: P.id }).from(P).innerJoin(S, eq(S.id, P.storeId)).where(and(eq(P.id, params.id), eq(P.status, "active"), eq(P.moderation, "ok"), eq(S.status, "active")));
    if (!p) throw notFound("product_not_found");
    if ((await s.tx.select({ n: count() }).from(F).where(eq(F.userId, userId)))[0].n >= MAX_FAVORITES) throw conflict("favorites_full");
    await s.tx.insert(F).values({ userId, productId: p.id }).onConflictDoNothing();
    return { ok: true as const };
  }));
  route(app, E.removeFavorite, async ({ userId, params }) => withUser(userId, async ({ tx }) => {
    await tx.delete(F).where(and(eq(F.userId, userId), eq(F.productId, params.id)));
    return { ok: true as const };
  }));
}
