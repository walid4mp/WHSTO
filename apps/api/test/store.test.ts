import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, getTableColumns, getTableName, sql } from "drizzle-orm";
vi.hoisted(() => { process.env.STORE_ENABLED = "true"; });
import { can, COUNTRIES, createStoreClient, currencyExponent, endpoints as E, formatMoney, parseMoney, ROLE_PERMISSIONS, STORE_ROLES, StoreApiError, type Endpoint, type StoreClient } from "@whsto/store-api";
import { db, pool, schema } from "../src/db/index.js";
import { migrateDown, migrateUp, pendingMigrations } from "../src/store/migrate.js";
import { enterStore, withoutContext, withPlatform, withPublic, withUser } from "../src/store/context.js";
import { normalize } from "../src/store/lib.js";
import * as T from "../src/store/schema.js";
import { COUNTRY_CODES } from "../src/lib/identity.js";
import { purgeMedia } from "../src/lib/media-cleanup.js";
import { api, getApp, lastCode, makeUser, pngBuffer, readyMedia, uniq } from "./helpers.js";

type User = Awaited<ReturnType<typeof makeUser>> & { c: StoreClient };
let base = "";
const client = (token: string | null) => createStoreClient({ baseUrl: base, getToken: () => token });
const user = async (): Promise<User> => { const u = await makeUser(); return { ...u, c: client(u.token) }; };
const admin = async (role: "admin" | "super_admin" | "moderator" | "support") => {
  const u = await user(); await db.update(schema.users).set({ adminRole: role }).where(eq(schema.users.id, u.id)); return u;
};
const newStore = async (u: User, over: Record<string, unknown> = {}) =>
  (await u.c.call(E.createStore, { body: { slug: `s-${uniq()}`, name: "متجر الأمل", country: "DZ", currency: "DZD", ...over } })).store;
const newProduct = async (u: User, storeId: string, over: Record<string, unknown> = {}) =>
  (await u.c.call(E.createProduct, { params: { storeId }, body: { title: { ar: "قميص قطني" }, variants: [{ price: 250000, initialStock: 5 }], ...over } })).product;
const publish = async (u: User, storeId: string, productId?: string) => {
  await u.c.call(E.setStoreStatus, { params: { storeId }, body: { status: "active" } });
  if (productId) await u.c.call(E.updateProduct, { params: { storeId, productId }, body: { status: "active" } });
};
const join = async (owner: User, storeId: string, role: "manager" | "catalog" | "orders" | "analyst") => {
  const m = await user();
  await owner.c.call(E.inviteMember, { params: { storeId }, body: { username: m.username, role } });
  await m.c.call(E.acceptInvite, { params: { storeId } });
  return m;
};
const fails = (p: Promise<unknown>, status: number, code?: string) => expect(p).rejects.toMatchObject({ status, ...(code ? { code } : {}) });
const dbError = async (p: Promise<unknown>, re: RegExp) => { const e = await p.then(() => null, (x) => x); expect(String(e?.cause?.message ?? e?.message)).toMatch(re); };

beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS store CASCADE; DROP TABLE IF EXISTS public.__store_migrations");
  await migrateUp();
  const app = await getApp();
  await app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
afterAll(async () => { await (await getApp()).close(); });

describe("العقود المشتركة", () => {
  it("المال: منازل كل عملة، وتحويل بلا أعشار عائمة", () => {
    expect([currencyExponent("DZD"), currencyExponent("JPY"), currencyExponent("TND")]).toEqual([2, 0, 3]);
    expect(formatMoney({ amount: 1500, currency: "JPY" }, "en")).toBe("¥1,500");
    expect(formatMoney({ amount: 1500, currency: "TND" }, "en")).toContain("1.500");
    expect(parseMoney("19.99", "USD")).toBe(1999);
    expect(parseMoney("١٢٫٥", "TND")).toBe(12500);
    for (const [v, c] of [["1.5", "JPY"], ["-1", "USD"], ["1.999", "USD"], ["abc", "USD"], ["", "USD"], ["99999999999999", "USD"]]) expect(parseMoney(v, c)).toBeNull();
  });
  it("قائمة الدول المشتركة تطابق الخادم", () => expect(new Set(COUNTRIES)).toEqual(COUNTRY_CODES));
  it("الأدوار: المالك وحده يغلق المتجر", () => {
    expect(STORE_ROLES.filter((r) => can(r, "store.close"))).toEqual(["owner"]);
    expect(can("analyst", "products.write") || can("orders", "products.write") || can("catalog", "members.manage")).toBe(false);
  });
  it("البحث العربي يتجاهل التشكيل وأشكال الألف والتاء", () => expect(normalize("قُبَّعَةٌ أَحْمَر ٥")).toBe(normalize("قبعه احمر 5")));
  it("مخطط الكود يطابق أعمدة القاعدة", async () => {
    const { rows } = await pool.query("SELECT table_name t, column_name c FROM information_schema.columns WHERE table_schema = 'store'");
    const real = rows.map((r) => `${r.t}.${r.c}`).sort();
    const code = Object.values(T).flatMap((t) => Object.values(getTableColumns(t)).map((c) => `${getTableName(t)}.${c.name}`)).sort();
    expect(code).toEqual(real);
  });
  it("كل جدول محمي بـ FORCE RLS", async () => {
    const { rows } = await pool.query("SELECT relname FROM pg_class WHERE relnamespace = 'store'::regnamespace AND relkind = 'r' AND NOT (relrowsecurity AND relforcerowsecurity)");
    expect(rows).toEqual([]);
  });
});

