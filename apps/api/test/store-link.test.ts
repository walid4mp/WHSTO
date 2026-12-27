import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
vi.hoisted(() => { process.env.STORE_ENABLED = "true"; });
import { createStoreClient, endpoints as E, type StoreClient } from "@whsto/store-api";
import { hasShopLink, shopCard, shopLink, shopPrice } from "@whsto/i18n";
import { db, pool, schema } from "../src/db/index.js";
import { signPurpose } from "../src/lib/auth.js";
import { migrateUp } from "../src/store/migrate.js";
import { getApp, makeUser, uniq } from "./helpers.js";

/** الوصل بين WHSTO SOCIAL والمتجر */
let base = "", guest: StoreClient;
const client = (token: string | null) => createStoreClient({ baseUrl: base, getToken: () => token });
const user = async () => { const u = await makeUser(); return { ...u, c: client(u.token) }; };
type U = Awaited<ReturnType<typeof user>>;
const fails = (p: Promise<unknown>, status: number, code?: string) => expect(p).rejects.toMatchObject({ status, ...(code ? { code } : {}) });
const newStore = async (o: U, extra = {}) => { const s = (await o.c.call(E.createStore, { body: { slug: `l-${uniq()}`, name: "متجر الوصل", country: "DZ", currency: "DZD", ...extra } })).store; await o.c.call(E.setStoreStatus, { params: { storeId: s.id }, body: { status: "active" } }); return s; };
const shown = async (id: string) => (await guest.call(E.ownerStores, { params: { userId: id } })).items.map((s) => s.id);
const auth = (path: string, token: string, init: RequestInit = {}) => fetch(`${base}/v1/auth/${path}`, { ...init, headers: { authorization: `Bearer ${token}` } });

beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS store CASCADE; DROP TABLE IF EXISTS public.__store_migrations");
  await migrateUp();
  const app = await getApp(); await app.listen({ port: 0, host: "127.0.0.1" });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`; guest = client(null);
});
afterAll(async () => { await (await getApp()).close(); });

describe("المتجر في الملف الشخصي", () => {
  it("يظهر المنشور فقط، لصاحبه لا لموظفيه، ويوقفه البائع", async () => {
    const o = await user(), staff = await user(), s = await newStore(o), params = { storeId: s.id };
    expect(s.showOnProfile).toBe(true); expect(await shown(o.id)).toEqual([s.id]);
    await o.c.call(E.inviteMember, { params, body: { username: staff.username, role: "manager" } });
    expect(await shown(staff.id)).toEqual([]);
    await o.c.call(E.updateStore, { params, body: { showOnProfile: false } }); expect(await shown(o.id)).toEqual([]);
    await o.c.call(E.updateStore, { params, body: { showOnProfile: true } }); expect(await shown(o.id)).toEqual([s.id]);
    await o.c.call(E.setStoreStatus, { params, body: { status: "paused" } }); expect(await shown(o.id)).toEqual([]);
  });
  it("المسودة لا تظهر حتى لصاحبها، والرد لا يحمل بيانات التواصل", async () => {
    const o = await user(), hidden = await newStore(o, { showOnProfile: false }); expect(await shown(o.id)).toEqual([]);
    const s = (await o.c.call(E.createStore, { body: { slug: `l-${uniq()}`, name: "مسودة", country: "DZ", currency: "DZD" } })).store;
    expect((await o.c.call(E.ownerStores, { params: { userId: o.id } })).items).toEqual([]);
    await o.c.call(E.updateStore, { params: { storeId: hidden.id }, body: { showOnProfile: true } });
    const [x] = (await guest.call(E.ownerStores, { params: { userId: o.id } })).items; expect(x.id).toBe(hidden.id); expect(x.id).not.toBe(s.id);
    expect(Object.keys(x).sort()).toEqual(["id", "logoUrl", "name", "slug"]);
  });
});

describe("الانتقال بالحساب نفسه", () => {
  const open = (code: string, confirm?: boolean) => guest.call(E.openHandoff, { body: { code, confirm } });
  it("يعرض صاحب الرمز، ثم يفتح جلسة مرة واحدة فقط ولو في اللحظة نفسها", async () => {
    const u = await user(), { code } = await u.c.call(E.handoff, {});
    const peek = await open(code); expect(peek).toMatchObject({ user: { username: u.username }, session: null }); expect(Object.keys(peek.user).sort()).toEqual(["displayName", "id", "username"]);
    const both = await Promise.allSettled([open(code, true), open(code, true), open(code, true)]), won = both.filter((x) => x.status === "fulfilled");
    expect(won).toHaveLength(1);
    const s = (won[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof open>>>).value.session!, me = await (await auth("me", s.accessToken)).json() as { user: { id: string } };
    expect(me.user.id).toBe(u.id); await fails(open(code, true), 400, "handoff_expired");
    // جلستان منفصلتان: الخروج من المتجر لا يخرج من WHSTO
    await auth("logout", s.accessToken, { method: "POST" }); expect((await auth("me", s.accessToken)).status).toBe(401); expect((await auth("me", u.token)).status).toBe(200);
  });
  it("يبطل بانتهاء الجلسة التي أصدرته أو إيقاف الحساب، ولا يقبل رمزاً آخر", async () => {
    const a = await user(), x = (await a.c.call(E.handoff, {})).code; await auth("logout", a.token, { method: "POST" }); await fails(open(x), 400, "handoff_expired"); await fails(open(x, true), 400, "handoff_expired");
    const b = await user(), y = (await b.c.call(E.handoff, {})).code; await db.update(schema.users).set({ status: "banned" }).where(eq(schema.users.id, b.id)); await fails(open(y, true), 400, "handoff_expired");
    const c = await user(); await fails(open(c.token, true), 400, "handoff_expired"); await fails(open(await signPurpose(c.id, "mfa"), true), 400, "handoff_expired"); await fails(open(await signPurpose(c.id, "store-handoff"), true), 400, "handoff_expired");
    await fails(guest.call(E.handoff, {}), 401);
    // ورمز الانتقال ليس رمز دخول
    const z = (await c.c.call(E.handoff, {})).code; expect((await auth("me", z)).status).toBe(401);
  });
});

describe("بطاقة المنتج في المنشور", () => {
  const id = "0f8fad5b-d9cb-469f-a165-70867728950e", url = `https://whsto-store.onrender.com/p/${id}`;
  it("تُعرف من رابط متجرنا وحده", () => {
    expect(shopLink(`زيت زيتون\n${url}`)).toEqual({ id, url, text: "زيت زيتون" });
    expect(shopLink(`انظر ${url}?a=1 رائع`)).toEqual({ id, url: `${url}?a=1`, text: `انظر ${url}?a=1 رائع` });
    for (const bad of [`https://evil.example/p/${id}`, `https://whsto-store.onrender.com.evil.example/p/${id}`, `https://evil.example/https://store.whsto.com/p/${id}`, `https://a@store.whsto.com/p/${id}`]) expect(shopLink(bad)).toBeNull();
    expect(shopLink(`http://localhost:4173/p/${id}`)).toBeNull(); expect(shopLink(`http://localhost:4173/p/${id}`, "http://localhost:4173")?.id).toBe(id); expect(hasShopLink("نص عادي")).toBe(false);
  });
  it("تعرض أرخص المتوفر وسعره قبل التخفيض", () => {
    const m = (amount: number) => ({ amount, currency: "DZD" }), p = { id, title: { ar: "زيت" }, images: [], store: { slug: "s", name: "دار" }, variants: [{ price: m(100000), compareAt: null, inStock: false }, { price: m(250000), compareAt: m(300000), inStock: true }] };
    expect(shopCard(p, "fr")).toEqual({ title: "زيت", image: null, store: "دار", out: false, price: shopPrice(m(250000), "fr"), was: shopPrice(m(300000), "fr") }); expect(shopPrice(m(250000), "en")).toMatch(/2,500$/);
  });
  it("عنوان المتجر يصل إلى SOCIAL من الخادم", async () => { expect((await guest.call(E.config, {})).webUrl).toMatch(/^https?:\/\/[^/]+$/); });
});
