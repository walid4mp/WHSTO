import { describe, expect, it } from "vitest";
import { api, getApp, makeUser, uniq } from "./helpers.js";
import { officialWebLink, webUrl } from "../src/lib/site.js";

const SITE = "https://www.whsto.com/WHSTO.SOCIAL";

describe("روابط النطاق الرسمي", () => {
  it("webUrl يبني روابط تحت ‎/WHSTO.SOCIAL‎", () => {
    expect(webUrl("/post/1")).toBe(`${SITE}/post/1`);
    expect(webUrl("u/x")).toBe(`${SITE}/u/x`);
  });

  it("الروابط القديمة دون ‎/WHSTO.SOCIAL‎ تُصحَّح، والباقي يبقى كما هو", () => {
    expect(officialWebLink("https://www.whsto.com/wallet")).toBe(`${SITE}/wallet`);
    expect(officialWebLink("https://whsto.com/wallet?x=1#top")).toBe(`${SITE}/wallet?x=1#top`);
    for (const same of [`${SITE}/wallet`, "https://www.whsto.com/whsto.social/wallet", "https://www.whsto.com/", "https://pay.example.com/wallet", "http://www.whsto.com/wallet", "not a url"]) {
      expect(officialWebLink(same)).toBe(same);
    }
  });

  it("رابط مشاركة المنشور يفتح صفحة المنشور (/post) على النطاق الرسمي", async () => {
    const u = await makeUser();
    const p = await api("POST", "/posts", { token: u.token, body: { type: "text", body: "رابط رسمي" } });
    const r = await api("POST", `/posts/${p.body.post.id}/share`, { token: u.token });
    expect(r.body.url).toBe(`${SITE}/post/${p.body.post.id}`);
  });

  it("رابط دعوة المجتمع على النطاق الرسمي", async () => {
    const u = await makeUser();
    const c = await api("POST", "/communities", { token: u.token, body: { name: "روابط", slug: `l${uniq()}`.slice(0, 20), template: "study" } });
    const inv = await api("POST", `/communities/${c.body.community.id}/invites`, { token: u.token, body: { maxUses: 1 } });
    expect(inv.body.invite.url).toBe(`${SITE}/invite/${inv.body.invite.code}`);
  });

  it("رابط الشحن من الويب صحيح حتى لو كان المخزّن رابطاً قديماً", async () => {
    const r = await api("GET", "/wallet/config");
    if (r.body.webRechargeUrl) expect(r.body.webRechargeUrl.startsWith(`${SITE}/`)).toBe(true);
  });

  it("فحص الخدمات يتضمن قاعدة البيانات", async () => {
    const r = await (await getApp()).inject({ method: "GET", url: "/health/services" });
    expect(r.json().db).toMatchObject({ ok: true });
  });
});