describe("البائع", () => {
  it("إنشاء متجر ومنتج ونشرهما ثم ظهورهما للزائر دون الكمية أو SKU", async () => {
    const o = await user(), s = await newStore(o);
    expect(s).toMatchObject({ status: "draft", moderation: "ok", role: "owner", currency: "DZD" });
    const p = await newProduct(o, s.id, { variants: [{ price: 250000, compareAt: 300000, sku: "SKU-1", options: { المقاس: "M" }, initialStock: 5 }, { price: 250000, options: { المقاس: "L" } }] });
    expect(p.variants.map((v) => v.stock)).toEqual([5, 0]);
    const g = client(null);
    await fails(g.call(E.storeBySlug, { params: { slug: s.slug } }), 404, "store_not_found");
    await fails(g.call(E.product, { params: { id: p.id } }), 404);
    await publish(o, s.id, p.id);
    const pub = (await g.call(E.product, { params: { id: p.id } })).product;
    expect(pub.variants.map((v) => v.inStock)).toEqual([true, false]);
    expect(pub.variants[0].price).toEqual({ amount: 250000, currency: "DZD" });
    expect(JSON.stringify(pub)).not.toMatch(/SKU-1|"stock"/);
    const raw = await api("GET", `/store/stores/${s.slug}`);
    expect(JSON.stringify(raw.body)).not.toMatch(/ownerId|contactEmail|moderation/);
    expect((await g.call(E.storeProducts, { params: { slug: s.slug }, query: { q: "قميصٌ" } })).items).toHaveLength(1);
    expect((await g.call(E.storeProducts, { params: { slug: s.slug }, query: { q: "حذاء" } })).items).toHaveLength(0);
    await o.c.call(E.setStoreStatus, { params: { storeId: s.id }, body: { status: "paused" } });
    await fails(g.call(E.product, { params: { id: p.id } }), 404);
  });
  it("الروابط: محجوزة ومكررة ومعاد تسميتها", async () => {
    const a = await user(), b = await user(), s = await newStore(a), old = s.slug;
    await fails(newStore(b, { slug: "admin" }), 400, "slug_reserved");
    await fails(newStore(b, { slug: old }), 409, "slug_taken");
    await publish(a, s.id);
    const slug = `new-${uniq()}`;
    await a.c.call(E.updateStore, { params: { storeId: s.id }, body: { slug } });
    expect(await client(null).call(E.storeBySlug, { params: { slug: old } })).toMatchObject({ movedTo: slug, store: { slug } });
    await fails(newStore(b, { slug: old }), 409, "slug_taken"); // الرابط القديم لا يُنتزع
  });
  it("حد المتاجر لا يتجاوزه التزامن", async () => {
    const o = await user();
    const r = await Promise.allSettled(Array.from({ length: 6 }, () => newStore(o)));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(3);
    for (const x of r) if (x.status === "rejected") expect(x.reason.code).toBe("store_limit_reached");
  });
  it("حساب غير مؤكد لا ينشئ متجراً، ومدخلات غير صالحة تُرفض", async () => {
    const id = uniq(), r = await api("POST", "/auth/register", { body: { email: `n${id}@whsto.test`, password: "Passw0rd!x", username: `n${id}`.slice(0, 30), displayName: "N", birthDate: "1995-05-05", acceptTerms: true } });
    expect((await api("POST", "/store/merchant/stores", { token: r.body.accessToken, body: { slug: `x-${id}`, name: "XX", country: "DZ", currency: "DZD" } })).status).toBe(403);
    const o = await user();
    await fails(newStore(o, { currency: "ZZZ" }), 400, "unknown_currency");
    await fails(newStore(o, { country: "XX" }), 400, "unknown_country");
    await fails(newStore(o, { name: "a\u0000b" }), 400);
    await fails(newStore(o, { moderation: "ok" }), 400);
    const s = await newStore(o);
    await fails(newProduct(o, s.id, { type: "digital" }), 400);
    await fails(newProduct(o, s.id, { title: {} }), 400);
    await fails(newProduct(o, s.id, { variants: [{ price: 5, compareAt: 5 }] }), 400, "compare_at_must_exceed_price");
    await fails(newProduct(o, s.id, { variants: [{ price: 5, options: { a: "1" } }, { price: 6, options: { a: "1" } }] }), 409, "duplicate_options");
    await fails(newProduct(o, s.id, { variants: [{ price: 5, sku: "A", options: { a: "1" } }, { price: 6, sku: "A", options: { a: "2" } }] }), 409, "sku_taken");
    for (const cursor of ["x", Buffer.from("1|2").toString("base64url"), Buffer.from(`2026-01-01T00:00:00.000Z|${"-".repeat(36)}`).toString("base64url")])
      await fails(o.c.call(E.merchantProducts, { params: { storeId: s.id }, query: { cursor } }), 400, "invalid_cursor");
    expect((await o.c.call(E.merchantProducts, { params: { storeId: s.id } })).items).toEqual([]);
  });
  it("المخزون: حركات مسجلة، لا سالب، وتزامن صحيح", async () => {
    const o = await user(), s = await newStore(o), v = (await newProduct(o, s.id)).variants[0];
    const take = () => o.c.call(E.adjustStock, { params: { storeId: s.id, variantId: v.id }, body: { delta: -1, reason: "damage" } });
    const r = await Promise.allSettled(Array.from({ length: 8 }, take));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(5);
    await fails(take(), 409, "insufficient_stock");
    const log = await o.c.call(E.stockMovements, { params: { storeId: s.id, variantId: v.id }, query: { limit: 4 } });
    const rest = await o.c.call(E.stockMovements, { params: { storeId: s.id, variantId: v.id }, query: { cursor: log.nextCursor! } });
    expect([...log.items, ...rest.items].reduce((n, m) => n + m.delta, 0)).toBe(0);
    expect(new Set([...log.items, ...rest.items].map((m) => m.id)).size).toBe(6);
  });
  it("حد المنتجات، وقفل العملة بعد أول منتج، ومنتج بلا متغير فعال لا يُنشر", async () => {
    const root = await admin("super_admin"), o = await user(), s = await newStore(o);
    await o.c.call(E.updateStore, { params: { storeId: s.id }, body: { currency: "EUR" } });
    await root.c.call(E.adminUpdateSettings, { body: { maxProductsPerStore: 2 } });
    try {
      const r = await Promise.allSettled(Array.from({ length: 5 }, () => newProduct(o, s.id)));
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(2);
    } finally { await root.c.call(E.adminUpdateSettings, { body: { maxProductsPerStore: 1000 } }); }
    await fails(o.c.call(E.updateStore, { params: { storeId: s.id }, body: { currency: "USD" } }), 409, "currency_locked");
    const p = (await o.c.call(E.merchantProducts, { params: { storeId: s.id } })).items[0];
    const { product } = await o.c.call(E.updateVariant, { params: { storeId: s.id, variantId: p.variants[0].id }, body: { active: false, price: 99 } });
    expect(product.variants[0]).toMatchObject({ active: false, price: { amount: 99, currency: "EUR" } });
    await fails(o.c.call(E.updateProduct, { params: { storeId: s.id, productId: p.id }, body: { status: "active" } }), 409, "product_needs_active_variant");
    expect((await o.c.call(E.createVariant, { params: { storeId: s.id, productId: p.id }, body: { price: 10, initialStock: 2 } })).product.variants.at(-1)).toMatchObject({ stock: 2 });
  });
  it("صور المنتج: يرفعها صاحبها فقط، ولا تُحذف ما دامت مستخدمة", async () => {
    const o = await user(), x = await user(), s = await newStore(o), png = await pngBuffer();
    const mine = await readyMedia(o.token, png, "p.png", "?purpose=product"), his = await readyMedia(x.token, png, "p.png", "?purpose=product"), post = await readyMedia(o.token, png, "p.png", "?purpose=post");
    await fails(newProduct(o, s.id, { mediaIds: [his.id] }), 400, "invalid_media");
    await fails(newProduct(o, s.id, { mediaIds: [post.id] }), 400, "invalid_media");
    const p = await newProduct(o, s.id, { mediaIds: [mine.id] });
    const path = new URL(p.images[0].url).pathname.replace(/^\/v1/, "");
    expect((await api("GET", path)).status).toBe(200);
    await purgeMedia([mine.id]);
    expect((await db.select().from(schema.media).where(eq(schema.media.id, mine.id)))).toHaveLength(1);
    expect((await o.c.call(E.updateProduct, { params: { storeId: s.id, productId: p.id }, body: { mediaIds: [] } })).product.images).toEqual([]);
  });
  it("إغلاق المتجر نهائي", async () => {
    const o = await user(), s = await newStore(o);
    await o.c.call(E.setStoreStatus, { params: { storeId: s.id }, body: { status: "closed" } });
    await fails(newProduct(o, s.id), 409, "store_closed");
    expect((await o.c.call(E.merchantStore, { params: { storeId: s.id } })).store.status).toBe("closed");
  });
});

