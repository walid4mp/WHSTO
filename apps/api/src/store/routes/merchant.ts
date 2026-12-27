import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { endpoints as E, type StoreRole } from "@whsto/store-api";
import { communeOf, nearestCommune } from "@whsto/store-api/dz";
import { schema, type Tx } from "../../db/index.js";
import { badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import { asPlatform, enterStore, log, notifyStoreUser, withStore, withUser, type Scope } from "../context.js";
import { assertClean, assertCountry, assertCurrency, assertImages, before, getSettings, merchantStore, normalize, paged, pgCode, route } from "../lib.js";
import { notifyStaff } from "../notify.js";
import { firstPlan, planOf } from "../plans.js";
import * as T from "../schema.js";

const S = T.stores, M = T.members, U = schema.users;
const MAX_MEMBERS = 50, MAX_SLUGS = 10;
/** أسماء تتعارض مع مسارات الموقع أو توحي بصفة رسمية */
const RESERVED = new Set(["admin", "api", "app", "www", "store", "stores", "shop", "marketplace", "merchant", "account", "cart", "checkout", "login", "register", "support", "help", "official", "whsto", "whsto-store", "whsto-official", "about", "terms", "privacy", "sitemap", "assets", "static"]);

async function claimSlug(tx: Tx, storeId: string, slug: string) {
  if (RESERVED.has(slug)) throw badRequest("slug_reserved");
  const mine = await tx.select({ slug: T.storeSlugs.slug }).from(T.storeSlugs);
  if (mine.length >= MAX_SLUGS && !mine.some((m) => m.slug === slug)) throw conflict("slug_change_limit"); // لا يُحجز عدد غير محدود من الأسماء
  await tx.insert(T.storeSlugs).values({ slug, storeId }).onConflictDoNothing();
  // RLS يُظهر روابط هذا المتجر فقط: عدم ظهوره يعني أنه محجوز لغيره
  if (!(await tx.select().from(T.storeSlugs).where(eq(T.storeSlugs.slug, slug))).length) throw conflict("slug_taken");
}
/** موقع المحل كما يُحفظ: مكان محدد، أو مركز البلدية إن لم يُحدَّد */
function placeOf(l: { commune: number | null; lat: number | null; lng: number | null; note: string | null } | null, country: string) {
  if (!l) return { commune: null, lat: null, lng: null, pinned: false, placeNote: null };
  if (l.commune && (country !== "DZ" || !communeOf(l.commune))) throw badRequest("unknown_commune");
  const at = l.lat !== null && l.lng !== null ? { lat: l.lat, lng: l.lng } : null, c = communeOf(l.commune) ?? (at && country === "DZ" ? nearestCommune(at) : null);
  return { commune: c?.code ?? null, lat: at?.lat ?? c!.lat, lng: at?.lng ?? c!.lng, pinned: !!at, placeNote: l.note };
}
/** طلب الظهور في السوق: ينتظر المراجعة، أو يُوافق تلقائياً إن ألغت الإدارة شرطها */
async function requestListing(s: Scope, storeId: string, storeName: string) {
  const { tx } = s;
  if ((await getSettings(tx)).marketplaceRequiresReview) { await tx.update(S).set({ marketplaceStatus: "pending" }).where(eq(S.id, storeId)); await notifyStaff(s, storeId, "store.moderate", "admin_store", { storeName }); return; }
  await asPlatform(tx, () => tx.update(S).set({ marketplaceStatus: "approved" }).where(eq(S.id, storeId)));
}

export default async function merchantRoutes(app: FastifyInstance) {
  route(app, E.myStores, async ({ userId }) => withUser(userId, async ({ tx }) => {
    const rows = await tx.select({ s: S, role: M.role }).from(M).innerJoin(S, eq(S.id, M.storeId)).where(and(eq(M.userId, userId), eq(M.status, "active"))).orderBy(desc(S.createdAt));
    return { items: rows.map((r) => merchantStore(r.s, r.role)) };
  }));

  route(app, E.createStore, async ({ userId, body }) => {
    assertCountry(body.country); assertCurrency(body.currency);
    await assertClean(body.name, body.slug, body.description);
    return withUser(userId, async (s) => {
      const { tx } = s;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`store:create:${userId}`}, 0))`);
      const set = await getSettings(tx);
      if (!set.openRegistration) throw forbidden("store_registration_closed");
      const [{ n }] = await tx.select({ n: count() }).from(M).innerJoin(S, eq(S.id, M.storeId)).where(and(eq(M.userId, userId), eq(M.role, "owner"), ne(S.status, "closed")));
      if (n >= set.maxStoresPerOwner) throw conflict("store_limit_reached", undefined, { max: set.maxStoresPerOwner });
      const first = !(await tx.select({ id: S.id }).from(S).where(and(eq(S.ownerId, userId), isNotNull(S.planId))).limit(1)).length, id = crypto.randomUUID();
      await enterStore(tx, id);
      try {
        await tx.insert(S).values({ ...body, id, ownerId: userId, searchText: normalize([body.name, ...Object.values(body.description)].join(" ")) });
      } catch (e) { if (pgCode(e) === "23505") throw conflict("slug_taken"); throw e; }
      await claimSlug(tx, id, body.slug);
      await tx.insert(M).values({ storeId: id, userId, role: "owner", status: "active" });
      if (body.marketplaceVisible) await requestListing(s, id, body.name);
      if (set.subscriptions) await asPlatform(tx, () => firstPlan(tx, id, first));
      await log(s, id, "store.created", id, { slug: body.slug });
      const [row] = await tx.select().from(S).where(eq(S.id, id));
      return { store: merchantStore(row, "owner") };
    });
  }, { perHour: 20 });

  route(app, E.merchantStore, async ({ userId, params }) => withStore(userId, params.storeId, "store.read", async (s) => ({ store: merchantStore(s.store, s.role) })));

  route(app, E.updateStore, async ({ userId, params, body }) => {
    assertCountry(body.country); assertCurrency(body.currency);
    await assertClean(body.name, body.slug, body.description, body.location?.note);
    return withStore(userId, params.storeId, "store.update", async (s) => {
      const { tx, store } = s, { slug, currency, logoMediaId, coverMediaId, location, ...rest } = body;
      const country = body.country ?? store.country;
      // بلدية في بلد آخر لا معنى لها
      const place = location !== undefined ? placeOf(location, country) : country !== store.country && store.commune ? placeOf(null, country) : {};
      if (currency && currency !== store.currency && (await tx.select({ id: T.products.id }).from(T.products).limit(1)).length) throw conflict("currency_locked"); // الأسعار مخزنة بهذه العملة
      const imgs = [logoMediaId, coverMediaId].filter((x): x is string => !!x);
      await assertImages(tx, userId, [...new Set(imgs)], [store.logoMediaId, store.coverMediaId].filter((x): x is string => !!x));
      if (slug && slug !== store.slug) await claimSlug(tx, store.id, slug);
      const name = body.name ?? store.name, description = body.description ?? store.description;
      await tx.update(S).set({ ...rest, ...place, slug, currency, logoMediaId, coverMediaId, searchText: normalize([name, ...Object.values(description)].join(" ")), updatedAt: new Date() }).where(eq(S.id, store.id));
      if (body.marketplaceVisible && ["none", "rejected"].includes(store.marketplaceStatus)) await requestListing(s, store.id, name);
      await log(s, store.id, "store.updated", store.id, { fields: Object.keys(body) });
      const [row] = await tx.select().from(S).where(eq(S.id, store.id));
      return { store: merchantStore(row, s.role) };
    });
  });

  route(app, E.setStoreStatus, async ({ userId, params, body }) => withStore(userId, params.storeId, body.status === "closed" ? "store.close" : "store.publish", async (s) => {
    if (body.status === "paused" && s.store.status !== "active") throw conflict("store_not_active");
    if (body.status === "active" && s.store.planLocked) throw conflict("plan_required");
    if (body.status === "closed" && (await s.tx.select({ id: T.orders.id }).from(T.orders).where(and(eq(T.orders.storeId, s.store.id), inArray(T.orders.status, ["placed", "confirmed", "shipped"]))).limit(1)).length) throw conflict("store_has_open_orders");
    const [row] = await s.tx.update(S).set({ status: body.status, updatedAt: new Date() }).where(eq(S.id, s.store.id)).returning();
    await log(s, s.store.id, `store.${body.status}`, s.store.id, { from: s.store.status });
    return { store: merchantStore(row, s.role) };
  }));

  // ── الموظفون ──
  /** المدير يدير من هم دونه فقط؛ المالك يدير الجميع */
  const assertCanManage = (actor: StoreRole, ...roles: StoreRole[]) => {
    if (roles.includes("owner") || (actor !== "owner" && roles.includes("manager"))) throw forbidden("cannot_manage_role");
  };
  route(app, E.members, async ({ userId, params }) => withStore(userId, params.storeId, "members.read", async ({ tx }) => {
    const rows = await tx.select({ m: M, username: U.username, displayName: U.displayName, avatarUrl: U.avatarUrl }).from(M).innerJoin(U, eq(U.id, M.userId)).orderBy(M.createdAt);
    return { items: rows.map((r) => ({ userId: r.m.userId, username: r.username, displayName: r.displayName, avatarUrl: r.avatarUrl, role: r.m.role, status: r.m.status, createdAt: r.m.createdAt.toISOString() })) };
  }));
  route(app, E.inviteMember, async ({ userId, params, body }) => withStore(userId, params.storeId, "members.manage", async (s) => {
    assertCanManage(s.role, body.role);
    const [u] = await s.tx.select({ id: U.id }).from(U).where(and(sql`lower(${U.username}) = lower(${body.username})`, eq(U.status, "active")));
    if (!u) throw notFound("user_not_found");
    const all = await s.tx.select({ userId: M.userId }).from(M);
    if (all.some((m) => m.userId === u.id)) throw conflict("already_member");
    if (all.length >= MAX_MEMBERS) throw conflict("member_limit_reached", undefined, { max: MAX_MEMBERS });
    const plan = await planOf(s.tx, s.store.id);
    if (plan && all.length >= plan.maxMembers) throw conflict("plan_members", undefined, { max: plan.maxMembers });
    await s.tx.insert(M).values({ storeId: s.store.id, userId: u.id, role: body.role, invitedBy: userId });
    await log(s, s.store.id, "member.invited", u.id, { role: body.role });
    await notifyStoreUser(s, { userId: u.id, storeId: s.store.id, type: "store_invite", data: { storeName: s.store.name, role: body.role } });
    return { ok: true as const };
  }), { perHour: 60 });
  const target = async (tx: Tx, id: string) => {
    const [m] = await tx.select().from(M).where(eq(M.userId, id));
    if (!m) throw notFound("member_not_found");
    return m;
  };
  route(app, E.updateMember, async ({ userId, params, body }) => withStore(userId, params.storeId, "members.manage", async (s) => {
    const m = await target(s.tx, params.userId);
    assertCanManage(s.role, m.role, body.role);
    await s.tx.update(M).set({ role: body.role }).where(and(eq(M.storeId, s.store.id), eq(M.userId, m.userId)));
    await log(s, s.store.id, "member.role_changed", m.userId, { from: m.role, to: body.role });
    await notifyStoreUser(s, { userId: m.userId, storeId: s.store.id, type: "role_changed", data: { storeName: s.store.name, role: body.role } });
    return { ok: true as const };
  }));
  route(app, E.removeMember, async ({ userId, params }) => withStore(userId, params.storeId, "members.manage", async (s) => {
    const m = await target(s.tx, params.userId);
    assertCanManage(s.role, m.role);
    await s.tx.delete(M).where(and(eq(M.storeId, s.store.id), eq(M.userId, m.userId)));
    await log(s, s.store.id, "member.removed", m.userId, { role: m.role });
    return { ok: true as const };
  }));

  route(app, E.activity, async ({ userId, params, query: q }) => withStore(userId, params.storeId, "activity.read", async ({ tx }) => {
    const A = T.activity;
    const rows = await tx.select().from(A).where(before(q.cursor, A.createdAt, A.id)).orderBy(desc(A.createdAt), desc(A.id)).limit(q.limit + 1);
    return paged(rows, q.limit, rows.map((a) => ({ id: a.id, actorId: a.actorId, action: a.action, targetId: a.targetId, meta: a.meta, createdAt: a.createdAt.toISOString() })));
  }));
}
