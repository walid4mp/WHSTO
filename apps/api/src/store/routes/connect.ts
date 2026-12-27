import type { FastifyInstance } from "fastify";
import { and, asc, eq, inArray } from "drizzle-orm";
import { can, endpoints as E, nextSteps, type Connection, type ProviderId } from "@whsto/store-api";
import { communeOf } from "@whsto/store-api/dz";
import type { Tx } from "../../db/index.js";
import { encrypt } from "../../lib/crypto.js";
import { badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import { log, notifyStoreUser, withStore, withUser } from "../context.js";
import { route } from "../lib.js";
import { addressOf, fullOrder, lockOrder, move, shopperOrder, type OrderRow } from "../orders.js";
import { checkPayment, connection, credOf, hasPending, openPayment, providerFailed, webhook } from "../payments.js";
import { CARRIER, Chargily, chargilyMode, ProviderError } from "../providers.js";
import { requireFeature } from "../plans.js";
import * as T from "../schema.js";

const C = T.connections, K = T.parcels;
const view = (c: typeof C.$inferSelect): Connection => ({ provider: c.provider, hint: c.hint, live: c.live, active: c.active, wilaya: c.wilaya, updatedAt: c.updatedAt.toISOString() });
/** من يغيّر حساب الدفع يغيّر وجهة المال: المالك وحده */
const permOf = (p: ProviderId) => (p === "chargily" ? "store.money" as const : "store.update" as const);

export default async function connectRoutes(app: FastifyInstance) {
  // ───── دفع الزبون ─────
  route(app, E.payOrder, ({ userId, params, body }) => openPayment(userId, params.id, body.locale, app.log), { perHour: 60 });
  route(app, E.checkPayment, async ({ userId, params }) => { await checkPayment(userId, params.id, app.log); return withUser(userId, ({ tx }) => shopperOrder(tx, { userId }, params.id)); }, { perHour: 240 });
  app.post<{ Params: { storeId: string } }>("/webhooks/chargily/:storeId", { config: { rateLimit: { max: 600, timeWindow: "1 minute" } } }, async (req) => {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(req.params.storeId)) throw notFound();
    await webhook(req.params.storeId, (req as unknown as { rawBody?: Buffer }).rawBody, req.headers.signature, req.body, app.log);
    return { ok: true };
  });

  // ───── حسابات البائع ─────
  route(app, E.connections, async ({ userId, params }) => withStore(userId, params.storeId, "orders.read", async ({ tx, store }) => ({ items: (await tx.select().from(C).where(eq(C.storeId, store.id)).orderBy(asc(C.provider))).map(view) })));
  route(app, E.saveConnection, async ({ userId, params, body }) => {
    const { provider: p, storeId } = params, perm = permOf(p), pay = p === "chargily", wilaya = pay ? null : body.wilaya;
    if (!pay && !wilaya) throw badRequest("wilaya_required");
    if (body.key && pay && !chargilyMode(body.key)) throw badRequest("key_format");
    if (body.key && !pay && !body.id) throw badRequest("key_id_required");
    const cred = body.key ? { key: body.key, id: body.id ?? "" } : null;
    let live = true;
    if (cred) {
      await withStore(userId, storeId, perm, async (s) => { await requireFeature(s.tx, storeId, pay ? "onlinePay" : "carriers"); if (pay && s.store.currency !== "DZD") throw conflict("dzd_only"); if (pay && await hasPending(s.tx, storeId)) throw conflict("payments_pending"); });
      // لا يُحفظ مفتاح لم يقبله المزود
      if (p === "chargily") live = await Chargily.check(cred.key).catch(providerFailed); else await CARRIER[p].check(cred).catch(providerFailed);
    }
    return withStore(userId, storeId, perm, async (s) => {
      if (body.active) await requireFeature(s.tx, storeId, pay ? "onlinePay" : "carriers");
      if (cred && pay && await hasPending(s.tx, storeId)) throw conflict("payments_pending");
      const set = { active: body.active, wilaya, updatedAt: new Date(), ...(cred ? { secret: encrypt(JSON.stringify(cred)), hint: cred.key.slice(-4), live } : {}) };
      const [c] = cred ? await s.tx.insert(C).values({ storeId, provider: p, ...set, secret: set.secret!, hint: set.hint! }).onConflictDoUpdate({ target: [C.storeId, C.provider], set }).returning()
        : await s.tx.update(C).set(set).where(and(eq(C.storeId, storeId), eq(C.provider, p))).returning();
      if (!c) throw notFound("connection_not_found");
      await log(s, storeId, "connection.saved", p, { provider: p, newKey: !!cred, active: c.active });
      return { connection: view(c) };
    });
  }, { perHour: 30 });
  route(app, E.deleteConnection, async ({ userId, params }) => withStore(userId, params.storeId, permOf(params.provider), async (s) => {
    if (params.provider === "chargily" && await hasPending(s.tx, s.store.id)) throw conflict("payments_pending");
    if (!(await s.tx.delete(C).where(and(eq(C.storeId, s.store.id), eq(C.provider, params.provider))).returning()).length) throw notFound("connection_not_found");
    await log(s, s.store.id, "connection.removed", params.provider, { provider: params.provider });
    return { ok: true as const };
  }));

  // ───── الطرود ─────
  /** وجهة الطرد وبضاعته كما تحتاجها الشركة */
  async function parcelOf(tx: Tx, o: OrderRow) {
    const a = addressOf(o), kind = o.shipping.kind ?? "home";
    if (!a?.commune || a.country !== "DZ" || o.currency !== "DZD") throw conflict("parcel_dz_only");
    if (kind === "pickup") throw conflict("parcel_pickup");
    const items = await tx.select().from(T.orderItems).where(eq(T.orderItems.orderId, o.id)).orderBy(asc(T.orderItems.position));
    const weights = new Map((await tx.select({ id: T.variants.id, g: T.variants.weightG }).from(T.variants).where(inArray(T.variants.id, items.map((i) => i.variantId)))).map((v) => [v.id, v.g ?? 0]));
    return {
      number: o.number, kind, to: { recipient: a.recipient, phone: a.phone, line: [a.line1, a.line2, a.city].filter(Boolean).join(", "), commune: a.commune }, note: o.note ?? "",
      // المدفوع إلكترونياً لا يُقبض مرة ثانية عند الباب. والكسور تُجبر للأعلى: الشركات تقبل الدينار الصحيح فقط
      collect: o.paymentStatus === "paid" ? 0 : Math.ceil(o.totalMinor / 100), value: Math.ceil(o.subtotalMinor / 100),
      products: items.map((i) => `${i.title.ar ?? i.title.fr ?? i.title.en ?? ""} x${i.qty}`).join(", ").slice(0, 250), weightKg: Math.max(1, Math.ceil(items.reduce((n, i) => n + (weights.get(i.variantId) ?? 0) * i.qty, 0) / 1000)),
    };
  }
  route(app, E.sendParcel, async ({ userId, params, body }) => {
    const { storeId, orderId } = params, carrier = CARRIER[body.provider];
    const x = await withStore(userId, storeId, "orders.write", async (s) => {
      const o = await lockOrder(s.tx, orderId, storeId);
      if (o.status !== "confirmed" || !nextSteps(o).includes("shipped")) throw conflict("order_status_changed", undefined, { status: o.status });
      await requireFeature(s.tx, storeId, "carriers");
      const conn = await connection(s.tx, storeId, body.provider);
      if (!conn?.active || !conn.wilaya) throw notFound("connection_not_found");
      const p = await parcelOf(s.tx, o);
      if (p.kind === "desk" && carrier.offices && !body.office) throw badRequest("office_required");
      const [old] = await s.tx.select().from(K).where(eq(K.orderId, orderId));
      if (old?.status === "created") throw conflict("order_status_changed");
      if (old?.status === "sending" && Date.now() - old.createdAt.getTime() < 60_000) throw conflict("parcel_sending");
      if (old && !body.again) throw conflict("parcel_unknown");
      if (old) await s.tx.delete(K).where(eq(K.orderId, orderId));
      await s.tx.insert(K).values({ orderId, storeId, provider: body.provider });
      return { cred: credOf(conn), p: { ...p, from: conn.wilaya, office: body.office } };
    });
    // خارج المعاملة: شركة بطيئة لا تعطل المتجر
    let made: { tracking: string; label: string | null };
    try { made = await carrier.create(x.cred, x.p); } catch (e) {
      const unsure = !(e instanceof ProviderError) || e.kind === "unknown";
      await withStore(userId, storeId, "orders.write", ({ tx }) => (unsure ? tx.update(K).set({ status: "unknown" }).where(eq(K.orderId, orderId)) : tx.delete(K).where(eq(K.orderId, orderId))));
      if (unsure) throw conflict("parcel_unknown");
      return providerFailed(e);
    }
    return withStore(userId, storeId, "orders.write", async (s) => {
      await s.tx.update(K).set({ status: "created", tracking: made.tracking, label: made.label }).where(eq(K.orderId, orderId));
      const o = await lockOrder(s.tx, orderId, storeId);
      if (o.status === "confirmed") {
        await move(s, o, "shipped", "seller", { tracking: { carrier: carrier.name, number: made.tracking, url: carrier.track(made.tracking) } });
        await log(s, storeId, "order.shipped", o.id, { number: o.number });
        await notifyStoreUser(s, { userId: o.userId, storeId, type: "order_update", data: { orderId, number: o.number, storeName: o.storeName, status: "shipped" } });
      }
      return { order: await fullOrder(s.tx, orderId, true) };
    });
  }, { perHour: 300 });
  route(app, E.parcelOffices, async ({ userId, params }) => {
    const x = await withStore(userId, params.storeId, "orders.read", async (s) => {
      if (!can(s.role, "orders.write")) throw forbidden("missing_store_permission", "orders.write");
      const [o] = await s.tx.select().from(T.orders).where(and(eq(T.orders.id, params.orderId), eq(T.orders.storeId, s.store.id)));
      if (!o) throw notFound("order_not_found");
      const conn = await connection(s.tx, s.store.id, "yalidine"), a = addressOf(o);
      return conn?.active && a?.commune ? { cred: credOf(conn), wilaya: communeOf(a.commune)!.wilaya } : null;
    });
    return { items: x ? await CARRIER.yalidine.offices!(x.cred, x.wilaya).catch(providerFailed) : [] };
  }, { perHour: 300 });
  route(app, E.refreshParcel, async ({ userId, params }) => {
    const { storeId, orderId } = params;
    const x = await withStore(userId, storeId, "orders.read", async ({ tx }) => {
      const [k] = await tx.select().from(K).where(eq(K.orderId, orderId));
      const conn = k?.tracking ? await connection(tx, storeId, k.provider) : undefined;
      if (!k?.tracking || !conn) throw notFound("connection_not_found");
      return { k, tracking: k.tracking, cred: credOf(conn) };
    });
    const state = await CARRIER[x.k.provider].state(x.cred, x.tracking).catch(providerFailed);
    return withStore(userId, storeId, "orders.read", async ({ tx }) => { await tx.update(K).set({ state, checkedAt: new Date() }).where(eq(K.orderId, orderId)); return { order: await fullOrder(tx, orderId, true) }; });
  }, { perHour: 120 });
}