describe("الموظفون", () => {
  it("الدعوة لا تمنح شيئاً قبل قبولها", async () => {
    const o = await user(), m = await user(), s = await newStore(o);
    await o.c.call(E.inviteMember, { params: { storeId: s.id }, body: { username: m.username, role: "manager" } });
    await fails(m.c.call(E.merchantStore, { params: { storeId: s.id } }), 404);
    expect((await m.c.call(E.invites, {})).items).toMatchObject([{ storeId: s.id, storeName: s.name, role: "manager" }]);
    expect(await m.c.call(E.notifications, {})).toMatchObject({ unread: 1, items: [{ type: "store_invite" }] });
    await m.c.call(E.readNotifications, { body: {} });
    expect((await m.c.call(E.notifications, {})).unread).toBe(0);
    await fails(o.c.call(E.inviteMember, { params: { storeId: s.id }, body: { username: m.username, role: "analyst" } }), 409, "already_member");
    await m.c.call(E.acceptInvite, { params: { storeId: s.id } });
    expect((await m.c.call(E.merchantStore, { params: { storeId: s.id } })).store.role).toBe("manager");
    // المدير لا يصنع مديراً ولا يزيل المالك، والمالك لا يغادر
    const other = await user();
    await fails(m.c.call(E.inviteMember, { params: { storeId: s.id }, body: { username: other.username, role: "manager" } }), 403, "cannot_manage_role");
    await fails(m.c.call(E.updateMember, { params: { storeId: s.id, userId: m.id }, body: { role: "analyst" } }), 403);
    await fails(m.c.call(E.removeMember, { params: { storeId: s.id, userId: o.id } }), 403);
    await fails(o.c.call(E.leaveStore, { params: { storeId: s.id } }), 409, "owner_cannot_leave");
    await o.c.call(E.removeMember, { params: { storeId: s.id, userId: m.id } });
    await fails(m.c.call(E.merchantStore, { params: { storeId: s.id } }), 404);
  });
  it("كل دور ينفذ ما تسمح به مصفوفته فقط", async () => {
    const o = await user(), s = await newStore(o), p = await newProduct(o, s.id), v = p.variants[0].id, P = { storeId: s.id };
    const act: Record<string, (c: StoreClient) => Promise<unknown>> = {
      "store.update": (c) => c.call(E.updateStore, { params: P, body: { name: "اسم آخر" } }),
      "store.publish": (c) => c.call(E.setStoreStatus, { params: P, body: { status: "active" } }),
      "members.read": (c) => c.call(E.members, { params: P }),
      "products.read": (c) => c.call(E.merchantProducts, { params: P }),
      "products.write": (c) => c.call(E.updateVariant, { params: { ...P, variantId: v }, body: { price: 100 } }),
      "inventory.write": (c) => c.call(E.adjustStock, { params: { ...P, variantId: v }, body: { delta: 1, reason: "restock" } }),
      "activity.read": (c) => c.call(E.activity, { params: P }),
      "store.close": (c) => c.call(E.setStoreStatus, { params: P, body: { status: "closed" } }),
    };
    for (const role of ["manager", "catalog", "orders", "analyst"] as const) {
      const m = await join(o, s.id, role);
      for (const [perm, f] of Object.entries(act)) {
        const r = await f(m.c).then(() => "ok", (e: StoreApiError) => e.code);
        expect(`${role} ${perm} ${r}`).toBe(`${role} ${perm} ${ROLE_PERMISSIONS[role].includes(perm as never) ? "ok" : "missing_store_permission"}`);
      }
    }
  });
});

