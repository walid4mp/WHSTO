import type { FastifyInstance } from "fastify";
import { and, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { endpoints as E, MAX_STARS } from "@whsto/store-api";
import { schema, type Tx } from "../../db/index.js";
import { adminAudit } from "../../lib/audit.js";
import { conflict, forbidden, notFound } from "../../lib/errors.js";
import { enterStore, leaveStore, log, notifyStoreUser, withPlatform, withPublic, withStore, withUser } from "../context.js";
import { assertClean, before, paged, route } from "../lib.js";
import { notifyTeam } from "../orders.js";
import { refreshRating } from "../reviews.js";
import * as T from "../schema.js";
import { customer } from "./shopper.js";

/** تقييم المنتج والمتجر. لا يكتبه إلا من وصله الطلب: يفحصه الخادم هنا، وتفرضه سياسة القاعدة */
const R = T.reviews, O = T.orders, P = T.products, S = T.stores, U = schema.users;
type Row = typeof R.$inferSelect;
/** «سارة بن علي» ← «سارة ب.»: يكفي ليبدو الرأي حقيقياً دون كشف صاحبه */
const author = (name: string) => { const [first, second] = name.trim().split(/\s+/); return second ? `${[...first].slice(0, 20).join("")} ${[...second][0]}.` : [...(first ?? "")].slice(0, 20).join(""); };
const view = (r: Row, name: string) => ({ id: r.id, rating: r.rating, body: r.body, author: author(name), reply: r.reply, repliedAt: r.repliedAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString() });
const join = (tx: Tx) => tx.select({ r: R, name: U.displayName, title: P.title }).from(R).innerJoin(U, eq(U.id, R.userId)).leftJoin(P, eq(P.id, R.productId));
async function summary(tx: Tx, where: SQL | undefined) {
  const rows = await tx.select({ rating: R.rating, n: sql<number>`count(*)::int` }).from(R).where(where).groupBy(R.rating), stars = Array.from({ length: MAX_STARS }, (_, i) => rows.find((x) => x.rating === i + 1)?.n ?? 0);
  const count = stars.reduce((a, b) => a + b, 0);
  return { stars, count, average: count ? Math.round((stars.reduce((a, n, i) => a + n * (i + 1), 0) / count) * 10) / 10 : null };
}

export default async function reviewRoutes(app: FastifyInstance) {
  const publicList = async (tx: Tx, where: SQL | undefined, q: { cursor?: string; limit: number }) => {
    const rows = await join(tx).where(and(where, before(q.cursor, R.createdAt, R.id))).orderBy(desc(R.createdAt), desc(R.id)).limit(q.limit + 1);
    return { ...paged(rows.map((x) => x.r), q.limit, rows.map((x) => view(x.r, x.name))), summary: await summary(tx, where) };
  };
  route(app, E.productReviews, async ({ params, query }) => withPublic(async ({ tx }) => {
    if (!(await tx.select({ id: P.id }).from(P).where(and(eq(P.id, params.id), eq(P.status, "active"), eq(P.moderation, "ok")))).length) throw notFound("product_not_found");
    return publicList(tx, and(eq(R.productId, params.id), eq(R.hidden, false)), query);
  }));
  route(app, E.storeReviews, async ({ params, query }) => withPublic(async ({ tx }) => {
    const [s] = await tx.select({ id: S.id }).from(T.storeSlugs).innerJoin(S, eq(S.id, T.storeSlugs.storeId)).where(and(eq(T.storeSlugs.slug, params.slug), eq(S.status, "active")));
    if (!s) throw notFound("store_not_found");
    return publicList(tx, and(eq(R.storeId, s.id), isNull(R.productId), eq(R.hidden, false)), query);
  }));

  route(app, E.saveReview, async ({ userId, body }) => {
    await assertClean(body.body);
    return withUser(userId, async (s) => {
      const { tx } = s, text = body.body || null;
      await customer(s, userId); // نقرتان متزامنتان: الثانية تجد رأي الأولى فتعدّله
      const [o] = await tx.select({ id: O.id, number: O.number, storeId: O.storeId, status: O.status }).from(O).where(and(eq(O.id, body.orderId), eq(O.userId, userId)));
      if (!o || (body.productId && !(await tx.select({ id: T.orderItems.id }).from(T.orderItems).where(and(eq(T.orderItems.orderId, o.id), eq(T.orderItems.productId, body.productId)))).length)) throw notFound("order_not_found");
      if (o.status !== "delivered") throw conflict("review_after_delivery");
      if ((await tx.select({ id: T.members.userId }).from(T.members).where(and(eq(T.members.storeId, o.storeId), eq(T.members.userId, userId)))).length) throw forbidden("own_store");
      const [old] = await tx.select({ id: R.id }).from(R).where(and(eq(R.userId, userId), eq(R.storeId, o.storeId), body.productId ? eq(R.productId, body.productId) : isNull(R.productId)));
      const [r] = old ? await tx.update(R).set({ rating: body.rating, body: text, updatedAt: new Date() }).where(eq(R.id, old.id)).returning()
        : await tx.insert(R).values({ storeId: o.storeId, productId: body.productId, orderId: o.id, userId, rating: body.rating, body: text }).returning();
      await enterStore(tx, o.storeId);
      await refreshRating(tx, o.storeId, body.productId);
      if (!old) await notifyTeam(s, o, "review_new");
      return { review: { id: r.id, productId: r.productId, rating: r.rating, body: r.body, reply: r.reply } };
    });
  }, { perHour: 60 });
  route(app, E.deleteReview, async ({ userId, params }) => withUser(userId, async ({ tx }) => {
    const [r] = await tx.delete(R).where(and(eq(R.id, params.id), eq(R.userId, userId))).returning();
    if (!r) throw notFound("review_not_found");
    await enterStore(tx, r.storeId); await refreshRating(tx, r.storeId, r.productId); await leaveStore(tx);
    return { ok: true as const };
  }));

  const forSeller = (x: { r: Row; name: string; title: (typeof P.$inferSelect)["title"] | null }) => ({ ...view(x.r, x.name), product: x.r.productId && x.title ? { id: x.r.productId, title: x.title } : null, orderId: x.r.orderId, hidden: x.r.hidden });
  route(app, E.merchantReviews, async ({ userId, params, query: q }) => withStore(userId, params.storeId, "store.read", async ({ tx, store }) => {
    const rows = await join(tx).where(and(eq(R.storeId, store.id), q.stars ? eq(R.rating, q.stars) : undefined, before(q.cursor, R.createdAt, R.id))).orderBy(desc(R.createdAt), desc(R.id)).limit(q.limit + 1);
    return { ...paged(rows.map((x) => x.r), q.limit, rows.map(forSeller)), summary: await summary(tx, and(eq(R.storeId, store.id), eq(R.hidden, false))) };
  }));
  route(app, E.replyReview, async ({ userId, params, body }) => {
    await assertClean(body.reply);
    return withStore(userId, params.storeId, "orders.write", async (s) => {
      const mine = and(eq(R.id, params.reviewId), eq(R.storeId, s.store.id)), [old] = await s.tx.select().from(R).where(mine).for("update");
      if (!old) throw notFound("review_not_found");
      await s.tx.update(R).set({ reply: body.reply, repliedAt: body.reply ? new Date() : null }).where(mine);
      if (body.reply && !old.reply) await notifyStoreUser(s, { userId: old.userId, storeId: s.store.id, type: "review_reply", data: { orderId: old.orderId, storeName: s.store.name } });
      await log(s, s.store.id, "review.replied", old.id);
      return { review: forSeller((await join(s.tx).where(mine))[0]) };
    });
  }, { perHour: 300 });

  route(app, E.adminReviews, async ({ userId, query: q }) => withPlatform(userId, async ({ tx }) => {
    const rows = await tx.select({ r: R, title: P.title, u: { id: U.id, username: U.username, displayName: U.displayName }, s: { id: S.id, name: S.name, ownerId: S.ownerId } }).from(R).innerJoin(U, eq(U.id, R.userId)).innerJoin(S, eq(S.id, R.storeId)).leftJoin(P, eq(P.id, R.productId))
      .where(and(q.storeId ? eq(R.storeId, q.storeId) : undefined, q.hidden ? eq(R.hidden, true) : undefined, before(q.cursor, R.createdAt, R.id))).orderBy(desc(R.createdAt), desc(R.id)).limit(q.limit + 1);
    return paged(rows.map((x) => x.r), q.limit, rows.map((x) => ({ ...view(x.r, x.u.displayName), product: x.r.productId && x.title ? { id: x.r.productId, title: x.title } : null, hidden: x.r.hidden, hiddenReason: x.r.hiddenReason, store: x.s, user: x.u })));
  }), { permission: "store.view" });
  route(app, E.adminHideReview, async ({ req, userId, params, body }) => withPlatform(userId, async (s) => {
    const { tx } = s, [x] = await tx.select({ r: R, ownerId: S.ownerId, name: S.name }).from(R).innerJoin(S, eq(S.id, R.storeId)).where(eq(R.id, params.id));
    if (!x) throw notFound("review_not_found");
    if (x.ownerId === userId || x.r.userId === userId) throw forbidden("own_store"); // لا يقرر أحد في رأي يخصه
    await tx.update(R).set({ hidden: body.hidden, hiddenReason: body.hidden ? body.reason : null }).where(eq(R.id, params.id));
    await adminAudit(req, "store.review_moderation", "store_review", params.id, body, { hidden: x.r.hidden }, tx);
    if (body.hidden && !x.r.hidden) await notifyStoreUser(s, { userId: x.r.userId, storeId: x.r.storeId, type: "review_hidden", data: { orderId: x.r.orderId, storeName: x.name, reason: body.reason } });
    await enterStore(tx, x.r.storeId); await refreshRating(tx, x.r.storeId, x.r.productId); await leaveStore(tx);
    return { ok: true as const };
  }), { permission: "store.moderate" });
}
