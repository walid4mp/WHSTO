import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
vi.hoisted(() => { process.env.STORE_ENABLED = "true"; });
import { createStoreClient, endpoints as E, ratesFor, type StoreClient } from "@whsto/store-api";
import { communeOf, distanceKm, isZone, nearestCommune, wilayaOf, wilayas } from "@whsto/store-api/dz";
import { db, pool, schema, type Tx } from "../src/db/index.js";
import { enterStore, withoutContext, withPlatform, withUser } from "../src/store/context.js";
import { eraseStoreAccount } from "../src/store/account.js";
import { migrateUp } from "../src/store/migrate.js";
import * as T from "../src/store/schema.js";
import { getApp, makeUser, uniq } from "./helpers.js";

type User = Awaited<ReturnType<typeof makeUser>> & { c: StoreClient };
let base = "";
const client = (token: string | null) => createStoreClient({ baseUrl: base, getToken: () => token });
const user = async (): Promise<User> => { const u = await makeUser(); return { ...u, c: client(u.token) }; };
const fails = (p: Promise<unknown>, status: number, code?: string) => expect(p).rejects.toMatchObject({ status, ...(code ? { code } : {}) });
const dbError = async (p: Promise<unknown>, re: RegExp) => { const e = await p.then(() => null, (x) => x); expect(String(e?.cause?.message ?? e?.message)).toMatch(re); };
const ALGER = 16, BAB_EZZOUAR = 1621, HYDRA = communeByName(16, "Hydra"), ORAN = 3101;
function communeByName(w: number, fr: string) { return wilayaOf(w)!.communes.find((c) => c.fr === fr)!.code; }

async function shop(over: { name?: string; commune?: number; listed?: boolean } = {}) {
  const o = await user(), s = (await o.c.call(E.createStore, { body: { slug: `g-${uniq()}`, name: over.name ?? "متجر الحي", country: "DZ", currency: "DZD", marketplaceVisible: true } })).store, params = { storeId: s.id };
  const p = (await o.c.call(E.createProduct, { params, body: { title: { ar: `منتج ${over.name ?? ""}`.trim() }, variants: [{ price: 100000, initialStock: 5 }] } })).product;
  if (over.commune) await o.c.call(E.updateStore, { params, body: { location: { commune: over.commune } } });
  await o.c.call(E.setStoreStatus, { params, body: { status: "active" } });
  await o.c.call(E.updateProduct, { params: { ...params, productId: p.id }, body: { status: "active" } });
  if (over.listed) await withPlatform(o.id, ({ tx }) => tx.update(T.stores).set({ marketplaceStatus: "approved" }).where(eq(T.stores.id, s.id)));
  return { o, s, p, v: p.variants[0].id, params };
}
const addr = (commune: number) => ({ recipient: "سارة", phone: "+213555000111", country: "DZ", commune, line1: "شارع 1" });

beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS store CASCADE; DROP TABLE IF EXISTS public.__store_migrations");
  await migrateUp();
  const app = await getApp();
  await app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
afterAll(async () => { await (await getApp()).close(); });

describe("بلديات الجزائر", () => {
  it("69 ولاية و1541 بلدية برموز وأسماء فريدة ومراكز داخل البلد", () => {
    const all = wilayas().flatMap((w) => w.communes);
    expect([wilayas().map((w) => w.code), all.length, new Set(all.map((c) => c.code)).size]).toEqual([Array.from({ length: 69 }, (_, i) => i + 1), 1541, 1541]);
    for (const c of all) expect(c.code > 100 && /[ء-ي]/.test(c.ar) && !!c.fr && c.lat > 18.9 && c.lat < 37.2 && c.lng > -8.7 && c.lng < 12).toBe(true);
    for (const w of wilayas()) expect(new Set(w.communes.map((c) => c.ar)).size).toBe(w.communes.length); // لا اسمان متطابقان في القائمة نفسها
    expect([isZone(16), isZone(70), isZone(BAB_EZZOUAR), isZone(9999)]).toEqual([true, false, true, false]);
  });
  it("الموقع يعطي أقرب بلدية، وخارج الجزائر لا شيء", () => {
    expect(nearestCommune({ lat: 36.7206, lng: 3.1853 })?.code).toBe(BAB_EZZOUAR);
    expect(wilayaOf(nearestCommune({ lat: 35.697, lng: -0.633 })!.wilaya)?.fr).toBe("Oran");
    expect([nearestCommune({ lat: 48.85, lng: 2.35 }), nearestCommune({ lat: NaN, lng: 3 })]).toEqual([null, null]);
    expect(Math.round(distanceKm({ lat: 36.7538, lng: 3.0588 }, { lat: 35.6971, lng: -0.6308 }))).toBeGreaterThan(330);
  });
});