describe("العزل", () => {
  const uuid = () => crypto.randomUUID();
  /** جسم صالح لكل مسار يحتاجه، حتى يصل الطلب إلى فحص الصلاحية */
  const bodies: Partial<Record<keyof typeof E, unknown>> = {
    updateStore: { name: "مخترق" }, setStoreStatus: { status: "closed" }, inviteMember: { username: "someone", role: "analyst" }, updateMember: { role: "analyst" },
    createProduct: { title: { ar: "x" }, variants: [{ price: 1 }] }, updateProduct: { status: "archived" }, createVariant: { price: 1 }, updateVariant: { price: 1 }, adjustStock: { delta: 1, reason: "restock" },
    createStore: { slug: "valid-slug", name: "NN", country: "DZ", currency: "DZD" }, updateShopper: {}, readNotifications: {},
    createAddress: { recipient: "x", phone: "+213555000111", country: "DZ", commune: 3101, line1: "x" }, updateAddress: { recipient: "x", phone: "+213555000111", country: "DZ", commune: 3101, line1: "x" },
    adminModerateStore: { moderation: "suspended", reason: "reason" }, adminReviewMarketplace: { decision: "approved", reason: "reason" }, adminModerateProduct: { moderation: "removed", reason: "reason" },
    adminCreateCategory: { slug: "abc", name: { ar: "x" } }, adminUpdateCategory: {}, adminUpdateSettings: {}, adminResolveCase: { status: "accepted", reply: "تم التحقق" },
    addToCart: { variantId: uuid() }, setCartItem: { qty: 1 }, checkout: { checkoutId: uuid(), addressId: uuid(), stores: [{ storeId: uuid(), rateId: uuid(), total: 1 }] }, report: { storeId: uuid(), reason: "other", details: "تفاصيل كافية" },
    sendChat: { body: "x" }, replyChat: { body: "x" }, blockChat: { blocked: true }, createRate: { name: "x", countries: [], price: 1 }, updateRate: { name: "x", countries: [], price: 1 }, moveOrder: { status: "confirmed" }, recordPayment: { status: "paid" }, appeal: { details: "تفاصيل كافية" }, payOrder: {}, saveConnection: { key: "abcdefgh", id: "1", wilaya: 16 }, sendParcel: { provider: "yalidine" },
    createCoupon: { code: "ABC123", percent: 10 }, setCoupon: { active: false }, requestPlan: { planId: uuid(), months: 1, total: 1, reference: "123" }, adminUpdatePlan: {}, adminDecidePlan: { status: "approved" }, adminGrantPlan: { planId: uuid(), months: 1, reason: "reason" }, saveReview: { orderId: uuid(), productId: null, rating: 5 }, replyReview: { reply: "شكراً" }, adminHideReview: { hidden: true, reason: "reason" }, savePush: { token: "t".repeat(40) }, removePush: { token: "t".repeat(40) }, claimOrders: { keys: [uuid()] },
  };
  const hit = (name: keyof typeof E, ids: Record<string, string>, token?: string) => {
    const e = E[name] as Endpoint;
    if (e.body && !(name in bodies)) throw new Error(`أضف جسماً لاختبار ${name}`);
    return api(e.method, `/store${e.path.replace(/:(\w+)/g, (_, k) => ids[k] ?? (k === "provider" ? "yalidine" : uuid()))}`, { token, body: e.body ? bodies[name] : undefined });
  };
  const names = Object.keys(E) as Array<keyof typeof E>;

  it("كل مسارات البائع: متجر آخر = غير موجود، ولا يتغير شيء", async () => {
    const a = await user(), b = await user(), s = await newStore(a), p = await newProduct(a, s.id);
    await newStore(b); await publish(a, s.id, p.id);
    const ids = { storeId: s.id, productId: p.id, variantId: p.variants[0].id, userId: a.id };
    const before = JSON.stringify([await a.c.call(E.merchantStore, { params: ids }), await a.c.call(E.merchantProducts, { params: ids }), await a.c.call(E.activity, { params: ids })]);
    const routes = names.filter((n) => E[n].path.startsWith("/merchant/:storeId"));
    expect(routes.length).toBeGreaterThan(14);
    for (const n of routes) { const r = await hit(n, ids, b.token); expect([n, r.status, r.body.error?.code]).toEqual([n, 404, "store_not_found"]); }
    expect(JSON.stringify([await a.c.call(E.merchantStore, { params: ids }), await a.c.call(E.merchantProducts, { params: ids }), await a.c.call(E.activity, { params: ids })])).toBe(before);
  });
  it("خلط المعرّفات: متجري مع منتج غيري لا يعمل", async () => {
    const a = await user(), b = await user(), s = await newStore(a), p = await newProduct(a, s.id), mine = await newStore(b);
    await publish(a, s.id, p.id); // حتى لو كان منشوراً للعموم
    const ids = { storeId: mine.id, productId: p.id, variantId: p.variants[0].id, userId: a.id };
    for (const n of ["merchantProduct", "updateProduct", "createVariant", "updateVariant", "adjustStock", "stockMovements", "updateMember", "removeMember", "updateRate", "deleteRate", "setCoupon", "merchantOrder", "moveOrder", "recordPayment", "merchantChat", "replyChat", "readMerchantChat", "blockChat", "sendParcel", "parcelOffices", "refreshParcel", "deleteConnection", "replyReview"] as const) expect([n, (await hit(n, ids, b.token)).status]).toEqual([n, 404]);
    expect((await b.c.call(E.merchantProducts, { params: { storeId: mine.id } })).items).toEqual([]);
  });
  it("بلا حساب 401، وبلا صلاحية إدارية 403 لكل مسار", async () => {
    const u = await user();
    for (const n of names) {
      if (E[n].access !== "public") expect([n, (await hit(n, {})).status]).toEqual([n, 401]);
      if (E[n].access === "admin") expect([n, (await hit(n, {}, u.token)).status]).toEqual([n, 403]);
    }
  });
  it("RLS: الاستعلام المباشر بلا سياق أو بسياق آخر لا يرى ولا يكتب", async () => {
    const a = await user(), b = await user(), s = await newStore(a), p = await newProduct(a, s.id), v = p.variants[0].id, sb = await newStore(b);
    await a.c.call(E.createAddress, { body: { recipient: "سر", phone: "+213555000111", country: "DZ", commune: 1621, line1: "شارع" } });
    for (const t of ["stores", "store_slugs", "members", "products", "product_variants", "inventory_movements", "activity", "customers", "addresses", "notifications"]) {
      const id = ["customers", "addresses", "notifications"].includes(t) ? a.id : s.id;
      const { rows } = await withoutContext((tx) => tx.execute(sql`SELECT count(*)::int n FROM store.${sql.identifier(t)} t WHERE to_jsonb(t)::text LIKE '%' || ${id} || '%'`));
      expect([t, rows[0].n]).toEqual([t, 0]);
    }
    const inB = <R>(f: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<R>) => withUser(b.id, async ({ tx }) => { await enterStore(tx, sb.id); return f(tx); });
    expect(await inB((tx) => tx.select().from(T.products).where(eq(T.products.id, p.id)))).toEqual([]);
    expect(await inB((tx) => tx.update(T.products).set({ status: "archived" }).where(eq(T.products.id, p.id)).returning())).toEqual([]);
    await dbError(inB((tx) => tx.insert(T.products).values({ storeId: s.id, title: { ar: "x" } })), /row-level security/);
    await dbError(inB((tx) => tx.insert(T.movements).values({ storeId: s.id, variantId: v, delta: 1, reason: "restock" })), /row-level security|not visible/);
    await dbError(inB((tx) => tx.insert(T.variants).values({ storeId: sb.id, productId: p.id, priceMinor: 1, options: { a: "b" } })), /foreign key/);
    await dbError(inB((tx) => tx.insert(T.notifications).values({ userId: a.id, storeId: s.id, type: "x" })), /row-level security/);
    expect(await withPlatform(b.id, ({ tx }) => tx.select().from(T.addresses).where(eq(T.addresses.userId, a.id)))).toEqual([]); // ولا الإدارة ترى العناوين
    expect(await withPublic(({ tx }) => tx.select().from(T.members))).toEqual([]);
    expect((await pool.query("SELECT current_setting('store.store_id', true) v")).rows[0].v || "").toBe(""); // لا تسرب للاتصال
  });
  it("حراس القاعدة: لا ترقية ذاتية ولا موافقة ذاتية ولا تعديل مخزون مباشر أو سجل", async () => {
    const o = await user(), s = await newStore(o), v = (await newProduct(o, s.id)).variants[0].id, m = await join(o, s.id, "analyst");
    const inS = <R>(f: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<R>) => withUser(o.id, async ({ tx }) => { await enterStore(tx, s.id); return f(tx); });
    const S = eq(T.stores.id, s.id);
    await dbError(withUser(m.id, ({ tx }) => tx.update(T.members).set({ role: "manager" }).where(eq(T.members.userId, m.id))), /own role/);
    await dbError(inS((tx) => tx.update(T.members).set({ role: "owner" }).where(eq(T.members.userId, m.id))), /immutable/);
    await dbError(inS((tx) => tx.delete(T.members).where(eq(T.members.userId, o.id))), /owner cannot/);
    await dbError(inS((tx) => tx.update(T.stores).set({ marketplaceStatus: "approved" }).where(S)), /platform-only/);
    await dbError(inS((tx) => tx.update(T.stores).set({ moderationReason: "x" }).where(S)), /platform-only/);
    await dbError(inS((tx) => tx.update(T.stores).set({ ownerId: m.id }).where(S)), /immutable/);
    await dbError(inS((tx) => tx.update(T.variants).set({ stock: 999 }).where(eq(T.variants.id, v))), /movements/);
    await dbError(inS((tx) => tx.insert(T.variants).values({ storeId: s.id, productId: crypto.randomUUID(), priceMinor: 1, stock: 9 })), /movements/);
    // الجدولان بلا سياسة تعديل أو حذف: لا يتأثر أي صف
    expect(await inS((tx) => tx.update(T.movements).set({ delta: 100 }).returning())).toEqual([]);
    expect(await inS((tx) => tx.delete(T.activity).returning())).toEqual([]);
  });
});

