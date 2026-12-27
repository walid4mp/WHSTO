import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { schema } from "../../db/index.js";
import { endpoints as E } from "@whsto/store-api";
import { conflict, forbidden, notFound } from "../../lib/errors.js";
import { adminAudit } from "../../lib/audit.js";
import { log, notifyStoreUser, withPlatform, type Scope } from "../context.js";
import { adminStore, before, getSettings, matches, merchantProducts, paged, pgCode, route } from "../lib.js";
import { assertReady, startPlans, stopPlans } from "../plans.js";
import * as T from "../schema.js";
import { orderHeads } from "../orders.js";

const S = T.stores, C = T.categories;

/** يغيّر حالة متجر مع السبب والتدقيق وإشعار المالك. لا يقرر أحد في متجر يملكه */
async function decide(s: Scope, req: FastifyRequest, storeId: string, action: string, reason: string, set: Partial<typeof S.$inferInsert>) {
  const [old] = await s.tx.select().from(S).where(eq(S.id, storeId)).for("update");
  if (!old) throw notFound("store_not_found");
  if (old.ownerId === s.userId) throw forbidden("own_store");
  const [row] = await s.tx.update(S).set({ ...set, updatedAt: new Date() }).where(eq(S.id, storeId)).returning();
  await log(s, storeId, `platform.${action}`, storeId, { reason });
  await adminAudit(req, `store.${action}`, "store", storeId, { ...set, reason }, { moderation: old.moderation, marketplaceStatus: old.marketplaceStatus }, s.tx);
  await notifyStoreUser(s, { userId: old.ownerId, storeId, type: action, data: { storeName: old.name, reason, ...set } });
  return { store: adminStore(row) };
}