describe("مناطق البيع", () => {
  it("الأدق يفوز ضمن نوعه: بلدية ثم ولاية ثم البلد، وما لم يُذكر لا يُباع فيه", () => {
    const r = (id: string, countries: string[], zones: number[] = [], kind: "home" | "desk" = "home") => ({ id, countries, zones, kind });
    const all = [r("كل", []), r("بلد", ["DZ"]), r("ولاية", ["DZ"], [16]), r("بلدية", ["DZ"], [BAB_EZZOUAR]), r("مكتب", ["DZ"], [], "desk")], at = (commune?: number, wilaya?: number, country = "DZ", list = all) => ratesFor(list, { country, commune, wilaya }).map((x) => x.id);
    expect(at(BAB_EZZOUAR, 16)).toEqual(["بلدية", "مكتب"]);
    expect(at(HYDRA, 16)).toEqual(["ولاية", "مكتب"]);
    expect(at(ORAN, 31)).toEqual(["بلد", "مكتب"]);
    expect(at(undefined, undefined, "FR")).toEqual(["كل"]);
    expect(at(ORAN, 31, "DZ", all.slice(2, 4))).toEqual([]);
  });
  it("البائع يختار المناطق، والسلة والشراء يلتزمان بها، والزبون لا يكتب المدينة", async () => {
    const x = await shop(), u = await user(), mk = (body: object) => x.o.c.call(E.createRate, { params: x.params, body: { name: "ط", countries: ["DZ"], price: 0, ...body } as never });
    const alger = (await mk({ name: "العاصمة", zones: [ALGER, BAB_EZZOUAR, ALGER], price: 30000 })).rate;
    expect(alger).toMatchObject({ zones: [ALGER], kind: "home" }); // البلدية داخل ولايتها لا تتكرر
    await fails(mk({ zones: [70] }), 400, "unknown_commune"); await fails(mk({ zones: [16], countries: ["FR"] }), 400); await fails(mk({ zones: [16], countries: [] }), 400);
    await u.c.call(E.addToCart, { body: { variantId: x.v } });
    const rates = async (commune?: number) => (await u.c.call(E.cart, { query: { country: "DZ", commune } })).cart.stores[0].rates!.map((r) => r.name);
    expect([await rates(BAB_EZZOUAR), await rates(ORAN), await rates()]).toEqual([["العاصمة"], [], []]);
    await fails(u.c.call(E.cart, { query: { country: "DZ", commune: 9999 } }), 400, "unknown_commune");
    await fails(u.c.call(E.createAddress, { body: { ...addr(ORAN), commune: undefined, city: "وهران" } }), 400); await fails(u.c.call(E.createAddress, { body: addr(9998) }), 400, "unknown_commune");
    const near = (await u.c.call(E.createAddress, { body: { ...addr(BAB_EZZOUAR), region: "مكتوب يدوياً" } })).address, far = (await u.c.call(E.createAddress, { body: addr(ORAN) })).address;
    expect([near.city, near.region, near.commune, far.city]).toEqual(["باب الزوار", "الجزائر", BAB_EZZOUAR, "وهران"]);
    expect((await u.c.call(E.createAddress, { body: { ...addr(1), country: "FR", commune: null, city: "Paris" } })).address).toMatchObject({ city: "Paris", commune: null });
    const pay = (addressId: string) => u.c.call(E.checkout, { body: { checkoutId: crypto.randomUUID(), addressId, stores: [{ storeId: x.s.id, rateId: alger.id, total: 130000 }] } });
    await fails(pay(far.id), 409, "cart_changed"); // خارج منطقة البيع
    const id = (await pay(near.id)).orders[0].id;
    expect((await u.c.call(E.order, { params: { id } })).order).toMatchObject({ address: { city: "باب الزوار", region: "الجزائر", commune: BAB_EZZOUAR }, shipping: { name: "العاصمة", kind: "home" } });
    expect((await x.o.c.call(E.merchantOrders, { params: x.params, query: { q: "الجزائر" } })).items).toHaveLength(1);
    // الزائر يعرف أين يصل المتجر قبل الشراء
    const pub = await client(null).call(E.storeBySlug, { params: { slug: x.s.slug } });
    expect([pub.products, pub.delivery.map((r) => r.zones), (await client(null).call(E.product, { params: { id: x.p.id } })).delivery.length]).toEqual([1, [[ALGER]], 1]);
  });
  it("الاستلام من المحل يحتاج موقعاً", async () => {
    const x = await shop(), body = { name: "من المحل", kind: "pickup" as const, countries: ["DZ"], price: 0 };
    await fails(x.o.c.call(E.createRate, { params: x.params, body }), 409, "location_required");
    await x.o.c.call(E.updateStore, { params: x.params, body: { location: { commune: ORAN } } });
    expect((await x.o.c.call(E.createRate, { params: x.params, body })).rate.kind).toBe("pickup");
  });
});

