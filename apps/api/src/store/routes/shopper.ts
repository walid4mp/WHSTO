import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { endpoints as E, type Address } from "@whsto/store-api";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { enterStore, log, notifyStoreUser, withSystem, withUser, type Scope } from "../context.js";
import { assertCountry, assertCurrency, before, paged, placeNames, route } from "../lib.js";
import * as T from "../schema.js";

const C = T.customers, A = T.addresses, N = T.notifications, M = T.members;
const MAX_ADDRESSES = 20, MAX_PHONES = 10;
/** اسم المدينة والولاية من البلدية المختارة لا مما أرسله العميل */
const placed = <B extends { commune: number | null; city: string | null; region: string | null }>(b: B) => ({ ...b, ...(b.commune ? placeNames(b.commune) : { city: b.city! }) });
const view = ({ userId: _u, createdAt: _c, ...a }: typeof A.$inferSelect): Address => a;

/** ينشئ ملف المتسوق عند أول حاجة، ويقفله فتتسلسل تعديلات العناوين */
export async function customer(s: Scope, userId: string) {
  await s.tx.insert(C).values({ userId }).onConflictDoNothing();
  return (await s.tx.select().from(C).where(eq(C.userId, userId)).for("update"))[0];
}
const shopper = (c: { userId: string; country: string | null; currency: string | null; marketingOptIn: boolean; reminders: boolean; favAlerts: boolean }) => ({ shopper: { userId: c.userId, country: c.country, currency: c.currency, marketingOptIn: c.marketingOptIn, reminders: c.reminders, favAlerts: c.favAlerts } });

