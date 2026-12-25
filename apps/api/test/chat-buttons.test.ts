import { afterAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { asc, eq } from "drizzle-orm";
import { api, makeUser, uniq } from "./helpers.js";
import { config } from "../src/config.js";
import { db, schema } from "../src/db/index.js";

/** مزود GIF وهمي محلي بصيغة Giphy: يتحقق أن المفتاح يصل للمزود ولا يصل للمتصفح، وأن الروابط غير المعتمدة تُستبعد */
let lastKey: string | null = null;
const fake = http.createServer((req, res) => {
  const u = new URL(req.url ?? "/", "http://x");
  lastKey = u.searchParams.get("api_key");
  const q = u.searchParams.get("q");
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ data: [
    { id: "g1", title: q ?? "trending", images: { downsized_medium: { url: "https://media1.giphy.com/media/g1/giphy.gif" }, fixed_width_small: { url: "https://media1.giphy.com/media/g1/100w.gif" }, fixed_width: { width: "200", height: "150" } } },
    { id: "evil", title: "x", images: { downsized_medium: { url: "https://evil.example.com/x.gif" }, fixed_width: { width: "200", height: "200" } } },
  ] }));
});
afterAll(() => { fake.close(); config.GIPHY_API_KEY = undefined; config.GIF_API_BASE = undefined; });

async function convPair() {
  const a = await makeUser(), b = await makeUser();
  const c = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
  return { a, b, conv: c.body.conversation.id as string };
}

describe("chat composer: GIF and stickers", () => {
  it("without a GIF key the capability is off and search is unavailable (no fake button)", async () => {
    config.GIPHY_API_KEY = undefined; config.TENOR_API_KEY = undefined;
    const u = await makeUser();
    expect((await api("GET", "/chat/capabilities", { token: u.token })).body).toEqual({ gif: false, gifProvider: null });
    const s = await api("GET", "/gifs/search", { token: u.token, query: { q: "cat" } });
    expect(s.status).toBe(503);
    expect(s.body.error.code).toBe("gif_unavailable");
    expect((await api("GET", "/chat/capabilities")).status).toBe(401);
  });

  it("with a key: search goes through the server, filters foreign links, and the GIF can be sent", async () => {
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    config.GIF_API_BASE = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    config.GIPHY_API_KEY = "test-key-not-real";
    const { a, conv } = await convPair();
    expect((await api("GET", "/chat/capabilities", { token: a.token })).body).toEqual({ gif: true, gifProvider: "giphy" });
    const s = await api("GET", "/gifs/search", { token: a.token, query: { q: "قط" } });
    expect(s.status).toBe(200);
    expect(lastKey).toBe("test-key-not-real");
    expect(JSON.stringify(s.body)).not.toContain("test-key-not-real");
    expect(s.body.items).toHaveLength(1);
    expect(s.body.items[0]).toMatchObject({ id: "g1", url: "https://media1.giphy.com/media/g1/giphy.gif", title: "قط" });
    const trending = await api("GET", "/gifs/search", { token: a.token });
    expect(trending.body.items[0].title).toBe("trending");
    const m = await api("POST", `/conversations/${conv}/messages`, { token: a.token, body: { kind: "gif", gifUrl: s.body.items[0].url, clientId: uniq() } });
    expect(m.status).toBe(200);
    expect(m.body.message.meta.gifUrl).toBe(s.body.items[0].url);
    // رابط من خارج المزودين المعتمدين مرفوض
    expect((await api("POST", `/conversations/${conv}/messages`, { token: a.token, body: { kind: "gif", gifUrl: "https://evil.example.com/x.gif" } })).status).toBe(400);
  });

  it("sticker picker lists available packs with their stickers; sending a sticker works and is recorded as recent", async () => {
    const { a, b, conv } = await convPair();
    const r = await api("GET", "/me/stickers", { token: a.token });
    expect(r.status).toBe(200);
    const pack = r.body.packs.find((p: { stickers: unknown[] }) => p.stickers.length > 0);
    if (!pack) {
      // قاعدة اختبار دون حزمة أساسية: ننشئ حزمة مجانية منشورة
      const [p] = await db.insert(schema.stickerPacks).values({ name: "QA", slug: `qa-${uniq()}`, status: "published", priceCoins: 0, isPremium: false } as typeof schema.stickerPacks.$inferInsert).returning();
      await db.insert(schema.stickers).values({ packId: p.id, url: "/assets/stickers/basics/wave.svg", position: 0 });
    }
    const r2 = await api("GET", "/me/stickers", { token: a.token });
    const pk = r2.body.packs.find((p: { stickers: unknown[] }) => p.stickers.length > 0);
    expect(pk).toBeTruthy();
    const st = pk.stickers[0];
    const [first] = await db.select().from(schema.stickers).where(eq(schema.stickers.packId, pk.id)).orderBy(asc(schema.stickers.position)).limit(1);
    expect(st.id).toBe(first.id);
    const m = await api("POST", `/conversations/${conv}/messages`, { token: a.token, body: { kind: "sticker", stickerId: st.id, clientId: uniq() } });
    expect(m.status).toBe(200);
    const list = await api("GET", `/conversations/${conv}/messages`, { token: b.token });
    expect(list.body.items.find((x: { id: string }) => x.id === m.body.message.id)?.sticker?.url).toBe(st.url);
    const after = await api("GET", "/me/stickers", { token: a.token });
    expect(after.body.recent.map((s: { id: string }) => s.id)).toContain(st.id);
  });
});