describe("موقع المتجر والقريب مني", () => {
  it("مكان محدد أو مركز البلدية، ويُحذف متى شاء البائع", async () => {
    const x = await shop(), put = async (location: unknown, more = {}) => (await x.o.c.call(E.updateStore, { params: x.params, body: { location, ...more } as never })).store.location;
    expect(await put({ commune: HYDRA })).toMatchObject({ commune: HYDRA, lat: communeOf(HYDRA)!.lat, exact: false, note: null });
    expect(await put({ lat: 36.7207, lng: 3.1854, note: "قرب المحطة" })).toEqual({ commune: BAB_EZZOUAR, lat: 36.7207, lng: 3.1854, exact: true, note: "قرب المحطة" }); // البلدية من الإحداثيات
    expect((await client(null).call(E.storeBySlug, { params: { slug: x.s.slug } })).store.location?.exact).toBe(true);
    await fails(put({ commune: 9999 }), 400, "unknown_commune"); await fails(put({ lat: 36 }), 400); await fails(put({}), 400); await fails(put({ commune: HYDRA }, { country: "FR" }), 400, "unknown_commune");
    expect((await x.o.c.call(E.updateStore, { params: x.params, body: { country: "TN" } })).store.location).toBeNull(); // بلدية قديمة في بلد جديد
    expect(await put(null)).toBeNull();
  });
  it("الأقرب أولاً للمتاجر والمنتجات، بترقيم صحيح، دون من لم يحدد موقعه", async () => {
    const tag = `قرب${uniq()}`, far = await shop({ name: `${tag} وهران`, commune: ORAN, listed: true }), near = await shop({ name: `${tag} هيدرا`, commune: HYDRA, listed: true }), none = await shop({ name: `${tag} بلا`, listed: true });
    await shop({ name: `${tag} مخفي`, commune: HYDRA }); // لم توافق عليه الإدارة
    const v = client(null), at = { lat: 36.72, lng: 3.18, q: tag };
    const s1 = await v.call(E.marketplaceStores, { query: { ...at, limit: 1 } }), s2 = await v.call(E.marketplaceStores, { query: { ...at, limit: 1, cursor: s1.nextCursor! } });
    expect([s1.items[0].id, s2.items[0].id, s2.nextCursor]).toEqual([near.s.id, far.s.id, null]);
    const p1 = await v.call(E.marketplaceProducts, { query: { ...at, limit: 1 } }), p2 = await v.call(E.marketplaceProducts, { query: { ...at, limit: 1, cursor: p1.nextCursor! } });
    expect([p1.items[0].id, p1.items[0].store.location?.commune, p2.items[0].id, p2.nextCursor]).toEqual([near.p.id, HYDRA, far.p.id, null]);
    expect((await v.call(E.marketplaceStores, { query: { q: tag } })).items.map((s) => s.id)).toContain(none.s.id); // يظهر في القائمة العادية
    await fails(v.call(E.marketplaceStores, { query: { lat: 36 } }), 400); await fails(v.call(E.marketplaceStores, { query: { ...at, lat: 95 } }), 400); await fails(v.call(E.marketplaceStores, { query: { ...at, cursor: "zzz" } }), 400, "invalid_cursor");
  });
});