export default async function adminRoutes(app: FastifyInstance) {
  route(app, E.adminStores, async ({ userId, query: q }) => withPlatform(userId, async ({ tx }) => {
    const rows = await tx.select().from(S).where(and(matches(S.searchText, q.q), q.moderation ? eq(S.moderation, q.moderation) : undefined, q.marketplaceStatus ? eq(S.marketplaceStatus, q.marketplaceStatus) : undefined, before(q.cursor, S.createdAt, S.id)))
      .orderBy(desc(S.createdAt), desc(S.id)).limit(q.limit + 1);
    return paged(rows, q.limit, rows.map(adminStore));
  }), { permission: "store.view" });

  route(app, E.adminStore, async ({ userId, params }) => withPlatform(userId, async ({ tx }) => {
    const U = schema.users;
    const [r] = await tx.select({ s: S, u: { id: U.id, username: U.username, displayName: U.displayName, avatarUrl: U.avatarUrl, verifiedType: U.verifiedType } })
      .from(S).innerJoin(U, eq(U.id, S.ownerId)).where(eq(S.id, params.storeId));
    if (!r) throw notFound("store_not_found");
    const [products] = await tx.select({ n: count() }).from(T.products).where(eq(T.products.storeId, r.s.id));
    const [members] = await tx.select({ n: count() }).from(T.members).where(and(eq(T.members.storeId, r.s.id), eq(T.members.status, "active")));
    const activity = await tx.select().from(T.activity).where(eq(T.activity.storeId, r.s.id)).orderBy(desc(T.activity.createdAt), desc(T.activity.id)).limit(20);
    return { store: {
      ...adminStore(r.s), owner: r.u, products: products.n, members: members.n,
      activity: activity.map((a) => ({ id: a.id, action: a.action, targetId: a.targetId, meta: a.meta, createdAt: a.createdAt.toISOString() })),
    } };
  }), { permission: "store.view" });

  route(app, E.adminProducts, async ({ userId, query: q }) => withPlatform(userId, async ({ tx }) => {
    const P = T.products;
    const rows = await tx.select({ p: P, s: { id: S.id, slug: S.slug, name: S.name, ownerId: S.ownerId, currency: S.currency } }).from(P).innerJoin(S, eq(S.id, P.storeId))
      .where(and(matches(P.searchText, q.q), q.storeId ? eq(P.storeId, q.storeId) : undefined, q.status ? eq(P.status, q.status) : undefined, q.moderation ? eq(P.moderation, q.moderation) : undefined, before(q.cursor, P.createdAt, P.id)))
      .orderBy(desc(P.createdAt), desc(P.id)).limit(q.limit + 1);
    // عملة كل متجر تخصه، فلا تُجمع المنتجات بعملة واحدة
    const items = await merchantProducts(tx, rows.map((r) => r.p), (p) => rows.find((r) => r.p.id === p.id)!.s.currency);
    return paged(rows.map((r) => r.p), q.limit, items.map((p, i) => ({ ...p, store: rows[i].s })));
  }), { permission: "store.view" });

  route(app, E.adminCategories, async ({ userId }) => withPlatform(userId, async ({ tx }) => ({ items: await tx.select().from(C).orderBy(asc(C.sort), asc(C.slug)) })), { permission: "store.categories" });

  route(app, E.adminModerateStore, async ({ req, userId, params, body }) => withPlatform(userId, (s) =>
    decide(s, req, params.storeId, "moderation", body.reason, { moderation: body.moderation, moderationReason: body.moderation === "ok" ? null : body.reason })), { permission: "store.moderate" });

  route(app, E.adminReviewMarketplace, async ({ req, userId, params, body }) => withPlatform(userId, async (s) => {
    const [st] = await s.tx.select({ m: S.marketplaceStatus }).from(S).where(eq(S.id, params.storeId));
    if (st?.m === "none") throw conflict("listing_not_requested");
    return decide(s, req, params.storeId, "marketplace", body.reason, { marketplaceStatus: body.decision });
  }), { permission: "store.moderate" });

  route(app, E.adminModerateProduct, async ({ req, userId, params, body }) => withPlatform(userId, async (s) => {
    const [r] = await s.tx.select({ p: T.products, ownerId: S.ownerId, name: S.name }).from(T.products).innerJoin(S, eq(S.id, T.products.storeId)).where(eq(T.products.id, params.id));
    if (!r) throw notFound("product_not_found");
    if (r.ownerId === userId) throw forbidden("own_store");
    await s.tx.update(T.products).set({ moderation: body.moderation, moderationReason: body.moderation === "ok" ? null : body.reason, updatedAt: new Date() }).where(eq(T.products.id, params.id));
    await log(s, r.p.storeId, "platform.product_moderation", params.id, { moderation: body.moderation, reason: body.reason });
    await adminAudit(req, "store.product_moderation", "store_product", params.id, body, { moderation: r.p.moderation }, s.tx);
    await notifyStoreUser(s, { userId: r.ownerId, storeId: r.p.storeId, type: "product_moderation", data: { productId: params.id, title: r.p.title, ...body } });
    return { ok: true as const };
  }), { permission: "store.moderate" });

  route(app, E.adminCreateCategory, async ({ req, userId, body }) => withPlatform(userId, async (s) => {
    try {
      const [category] = await s.tx.insert(C).values(body).returning();
      await adminAudit(req, "store.category_create", "store_category", category.id, body, undefined, s.tx);
      return { category };
    } catch (e) { if (pgCode(e) === "23505") throw conflict("slug_taken"); if (pgCode(e) === "23503") throw notFound("category_not_found"); throw e; }
  }), { permission: "store.categories" });
  route(app, E.adminUpdateCategory, async ({ req, userId, params, body }) => withPlatform(userId, async (s) => {
    const [old] = await s.tx.select().from(C).where(eq(C.id, params.id)).for("update");
    if (!old) throw notFound("category_not_found");
    if (!Object.keys(body).length) return { category: old };
    const [category] = await s.tx.update(C).set(body).where(eq(C.id, params.id)).returning();
    await adminAudit(req, "store.category_update", "store_category", params.id, body, { name: old.name, sort: old.sort, active: old.active }, s.tx);
    return { category };
  }), { permission: "store.categories" });

  route(app, E.adminOverview, async ({ userId }) => withPlatform(userId, async ({ tx }) => ({
    pendingStores: (await tx.select({ n: count() }).from(S).where(eq(S.marketplaceStatus, "pending")))[0].n, openCases: (await tx.select({ n: count() }).from(T.cases).where(eq(T.cases.status, "open")))[0].n, planRequests: (await tx.select({ n: count() }).from(T.planRequests).where(eq(T.planRequests.status, "pending")))[0].n,
  })), { permission: "store.view" });
  // البحث برقم الطلب فقط: نص بحث البائع يضم اسم الزبون وهاتفه
  route(app, E.adminOrders, async ({ userId, query: q }) => withPlatform(userId, async ({ tx }) => {
    const O = T.orders;
    const rows = await tx.select().from(O).where(and(q.q ? sql`strpos(${O.number}, ${q.q.trim().toUpperCase()}) > 0` : undefined, q.storeId ? eq(O.storeId, q.storeId) : undefined, q.status ? eq(O.status, q.status) : undefined, before(q.cursor, O.createdAt, O.id)))
      .orderBy(desc(O.createdAt), desc(O.id)).limit(q.limit + 1);
    return paged(rows, q.limit, await orderHeads(tx, rows));
  }), { permission: "store.view" });

  // ── البلاغات والاعتراضات ──
  route(app, E.adminCases, async ({ userId, query: q }) => withPlatform(userId, async ({ tx }) => {
    const K = T.cases, U = schema.users;
    const rows = await tx.select({ k: K, store: { id: S.id, name: S.name, ownerId: S.ownerId }, title: T.products.title, orderNumber: T.orders.number, user: { id: U.id, username: U.username, displayName: U.displayName } }).from(K)
      .innerJoin(S, eq(S.id, K.storeId)).innerJoin(U, eq(U.id, K.userId)).leftJoin(T.products, eq(T.products.id, K.productId)).leftJoin(T.orders, eq(T.orders.id, K.orderId))
      .where(and(q.status ? eq(K.status, q.status) : undefined, q.kind ? eq(K.kind, q.kind) : undefined, before(q.cursor, K.createdAt, K.id))).orderBy(desc(K.createdAt), desc(K.id)).limit(q.limit + 1);
    return paged(rows.map((r) => r.k), q.limit, rows.map(({ k, store, title, orderNumber, user }) => ({
      id: k.id, kind: k.kind, reason: k.reason, details: k.details, status: k.status, reply: k.reply, createdAt: k.createdAt.toISOString(), store, user, orderNumber, product: k.productId && title ? { id: k.productId, title } : null,
    })));
  }), { permission: "store.moderate" });
  /** يغلق الملف ويرد على صاحبه. لا يغيّر المتجر أو المنتج: ذلك قرار مستقل بسببه */
  route(app, E.adminResolveCase, async ({ req, userId, params, body }) => withPlatform(userId, async (s) => {
    const K = T.cases, [k] = await s.tx.select().from(K).where(eq(K.id, params.id)).for("update");
    if (!k) throw notFound("case_not_found");
    if (k.status !== "open") throw conflict("case_closed");
    const [st] = await s.tx.select({ ownerId: S.ownerId, name: S.name }).from(S).where(eq(S.id, k.storeId));
    if (st.ownerId === userId || k.userId === userId) throw forbidden("own_store");
    await s.tx.update(K).set({ ...body, resolvedAt: new Date() }).where(eq(K.id, k.id));
    await adminAudit(req, "store.case_resolve", "store_case", k.id, body, { kind: k.kind, storeId: k.storeId }, s.tx);
    await notifyStoreUser(s, { userId: k.userId, storeId: k.storeId, type: `case_${k.kind}`, data: { storeName: st.name, status: body.status, reason: body.reply } });
    return { ok: true as const };
  }), { permission: "store.moderate" });

  route(app, E.adminSettings, async ({ userId }) => withPlatform(userId, async ({ tx }) => ({ settings: await getSettings(tx) })), { permission: "store.settings" });
  route(app, E.adminUpdateSettings, async ({ req, userId, body }) => withPlatform(userId, async (s) => {
    const K = T.settings;
    await s.tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('store:settings', 0))`);
    const old = await getSettings(s.tx), value = { ...old, ...body };
    if (value.subscriptions) await assertReady(s.tx, value.payInfo);
    await s.tx.insert(K).values({ key: "platform", value, updatedBy: userId }).onConflictDoUpdate({ target: K.key, set: { value, updatedBy: userId, updatedAt: new Date() } });
    if (value.subscriptions && !old.subscriptions) await startPlans(s); else if (!value.subscriptions && old.subscriptions) await stopPlans(s);
    await adminAudit(req, "store.settings_update", "store_settings", "platform", body, old, s.tx);
    return { settings: value };
  }), { permission: "store.settings" });
}
