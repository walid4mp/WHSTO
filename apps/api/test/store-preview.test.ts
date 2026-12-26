import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
vi.hoisted(() => { process.env.STORE_ENABLED = "true"; process.env.STORE_WEB_URL = "https://store.example/"; });
import { createStoreClient, endpoints as E } from "@whsto/store-api";
import { db, pool, schema } from "../src/db/index.js";
import { migrateUp } from "../src/store/migrate.js";
import { getApp, makeUser, pngBuffer, readyMedia, uniq } from "./helpers.js";

let base = "";
const cl = (t: string) => createStoreClient({ baseUrl: base, getToken: () => t });
const get = async (path: string) => { const r = await fetch(`${base}/v1/store${path}`); return { status: r.status, type: r.headers.get("content-type"), text: await r.text() }; };
beforeAll(async () => {
  await pool.query("DROP SCHEMA IF EXISTS store CASCADE; DROP TABLE IF EXISTS public.__store_migrations"); await migrateUp();
  const app = await getApp(); await app.listen({ port: 0, host: "127.0.0.1" }); base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
});
afterAll(async () => { await (await getApp()).close(); });

describe("معاينة الروابط", () => {
  it("موقع المتجر وحده يُضاف إلى المواقع المسموحة", async () => {
    const cors = async (origin: string) => (await (await getApp()).inject({ method: "OPTIONS", url: "/v1/store/config", headers: { origin, "access-control-request-method": "GET" } })).headers["access-control-allow-origin"];
    expect([await cors("https://store.example"), await cors("http://localhost:5173"), await cors("https://evil.example")]).toEqual(["https://store.example", "http://localhost:5173", undefined]);
  });
  it("تعرض المنشور فقط، وتهرّب نص البائع، ولا تُفهرس قبل موافقة السوق", async () => {
    const o = await makeUser(), c = cl(o.token), slug = `s-${uniq()}`, s = (await c.call(E.createStore, { body: { slug, name: `دار "ليلى" <b>`, country: "TN", currency: "TND", marketplaceVisible: true } })).store, params = { storeId: s.id };
    const im = await readyMedia(o.token, await pngBuffer(), "x.png", "?purpose=product");
    const p = (await c.call(E.createProduct, { params, body: { title: { ar: "قميص", en: "Shirt" }, description: { ar: "</script><script>alert(1)</script>" }, mediaIds: [im.id], variants: [{ price: 85500, initialStock: 0 }] } })).product;
    for (const x of [`/preview/s/${slug}`, `/preview/p/${p.id}`, "/preview/p/nope", "/preview/s/%3Cx%3E"]) expect((await get(x)).status, x).toBe(404);
    await c.call(E.updateProduct, { params: { ...params, productId: p.id }, body: { status: "active" } }); await c.call(E.setStoreStatus, { params, body: { status: "active" } });

    let r = await get(`/preview/p/${p.id}`); expect(r.status).toBe(200); expect(r.type).toContain("text/html"); expect(r.text).toContain('name="robots" content="noindex"');
    expect(r.text).not.toContain("<script>alert"); expect(r.text).not.toContain("<b>"); expect(r.text).toContain(`<link rel="canonical" href="https://store.example/p/${p.id}">`); expect(r.text).toMatch(/og:image" content="http/);
    const data = JSON.parse(/ld\+json">(.*?)<\/script>/s.exec(r.text)![1]!) as { offers: Array<{ price: string; priceCurrency: string; availability: string }> };
    expect(data.offers[0]).toMatchObject({ price: "85.500", priceCurrency: "TND", availability: "https://schema.org/OutOfStock" });
    expect((await get(`/preview/p/${p.id}?lang=en`)).text).toContain('<html lang="en" dir="ltr">'); expect((await get("/sitemap.xml")).text).not.toContain(p.id);

    const m = await makeUser(); await db.update(schema.users).set({ adminRole: "moderator" }).where(eq(schema.users.id, m.id)); await cl(m.token).call(E.adminReviewMarketplace, { params, body: { decision: "approved", reason: "مقبول" } });
    r = await get(`/preview/s/${slug}`); expect(r.text).not.toContain("noindex"); expect(r.text).not.toContain("<b>");
    const map = await get("/sitemap.xml"); expect(map.type).toContain("xml"); expect(map.text).toContain(`https://store.example/s/${slug}`); expect(map.text).toContain(`https://store.example/p/${p.id}`);

    await cl(m.token).call(E.adminModerateStore, { params, body: { moderation: "suspended", reason: "صور غير مطابقة" } });
    expect((await get(`/preview/p/${p.id}`)).status).toBe(404); expect((await get("/sitemap.xml")).text).not.toContain(p.id);
  });
});