describe("المتسوق", () => {
  const addr = { recipient: "سارة", phone: "+213555000111", country: "DZ", commune: 3101, line1: "شارع 1" };
  it("ملفه وعناوينه له وحده، وعنوان افتراضي واحد دائماً", async () => {
    const a = await user(), b = await user();
    expect((await a.c.call(E.shopper, {})).shopper.country).toBeNull();
    expect((await a.c.call(E.updateShopper, { body: { country: "DZ", currency: "DZD" } })).shopper).toMatchObject({ country: "DZ", currency: "DZD", marketingOptIn: false });
    await Promise.all([1, 2, 3].map(() => a.c.call(E.createAddress, { body: { ...addr, isDefault: true } })));
    const items = (await a.c.call(E.addresses, {})).items;
    expect(items.filter((x) => x.isDefault)).toHaveLength(1);
    const id = items[0].id;
    await fails(b.c.call(E.updateAddress, { params: { id }, body: addr }), 404);
    await fails(b.c.call(E.deleteAddress, { params: { id } }), 404);
    expect((await b.c.call(E.addresses, {})).items).toEqual([]);
    await a.c.call(E.deleteAddress, { params: { id } });
    const left = (await a.c.call(E.addresses, {})).items;
    expect([left.length, left.filter((x) => x.isDefault).length]).toEqual([2, 1]);
  });
  it("حذف الحساب: يُمنع مع متجر مفتوح، ثم يمحو بيانات المتسوق", async () => {
    const u = await user(), s = await newStore(u);
    await u.c.call(E.createAddress, { body: addr });
    await u.c.call(E.updateStore, { params: { storeId: s.id }, body: { contactEmail: "c@example.com" } });
    await api("POST", "/auth/account/delete/request", { token: u.token });
    const body = { code: lastCode(u.email), password: "Passw0rd!x" };
    expect(await api("POST", "/auth/account/delete", { token: u.token, body })).toMatchObject({ status: 409, body: { error: { code: "close_stores_first" } } });
    await u.c.call(E.setStoreStatus, { params: { storeId: s.id }, body: { status: "closed" } });
    expect((await api("POST", "/auth/account/delete", { token: u.token, body })).status).toBe(200); // الرمز لم يُستهلك في المحاولة الأولى
    expect(await withUser(u.id, ({ tx }) => tx.select().from(T.addresses))).toEqual([]);
    expect(await withPlatform(u.id, ({ tx }) => tx.select({ e: T.stores.contactEmail }).from(T.stores).where(eq(T.stores.id, s.id)))).toEqual([{ e: null }]);
  });
});