describe("المحادثة", () => {
  const say = (u: User, storeId: string, body: string, productId?: string) => u.c.call(E.sendChat, { params: { storeId }, body: { body, productId } });
  it("من سؤال الزبون إلى رد البائع: قراءة وعدّاد وإشعار واحد لكل دفعة", async () => {
    const x = await shop(), u = await user(), ps = { storeId: x.s.id };
    expect(await u.c.call(E.chat, { params: ps })).toMatchObject({ chat: null, items: [], store: { name: x.s.name } });
    await say(u, x.s.id, "هل المقاس متوفر؟", x.p.id); await say(u, x.s.id, "  وبكم التوصيل؟ ");
    const box = await x.o.c.call(E.merchantChats, { params: x.params }), chatId = box.items[0].id, pc = { ...x.params, chatId };
    expect([box.unread, box.items.length, box.items[0].unread, box.items[0].last.text]).toEqual([1, 1, true, "وبكم التوصيل؟"]);
    const seen = await x.o.c.call(E.merchantChat, { params: pc });
    expect(seen.items.map((m) => [m.by, m.body, m.product?.id ?? null])).toEqual([["customer", "وبكم التوصيل؟", null], ["customer", "هل المقاس متوفر؟", x.p.id]]);
    const notes = async (w: User, type: string) => (await w.c.call(E.notifications, {})).items.filter((n) => n.type === type).length;
    expect(await notes(x.o, "chat_new")).toBe(1);
    await x.o.c.call(E.readMerchantChat, { params: pc });
    expect([(await x.o.c.call(E.merchantChats, { params: x.params })).unread, (await u.c.call(E.chat, { params: ps })).chat!.seenAt !== null]).toEqual([0, true]);
    await x.o.c.call(E.replyChat, { params: pc, body: { body: "نعم، متوفر" } });
    expect([(await u.c.call(E.chatUnread, {})).count, await notes(u, "chat_reply"), (await u.c.call(E.chats, {})).items[0].unread]).toEqual([1, 0, true]); // كان في المحادثة قبل لحظات: شارة بلا إشعار
    await u.c.call(E.readChat, { params: ps });
    expect((await u.c.call(E.chatUnread, {})).count).toBe(0);
    // لا يظهر للزبون أي موظف رد عليه
    expect(JSON.stringify(await u.c.call(E.chat, { params: ps }))).not.toContain(x.o.id);
    const first = await u.c.call(E.chat, { params: ps, query: { limit: 2 } }), rest = await u.c.call(E.chat, { params: ps, query: { limit: 2, cursor: first.nextCursor! } });
    expect([...first.items, ...rest.items].map((m) => m.body)).toEqual(["نعم، متوفر", "وبكم التوصيل؟", "هل المقاس متوفر؟"]);
  });
  it("رسالتان متزامنتان أولَيان تفتحان محادثة واحدة", async () => {
    const x = await shop(), u = await user();
    await Promise.all([1, 2, 3].map((i) => say(u, x.s.id, `م${i}`)));
    const c = await u.c.call(E.chat, { params: { storeId: x.s.id } });
    expect([c.items.length, (await x.o.c.call(E.merchantChats, { params: x.params })).items.length, new Set(c.items.map((m) => m.createdAt)).size]).toEqual([3, 1, 3]);
  });
  it("العزل والحدود: طرفا المحادثة وحدهما، والحظر، ومنتج متجر آخر", async () => {
    const x = await shop(), y = await shop(), u = await user(), z = await user();
    await say(u, x.s.id, "رسالة خاصة");
    const chatId = (await x.o.c.call(E.merchantChats, { params: x.params })).items[0].id;
    await fails(y.o.c.call(E.merchantChat, { params: { ...y.params, chatId } }), 404, "chat_not_found"); await fails(z.c.call(E.merchantChat, { params: { ...x.params, chatId } }), 404, "store_not_found");
    expect((await z.c.call(E.chat, { params: { storeId: x.s.id } })).items).toEqual([]);
    await fails(say(x.o, x.s.id, "أنا المالك"), 403, "own_store"); await fails(say(u, x.s.id, "x", y.p.id), 404, "product_not_found"); await fails(say(u, x.s.id, "   "), 400); await fails(say(u, crypto.randomUUID(), "x"), 404, "store_not_found");
    // المحلل بلا صلاحية الطلبات لا يقرأ المحادثات
    const an = await user(); await x.o.c.call(E.inviteMember, { params: x.params, body: { username: (await db.select().from(schema.users).where(eq(schema.users.id, an.id)))[0].username, role: "analyst" } }); await an.c.call(E.acceptInvite, { params: x.params });
    await fails(an.c.call(E.merchantChats, { params: x.params }), 403);
    const rows = <R>(f: (tx: Tx) => Promise<R>, id = z.id, store?: string) => withUser(id, async ({ tx }) => { if (store) await enterStore(tx, store); return f(tx); });
    const own = (tx: Tx) => tx.select().from(T.chatMessages).where(eq(T.chatMessages.chatId, chatId));
    expect([(await rows(own)).length, (await rows(own, y.o.id, y.s.id)).length, (await withoutContext(own)).length, (await withPlatform(z.id, ({ tx }) => own(tx))).length, (await rows(own, u.id)).length]).toEqual([0, 0, 0, 0, 1]);
    // لا ينتحل أحد صفة الآخر، ولا تُعدَّل رسالة، ولا يفك الزبون حظره
    const m = { storeId: x.s.id, chatId, body: "مزور" };
    await dbError(rows((tx) => tx.insert(T.chatMessages).values({ ...m, by: "seller", actorId: u.id }), u.id), /row-level security/);
    await dbError(rows((tx) => tx.insert(T.chatMessages).values({ ...m, by: "customer", actorId: x.o.id }), x.o.id, x.s.id), /row-level security/);
    await dbError(rows((tx) => tx.insert(T.chatMessages).values({ ...m, by: "customer", actorId: z.id }), z.id), /row-level security/);
    await dbError(pool.query(`UPDATE store.chat_messages SET body = 'x' WHERE chat_id = '${chatId}'`), /append-only/);
    expect((await x.o.c.call(E.blockChat, { params: { ...x.params, chatId }, body: { blocked: true } })).chat.blocked).toBe(true);
    await fails(say(u, x.s.id, "مرة أخرى"), 403, "chat_blocked");
    await dbError(rows((tx) => tx.update(T.chats).set({ blocked: false }).where(eq(T.chats.id, chatId)), u.id), /only the seller/);
    await x.o.c.call(E.blockChat, { params: { ...x.params, chatId }, body: { blocked: false } }); await say(u, x.s.id, "شكراً");
  });
  it("متجر أُوقف: محادثته تبقى لصاحبها، ولا تبدأ جديدة. وحذف الحساب يمحوها", async () => {
    const x = await shop(), u = await user(), z = await user(), ps = { storeId: x.s.id };
    await say(u, x.s.id, "سؤال"); await x.o.c.call(E.setStoreStatus, { params: x.params, body: { status: "paused" } });
    expect((await u.c.call(E.chat, { params: ps })).items).toHaveLength(1); expect((await u.c.call(E.chats, {})).items[0].store.name).toBe(x.s.name);
    await say(u, x.s.id, "أين طلبي؟"); await fails(say(z, x.s.id, "جديد"), 404, "store_not_found");
    await db.transaction((tx) => eraseStoreAccount(tx, u.id));
    expect((await x.o.c.call(E.merchantChats, { params: x.params })).items).toEqual([]);
    expect((await pool.query("SELECT count(*)::int n FROM store.chat_messages WHERE store_id = $1", [x.s.id])).rows[0].n).toBe(0);
  });
});