export default async function shopperRoutes(app: FastifyInstance) {
  route(app, E.shopper, async ({ userId }) => withUser(userId, async ({ tx }) => {
    const [c] = await tx.select().from(C).where(eq(C.userId, userId));
    return shopper(c ?? { userId, country: null, currency: null, marketingOptIn: false, reminders: true, favAlerts: true });
  }));
  route(app, E.updateShopper, async ({ userId, body }) => {
    assertCountry(body.country); assertCurrency(body.currency);
    return withUser(userId, async (s) => {
      const c = await customer(s, userId);
      if (!Object.keys(body).length) return shopper(c);
      return shopper((await s.tx.update(C).set(body).where(eq(C.userId, userId)).returning())[0]);
    });
  });

  route(app, E.addresses, async ({ userId }) => withUser(userId, async ({ tx }) => ({
    items: (await tx.select().from(A).where(eq(A.userId, userId)).orderBy(desc(A.isDefault), asc(A.createdAt))).map(view),
  })));
  route(app, E.createAddress, async ({ userId, body }) => {
    assertCountry(body.country);
    return withUser(userId, async (s) => {
      await customer(s, userId);
      const [{ n }] = await s.tx.select({ n: count() }).from(A).where(eq(A.userId, userId));
      if (n >= MAX_ADDRESSES) throw conflict("too_many_addresses", undefined, { max: MAX_ADDRESSES });
      const isDefault = body.isDefault || n === 0;
      if (isDefault) await s.tx.update(A).set({ isDefault: false }).where(and(eq(A.userId, userId), eq(A.isDefault, true)));
      return { address: view((await s.tx.insert(A).values({ ...placed(body), isDefault, userId }).returning())[0]) };
    });
  });
  route(app, E.updateAddress, async ({ userId, params, body }) => {
    assertCountry(body.country);
    return withUser(userId, async (s) => {
      await customer(s, userId);
      const [old] = await s.tx.select().from(A).where(and(eq(A.id, params.id), eq(A.userId, userId)));
      if (!old) throw notFound("address_not_found");
      if (body.isDefault && !old.isDefault) await s.tx.update(A).set({ isDefault: false }).where(and(eq(A.userId, userId), eq(A.isDefault, true)));
      // الافتراضي لا يُلغى مباشرة: يُختار عنوان آخر بدله
      return { address: view((await s.tx.update(A).set({ ...placed(body), isDefault: body.isDefault || old.isDefault }).where(eq(A.id, old.id)).returning())[0]) };
    });
  });
  route(app, E.deleteAddress, async ({ userId, params }) => withUser(userId, async (s) => {
    await customer(s, userId);
    const [gone] = await s.tx.delete(A).where(and(eq(A.id, params.id), eq(A.userId, userId))).returning();
    if (!gone) throw notFound("address_not_found");
    if (gone.isDefault) {
      const [next] = await s.tx.select({ id: A.id }).from(A).where(eq(A.userId, userId)).orderBy(asc(A.createdAt)).limit(1);
      if (next) await s.tx.update(A).set({ isDefault: true }).where(eq(A.id, next.id));
    }
    return { ok: true as const };
  }));

  route(app, E.notifications, async ({ userId, query: q }) => withUser(userId, async ({ tx }) => {
    const rows = await tx.select().from(N).where(and(eq(N.userId, userId), before(q.cursor, N.createdAt, N.id))).orderBy(desc(N.createdAt), desc(N.id)).limit(q.limit + 1);
    const [{ unread }] = await tx.select({ unread: count() }).from(N).where(and(eq(N.userId, userId), isNull(N.readAt)));
    return { ...paged(rows, q.limit, rows.map((n) => ({ id: n.id, type: n.type, storeId: n.storeId, data: n.data, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() }))), unread };
  }));
  route(app, E.readNotifications, async ({ userId, body }) => withUser(userId, async ({ tx }) => {
    if (body.ids && !body.ids.length) return { ok: true as const };
    await tx.update(N).set({ readAt: new Date() }).where(and(eq(N.userId, userId), isNull(N.readAt), body.ids ? inArray(N.id, body.ids) : undefined));
    return { ok: true as const };
  }));

  // ── الدعوات ──
  route(app, E.invites, async ({ userId }) => {
    const rows = await withUser(userId, async ({ tx }) => {
      const mine = await tx.select().from(M).where(and(eq(M.userId, userId), eq(M.status, "invited"))).orderBy(desc(M.createdAt));
      const names = mine.length ? await tx.select({ id: T.stores.id, name: T.stores.name }).from(T.stores).where(inArray(T.stores.id, mine.map((m) => m.storeId))) : [];
      return mine.map((m) => ({ storeId: m.storeId, storeName: names.find((n) => n.id === m.storeId)?.name ?? "", role: m.role, createdAt: m.createdAt.toISOString() }));
    });
    return { items: rows };
  });
  route(app, E.acceptInvite, async ({ userId, params }) => withUser(userId, async (s) => {
    const r = await s.tx.update(M).set({ status: "active" }).where(and(eq(M.storeId, params.storeId), eq(M.userId, userId), eq(M.status, "invited"))).returning();
    if (!r.length) throw notFound("invite_not_found");
    const [store] = await s.tx.select({ ownerId: T.stores.ownerId, status: T.stores.status }).from(T.stores).where(eq(T.stores.id, params.storeId));
    if (!store || store.status === "closed") throw badRequest("store_closed");
    await enterStore(s.tx, params.storeId);
    await log(s, params.storeId, "member.joined", userId, { role: r[0].role });
    await notifyStoreUser(s, { userId: store.ownerId, storeId: params.storeId, type: "member_joined", data: { userId } });
    return { ok: true as const };
  }));
  // رفض دعوة أو مغادرة متجر
  route(app, E.leaveStore, async ({ userId, params }) => withUser(userId, async (s) => {
    const mine = and(eq(M.storeId, params.storeId), eq(M.userId, userId));
    const [m] = await s.tx.select().from(M).where(mine).for("update");
    if (!m) throw notFound("invite_not_found");
    if (m.role === "owner") throw conflict("owner_cannot_leave");
    await s.tx.delete(M).where(mine);
    await enterStore(s.tx, params.storeId);
    await log(s, params.storeId, m.status === "active" ? "member.left" : "member.declined", userId);
    return { ok: true as const };
  }));

  // جهاز واحد = حساب واحد: من سجّل دخوله على الهاتف الآن يستقبل الإشعارات، لا من سبقه
  route(app, E.savePush, async ({ userId, body }) => withSystem(async ({ tx }) => {
    await tx.execute(sql`SELECT set_config('store.user_id', ${userId}, true)`);
    await tx.insert(T.pushTokens).values({ ...body, userId }).onConflictDoUpdate({ target: T.pushTokens.token, set: { userId, locale: body.locale } });
    const old = await tx.select({ token: T.pushTokens.token }).from(T.pushTokens).where(eq(T.pushTokens.userId, userId)).orderBy(desc(T.pushTokens.createdAt)).offset(MAX_PHONES);
    if (old.length) await tx.delete(T.pushTokens).where(inArray(T.pushTokens.token, old.map((x) => x.token)));
    return { ok: true as const };
  }), { perHour: 60 });
  route(app, E.removePush, async ({ userId, body }) => withUser(userId, async ({ tx }) => { await tx.delete(T.pushTokens).where(and(eq(T.pushTokens.token, body.token), eq(T.pushTokens.userId, userId))); return { ok: true as const }; }), { perHour: 60 });
}