describe("السوق والإدارة", () => {
  it("لا يظهر المتجر في السوق إلا بطلبه وموافقة الإدارة", async () => {
    const o = await user(), mod = await admin("moderator"), sup = await admin("support"), s = await newStore(o, { marketplaceVisible: true }), p = await newProduct(o, s.id), g = client(null);
    await publish(o, s.id, p.id);
    const seen = async () => [(await g.call(E.marketplaceStores, { query: { limit: 50 } })).items.some((x) => x.id === s.id), (await g.call(E.marketplaceProducts, { query: { limit: 50 } })).items.some((x) => x.id === p.id)];
    expect(await seen()).toEqual([false, false]);
    expect((await sup.c.call(E.adminStores, { query: { marketplaceStatus: "pending", limit: 50 } })).items.map((x) => x.id)).toContain(s.id);
    await fails(sup.c.call(E.adminReviewMarketplace, { params: { storeId: s.id }, body: { decision: "approved", reason: "مستوفٍ" } }), 403);
    await mod.c.call(E.adminReviewMarketplace, { params: { storeId: s.id }, body: { decision: "approved", reason: "مستوفٍ" } });
    expect(await seen()).toEqual([true, true]);
    await o.c.call(E.updateStore, { params: { storeId: s.id }, body: { marketplaceVisible: false } });
    expect(await seen()).toEqual([false, false]);
  });
  it("الإيقاف يخفي المتجر ويمنع الكتابة، مع سبب وتدقيق دون كشف هوية المشرف", async () => {
    const o = await user(), mod = await admin("moderator"), s = await newStore(o), p = await newProduct(o, s.id), g = client(null);
    await publish(o, s.id, p.id);
    await mod.c.call(E.adminModerateStore, { params: { storeId: s.id }, body: { moderation: "suspended", reason: "منتجات مخالفة" } });
    await fails(g.call(E.storeBySlug, { params: { slug: s.slug } }), 404);
    await fails(g.call(E.product, { params: { id: p.id } }), 404);
    await fails(newProduct(o, s.id), 403, "store_suspended");
    expect((await o.c.call(E.merchantStore, { params: { storeId: s.id } })).store).toMatchObject({ moderation: "suspended", moderationReason: "منتجات مخالفة" });
    expect((await o.c.call(E.notifications, {})).items[0].type).toBe("moderation");
    expect(JSON.stringify([await o.c.call(E.activity, { params: { storeId: s.id } }), await o.c.call(E.notifications, {})])).not.toContain(mod.id);
    const logs = await db.select().from(schema.auditLogs).where(and(eq(schema.auditLogs.targetId, s.id), eq(schema.auditLogs.action, "store.moderation")));
    expect(logs).toHaveLength(1);
    await mod.c.call(E.adminModerateStore, { params: { storeId: s.id }, body: { moderation: "ok", reason: "تم التصحيح" } });
    await mod.c.call(E.adminModerateProduct, { params: { id: p.id }, body: { moderation: "removed", reason: "صورة مضللة" } });
    await fails(g.call(E.product, { params: { id: p.id } }), 404);
    await o.c.call(E.updateProduct, { params: { storeId: s.id, productId: p.id }, body: { status: "active" } }); // إعادة النشر لا تلغي قرار الإدارة
    await fails(g.call(E.product, { params: { id: p.id } }), 404);
  });
  it("لا يقرر مشرف في متجره، والإعدادات لـ super_admin فقط", async () => {
    const mod = await admin("admin"), root = await admin("super_admin"), s = await newStore(mod, { marketplaceVisible: true }), p = await newProduct(mod, s.id);
    await fails(mod.c.call(E.adminReviewMarketplace, { params: { storeId: s.id }, body: { decision: "approved", reason: "reason" } }), 403, "own_store");
    await fails(mod.c.call(E.adminModerateProduct, { params: { id: p.id }, body: { moderation: "ok", reason: "reason" } }), 403, "own_store");
    await fails(mod.c.call(E.adminUpdateSettings, { body: { openRegistration: false } }), 403);
    await root.c.call(E.adminUpdateSettings, { body: { openRegistration: false, marketplaceRequiresReview: false } });
    try {
      await fails(newStore(await user()), 403, "store_registration_closed");
      const o = await user(); await root.c.call(E.adminUpdateSettings, { body: { openRegistration: true } });
      expect((await newStore(o, { marketplaceVisible: true })).marketplaceStatus).toBe("approved");
    } finally { await root.c.call(E.adminUpdateSettings, { body: { openRegistration: true, marketplaceRequiresReview: true } }); }
    const { category } = await mod.c.call(E.adminCreateCategory, { body: { slug: `c-${uniq()}`, name: { ar: "ملابس" } } });
    expect((await newProduct(mod, s.id, { categoryId: category.id })).categoryId).toBe(category.id);
    await mod.c.call(E.adminUpdateCategory, { params: { id: category.id }, body: { active: false } });
    await fails(newProduct(mod, s.id, { categoryId: category.id }), 400, "invalid_category");
  });
  it("الإدارة ترى ما تقرر بشأنه: تفاصيل المتجر ومنتجاته بعملته والتصنيفات المخفية", async () => {
    const o = await user(), sup = await admin("support"), root = await admin("super_admin");
    const s = await newStore(o, { country: "TN", currency: "TND" }), s2 = await newStore(o), p = await newProduct(o, s.id), p2 = await newProduct(o, s2.id);
    await join(o, s.id, "catalog");
    const { store } = await sup.c.call(E.adminStore, { params: { storeId: s.id } });
    expect(store).toMatchObject({ id: s.id, products: 1, members: 2, owner: { id: o.id, username: o.username } });
    expect(store.activity.map((a) => a.action)).toContain("store.created");
    expect(JSON.stringify(store.activity)).not.toContain("actorId");
    await fails(sup.c.call(E.adminStore, { params: { storeId: p.id } }), 404, "store_not_found");
    const list = (query: object) => sup.c.call(E.adminProducts, { query: { limit: 50, ...query } });
    expect((await list({ storeId: s.id })).items).toMatchObject([{ id: p.id, status: "draft", store: { id: s.id, ownerId: o.id }, variants: [{ price: { currency: "TND" } }] }]);
    const both = (await list({})).items;
    expect([p.id, p2.id].map((id) => both.find((x) => x.id === id)!.variants[0].price.currency)).toEqual(["TND", "DZD"]);
    await root.c.call(E.adminModerateProduct, { params: { id: p.id }, body: { moderation: "removed", reason: "صورة مضللة" } });
    expect((await list({ storeId: s.id, moderation: "removed" })).items).toHaveLength(1);
    expect((await list({ storeId: s.id, moderation: "ok" })).items).toHaveLength(0);
    // ترقيم بلا تكرار
    const one = await list({ limit: 1 }), two = await list({ limit: 1, cursor: one.nextCursor! });
    expect(two.items[0].id).not.toBe(one.items[0].id);
    const { category } = await root.c.call(E.adminCreateCategory, { body: { slug: `h-${uniq()}`, name: { ar: "مخفي" } } });
    await root.c.call(E.adminUpdateCategory, { params: { id: category.id }, body: { active: false } });
    expect((await root.c.call(E.adminCategories, {})).items.find((c) => c.id === category.id)?.active).toBe(false);
    await fails(sup.c.call(E.adminCategories, {}), 403);
    await fails(root.c.call(E.adminCreateCategory, { body: { slug: `x-${uniq()}`, name: { ar: "x" }, parentId: s.id } }), 404, "category_not_found");
    expect((await api("GET", "/admin/me", { token: sup.token })).body.permissions).toContain("store.view");
  });
  it("العميل: يجدد الجلسة مرة عند 401", async () => {
    const u = await user(); let n = 0;
    const c = createStoreClient({ baseUrl: base, getToken: () => "expired", onUnauthorized: async () => { n++; return u.token; } });
    expect((await c.call(E.shopper, {})).shopper.userId).toBe(u.id);
    expect(n).toBe(1);
  });
});

