import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq, isNotNull, ne, sql } from "drizzle-orm";
import { can, endpoints as E, type PlanRequest } from "@whsto/store-api";
import { schema, type Tx } from "../../db/index.js";
import { adminAudit } from "../../lib/audit.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { log, notifyStoreUser, withPlatform, withPublic, withStore, type StoreScope } from "../context.js";
import { adminStore, before, getSettings, paged, pgCode, route } from "../lib.js";
import { notifyStaff } from "../notify.js";
import { activate, assertReady, liveProducts, planView, requireFeature, type PlanRow } from "../plans.js";
import * as T from "../schema.js";

const L = T.plans, Q = T.planRequests, S = T.stores, U = schema.users;
type Req = typeof Q.$inferSelect;
const reqView = (r: Req, name: PlanRow["name"]): PlanRequest => ({ id: r.id, plan: { id: r.planId, name }, months: r.months, amount: { amount: r.amountMinor, currency: r.currency }, reference: r.reference, status: r.status, reply: r.reply, createdAt: r.createdAt.toISOString() });
const forSale = (tx: Tx) => tx.select().from(L).where(and(eq(L.active, true), isNotNull(L.priceMinor))).orderBy(asc(L.sort));

/** اشتراكات البائعين وإحصائيات المتجر */
export default async function planRoutes(app: FastifyInstance) {
  route(app, E.plans, async () => withPublic(async ({ tx }) => {
    const { subscriptions: enabled } = await getSettings(tx);
    return { enabled, items: enabled ? [...await tx.select().from(L).where(eq(L.trial, true)), ...await forSale(tx)].map(planView) : [] };
  }));

  const view = async (s: StoreScope) => {
    const { tx, store } = s, set = await getSettings(tx), owner = can(s.role, "store.money"), enabled = set.subscriptions;
    const plan = enabled && store.planId ? (await tx.select().from(L).where(eq(L.id, store.planId)))[0] : null;
    const rows = owner && enabled ? await tx.select({ r: Q, name: L.name }).from(Q).innerJoin(L, eq(L.id, Q.planId)).where(eq(Q.storeId, store.id)).orderBy(desc(Q.createdAt), desc(Q.id)).limit(12) : [];
    return {
      enabled, current: plan && store.planUntil ? { plan: planView(plan), until: store.planUntil.toISOString(), locked: store.planLocked } : null,
      usage: { products: await liveProducts(tx, store.id), members: (await tx.select({ n: count() }).from(T.members).where(eq(T.members.storeId, store.id)))[0].n },
      plans: enabled ? (await forSale(tx)).map(planView) : [], payInfo: owner && enabled ? set.payInfo : "", requests: rows.map((x) => reqView(x.r, x.name)),
    };
  };
  route(app, E.storePlan, async ({ userId, params }) => withStore(userId, params.storeId, "store.read", view));
  route(app, E.requestPlan, async ({ userId, params, body }) => {
    try {
      return await withStore(userId, params.storeId, "store.money", async (s) => {
        if (!(await getSettings(s.tx)).subscriptions) throw conflict("plans_off");
        const p = (await forSale(s.tx)).find((x) => x.id === body.planId);
        if (!p) throw notFound("plan_not_found");
        const amountMinor = p.priceMinor! * body.months;
        if (amountMinor !== body.total) throw conflict("plan_price_changed"); // يراه البائع قبل أن يحوّل
        const [r] = await s.tx.insert(Q).values({ storeId: s.store.id, planId: p.id, months: body.months, amountMinor, currency: p.currency, reference: body.reference, createdBy: userId }).returning();
        await log(s, s.store.id, "plan.requested", r.id);
        await notifyStaff(s, s.store.id, "store.settings", "admin_plan", { storeName: s.store.name });
        return view(s);
      });
    } catch (e) { if (pgCode(e) === "23505") throw conflict("plan_request_waiting"); throw e; }
  }, { perHour: 10 });

  route(app, E.storeStats, async ({ userId, params, query: { days } }) => withStore(userId, params.storeId, "orders.read", async ({ tx, store }) => {
    await requireFeature(tx, store.id, "stats");
    const tz = store.country === "DZ" ? "Africa/Algiers" : "UTC", O = T.orders;
    // المبيعات: ثمن المنتجات بعد الخصم، بلا التوصيل، وبلا ما أُلغي أو أُرجع أو لم يُدفع
    const good = sql`(o.status NOT IN ('cancelled', 'returned') AND NOT (o.payment_method = 'online' AND o.payment_status = 'unpaid'))`, day = sql`(o.created_at AT TIME ZONE ${tz})::date`, today = sql`(now() AT TIME ZONE ${tz})::date`;
    const sum = async (from: number, to: number) => (await tx.execute(sql`SELECT count(*) FILTER (WHERE ${good})::int AS orders, coalesce(sum(o.subtotal_minor - o.discount_minor) FILTER (WHERE ${good}), 0)::float8 AS sales, count(*) FILTER (WHERE o.status IN ('cancelled', 'returned'))::int AS cancelled,
      coalesce(sum((SELECT sum(i.qty) FROM store.order_items i WHERE i.order_id = o.id)) FILTER (WHERE ${good}), 0)::int AS units
      FROM ${O} o WHERE o.store_id = ${store.id} AND o.currency = ${store.currency} AND ${day} > ${today} - ${from}::int AND ${day} <= ${today} - ${to}::int`)).rows[0] as { orders: number; sales: number; units: number; cancelled: number };
    const daily = (await tx.execute(sql`SELECT to_char(d.day, 'YYYY-MM-DD') AS day, coalesce(x.orders, 0)::int AS orders, coalesce(x.sales, 0)::float8 AS sales
      FROM (SELECT ${today} - g AS day FROM generate_series(0, ${days}::int - 1) g) d LEFT JOIN (SELECT ${day} AS day, count(*) AS orders, sum(o.subtotal_minor - o.discount_minor) AS sales FROM ${O} o
        WHERE o.store_id = ${store.id} AND o.currency = ${store.currency} AND ${good} GROUP BY 1) x ON x.day = d.day ORDER BY d.day`)).rows as Array<{ day: string; orders: number; sales: number }>;
    const top = (await tx.execute(sql`SELECT i.product_id AS "productId", (array_agg(i.title ORDER BY o.created_at DESC))[1] AS title, sum(i.qty)::int AS units, sum(i.qty * i.price_minor)::float8 AS sales
      FROM store.order_items i JOIN ${O} o ON o.id = i.order_id WHERE o.store_id = ${store.id} AND o.currency = ${store.currency} AND ${good} AND ${day} > ${today} - ${days}::int GROUP BY 1 ORDER BY units DESC, sales DESC LIMIT 5`)).rows as Array<{ productId: string; title: { ar?: string }; units: number; sales: number }>;
    return { currency: store.currency, now: await sum(days, 0), before: await sum(2 * days, days), daily, top };
  }));

  // ───── الإدارة ─────
  const permission = "store.settings" as const;
  const adminView = async (tx: Tx, rows: PlanRow[]) => {
    const n = await tx.select({ id: S.planId, n: count() }).from(S).where(and(isNotNull(S.planId), eq(S.planLocked, false), ne(S.status, "closed"))).groupBy(S.planId);
    return rows.map((p) => ({ ...planView(p), active: p.active, stores: n.find((x) => x.id === p.id)?.n ?? 0 }));
  };
  route(app, E.adminPlans, async ({ userId }) => withPlatform(userId, async ({ tx }) => ({ items: await adminView(tx, await tx.select().from(L).orderBy(asc(L.sort))) })), { permission });
  route(app, E.adminUpdatePlan, async ({ req, userId, params, body }) => withPlatform(userId, async (s) => {
    const [old] = await s.tx.select().from(L).where(eq(L.id, params.id)).for("update");
    if (!old) throw notFound("plan_not_found");
    if (old.trial && (body.price || body.active === false)) throw badRequest("trial_is_free");
    const { price, ...rest } = body;
    const [p] = await s.tx.update(L).set({ ...rest, ...(price !== undefined ? { priceMinor: price } : {}), updatedAt: new Date() }).where(eq(L.id, old.id)).returning();
    const set = await getSettings(s.tx);
    if (set.subscriptions) await assertReady(s.tx, set.payInfo);
    await adminAudit(req, "store.plan_update", "store_plan", p.id, body, old, s.tx);
    return { plan: (await adminView(s.tx, [p]))[0] };
  }), { permission });
  route(app, E.adminPlanRequests, async ({ userId, query: q }) => withPlatform(userId, async ({ tx }) => {
    const rows = await tx.select({ r: Q, name: L.name, store: { id: S.id, slug: S.slug, name: S.name }, username: U.username, displayName: U.displayName }).from(Q).innerJoin(L, eq(L.id, Q.planId)).innerJoin(S, eq(S.id, Q.storeId)).leftJoin(U, eq(U.id, Q.createdBy))
      .where(and(q.status ? eq(Q.status, q.status) : undefined, before(q.cursor, Q.createdAt, Q.id))).orderBy(desc(Q.createdAt), desc(Q.id)).limit(q.limit + 1);
    return paged(rows.map((x) => x.r), q.limit, rows.map((x) => ({ ...reqView(x.r, x.name), store: x.store, user: x.username === null ? null : { username: x.username, displayName: x.displayName! } })));
  }), { permission });
  route(app, E.adminDecidePlan, async ({ req, userId, params, body }) => withPlatform(userId, async (s) => {
    const [r] = await s.tx.select().from(Q).where(eq(Q.id, params.id)).for("update");
    if (!r) throw notFound("plan_request_not_found");
    if (r.status !== "pending") throw conflict("plan_request_decided"); // نقرتان لا تضاعفان المدة
    const [store] = await s.tx.select().from(S).where(eq(S.id, r.storeId)).for("update"), [plan] = await s.tx.select().from(L).where(eq(L.id, r.planId));
    await s.tx.update(Q).set({ status: body.status, reply: body.reply ?? null, decidedAt: new Date() }).where(eq(Q.id, r.id));
    await adminAudit(req, `store.plan_${body.status}`, "store_plan_request", r.id, { ...body, storeId: r.storeId, amountMinor: r.amountMinor, months: r.months }, null, s.tx);
    if (body.status === "approved") await activate(s, store, plan, r.months);
    else await notifyStoreUser(s, { userId: store.ownerId, storeId: store.id, type: "plan_rejected", data: { storeName: store.name, reason: body.reply } });
    return { ok: true as const };
  }), { permission });
  route(app, E.adminGrantPlan, async ({ req, userId, params, body }) => withPlatform(userId, async (s) => {
    if (!(await getSettings(s.tx)).subscriptions) throw conflict("plans_off");
    const [store] = await s.tx.select().from(S).where(eq(S.id, params.storeId)).for("update"), [plan] = await s.tx.select().from(L).where(eq(L.id, body.planId));
    if (!store) throw notFound("store_not_found");
    if (!plan) throw notFound("plan_not_found");
    await adminAudit(req, "store.plan_grant", "store", store.id, body, { planId: store.planId, planUntil: store.planUntil }, s.tx);
    return { store: adminStore(await activate(s, store, plan, body.months)) };
  }), { permission });
}