describe("الهجرات", () => {
  it("الرجوع يرفض حذف بيانات، ثم down وup نظيفان ولا يمسان public", async () => {
    const snap = async () => (await pool.query("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> '__store_migrations' ORDER BY 1, 2")).rows;
    const before = await snap();
    await expect(migrateDown()).rejects.toThrow(/--with-data/);
    expect(await pendingMigrations()).toEqual([]);
    expect(await migrateDown(true)).toBe("0008_social_link");
    expect(await migrateDown(true)).toBe("0007_plans_reminders");
    expect(await migrateDown(true)).toBe("0006_coupons_favorites");
    expect(await migrateDown(true)).toBe("0005_market");
    expect(await migrateDown(true)).toBe("0004_payments_carriers");
    expect(await migrateDown(true)).toBe("0003_places_chat");
    expect(await migrateDown(true)).toBe("0002_orders");
    // التراجع عن الطلبات وحدها يُبقي المتاجر وعزلها
    expect((await pool.query("SELECT to_regclass('store.orders') o, (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'store.stores'::regclass) f")).rows[0]).toEqual({ o: null, f: true });
    expect(await pendingMigrations()).toEqual(["0002_orders", "0003_places_chat", "0004_payments_carriers", "0005_market", "0006_coupons_favorites", "0007_plans_reminders", "0008_social_link"]);
    expect(await migrateDown(true)).toBe("0001_foundation");
    expect((await pool.query("SELECT to_regnamespace('store') s, to_regclass('public.__store_migrations') t")).rows[0]).toEqual({ s: null, t: null });
    expect(await snap()).toEqual(before);
    expect(await pendingMigrations()).toEqual(["0001_foundation", "0002_orders", "0003_places_chat", "0004_payments_carriers", "0005_market", "0006_coupons_favorites", "0007_plans_reminders", "0008_social_link"]);
    expect(await migrateUp()).toEqual(["0001_foundation", "0002_orders", "0003_places_chat", "0004_payments_carriers", "0005_market", "0006_coupons_favorites", "0007_plans_reminders", "0008_social_link"]);
    expect(await migrateUp()).toEqual([]);
    expect([await migrateDown(), await migrateDown(), await migrateDown(), await migrateDown(), await migrateDown(), await migrateDown(), await migrateDown(), await migrateDown()]).toEqual(["0008_social_link", "0007_plans_reminders", "0006_coupons_favorites", "0005_market", "0004_payments_carriers", "0003_places_chat", "0002_orders", "0001_foundation"]); // فارغ: مسموح
    await db.execute(sql`SELECT 1`);
  });
});
