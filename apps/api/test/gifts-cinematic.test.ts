import { describe, it, expect } from "vitest";
import fs from "node:fs";
import zlib from "node:zlib";
import { eq } from "drizzle-orm";
import { api, makeUser, getApp, pngBuffer, fixture } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { seedGifts } from "../src/db/catalog.js";
import { applyTx } from "../src/lib/wallet.js";

const staticFile = (rel: string) => fs.readFileSync(new URL(`../static/${rel}`, import.meta.url));

async function withRole(role: string) {
  const u = await makeUser();
  await db.update(schema.users).set({ adminRole: role as "admin" }).where(eq(schema.users.id, u.id));
  return u;
}
/** يشحن الرصيد عبر دفتر الحركات (لا كتابة مباشرة) حتى تبقى المطابقة المالية سليمة */
async function coins(uid: string, n: number) {
  await db.transaction((tx) => applyTx(tx, { userId: uid, currency: "coins", amount: n, type: "admin_adjust", note: "test" }));
}
async function gift(price: number, extra: Partial<typeof schema.gifts.$inferInsert> = {}) {
  const [g] = await db.insert(schema.gifts).values({ slug: `fx_${Math.random().toString(36).slice(2, 9)}`, name: { ar: "مجرة", en: "Galaxy", fr: "Galaxie" }, category: "premium", priceCoins: price, diamondsValue: Math.floor(price / 2), iconUrl: "/static/gifts/icons/whsto-galaxy.webp", animationUrl: "/static/gifts/fx/whsto-galaxy.svga", animFormat: "svga", fullscreen: true, ...extra }).returning();
  return g;
}
async function mutual(a: { id: string; token: string }, b: { id: string; token: string }) {
  await api("POST", `/users/${b.id}/follow`, { token: a.token });
  await api("POST", `/users/${a.id}/follow`, { token: b.token });
}
async function uploadAsset(token: string, kind: string, buf: Buffer, filename = "f.bin") {
  const a = await getApp();
  const boundary = "----whsto" + Math.random().toString(16).slice(2);
  const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`), buf, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  const res = await a.inject({ method: "POST", url: `/v1/admin/gifts/assets?kind=${kind}`, headers: { authorization: `Bearer ${token}`, "content-type": `multipart/form-data; boundary=${boundary}` }, payload });
  return { status: res.statusCode, body: res.json() };
}

describe("الهدايا السينمائية: الأصول والكتالوج", () => {
  it("ملفات SVGA والأيقونات المدمجة تُخدم من الخادم بنوع وتخزين مؤقت صحيحين", async () => {
    const a = await getApp();
    const r = await a.inject({ method: "GET", url: "/static/gifts/fx/whsto-legend.svga" });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toContain("application/octet-stream");
    expect(String(r.headers["cache-control"])).toContain("max-age=604800");
    expect(r.rawPayload.length).toBe(staticFile("gifts/fx/whsto-legend.svga").length);
    const i = await a.inject({ method: "GET", url: "/static/gifts/icons/whsto-royal.webp" });
    expect(i.statusCode).toBe(200);
    expect(i.headers["content-type"]).toContain("image/webp");
    expect((await a.inject({ method: "GET", url: "/static/../package.json" })).statusCode).toBe(404);
  });

  it("البذر يضيف 22 هدية SVGA: الأصلية مفعّلة، وأصول voltkit معطّلة حتى تأكيد الترخيص", async () => {
    await seedGifts();
    await seedGifts(); // لا تكرار
    const rows = await db.select().from(schema.gifts).where(eq(schema.gifts.animFormat, "svga"));
    const bySlug = new Map(rows.map((g) => [g.slug, g]));
    for (const s of ["whsto-galaxy", "whsto-royal", "whsto-legend"]) {
      expect(bySlug.get(s)?.active).toBe(true);
      expect(bySlug.get(s)?.fullscreen).toBe(true);
      expect(fs.existsSync(new URL(`../static${bySlug.get(s)!.animationUrl!.replace("/static", "")}`, import.meta.url))).toBe(true);
    }
    expect(bySlug.get("whsto-legend")!.priceCoins).toBeGreaterThan(bySlug.get("whsto-royal")!.priceCoins);
    const vk = rows.filter((g) => g.slug.startsWith("vk-"));
    expect(vk).toHaveLength(19);
    expect(vk.every((g) => !g.active && g.source === "voltkit" && g.licenseNote)).toBe(true);
    const list = await api("GET", "/gifts");
    const legend = list.body.items.find((g: any) => g.slug === "whsto-legend");
    expect(legend).toMatchObject({ animFormat: "svga", fullscreen: true, rarity: "mythic" });
    expect(legend.licenseNote).toBeUndefined();
    expect(legend.diamondsValue).toBeUndefined();
    expect(list.body.items.some((g: any) => g.slug.startsWith("vk-"))).toBe(false);
  });
});

describe("الهدايا السينمائية: الإرسال في كل الأقسام", () => {
  it("هدية في محادثة خاصة: خصم مرة واحدة، رسالة هدية واحدة للطرفين، ونقاط خبرة للمستلم", async () => {
    const a = await makeUser(), b = await makeUser();
    await mutual(a, b);
    await coins(a.id, 20000);
    const g = await gift(6999);
    const cid = (await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } })).body.conversation.id;
    const body = { giftId: g.id, receiverId: b.id, conversationId: cid, quantity: 1, idempotencyKey: "dm-gift-0001" };
    const s1 = await api("POST", "/gifts/send", { token: a.token, body });
    expect(s1.status).toBe(200);
    expect(s1.body.balance).toBe(20000 - 6999);
    const s2 = await api("POST", "/gifts/send", { token: a.token, body });
    expect(s2.body.replay).toBe(true);
    expect(s2.body.balance).toBe(20000 - 6999);
    const msgs = await api("GET", `/conversations/${cid}/messages`, { token: b.token });
    const giftMsgs = msgs.body.items.filter((m: any) => m.kind === "gift");
    expect(giftMsgs).toHaveLength(1);
    expect(giftMsgs[0].meta).toMatchObject({ quantity: 1, coins: 6999, receiverId: b.id, gift: { animFormat: "svga", fullscreen: true, animationUrl: "/static/gifts/fx/whsto-galaxy.svga" } });
    expect(giftMsgs[0].sender?.id ?? giftMsgs[0].senderId).toBe(a.id);
    const wb = await api("GET", "/wallet", { token: b.token });
    expect(wb.body.wallet.diamonds).toBe(Math.floor(6999 / 2));
    const xp = await db.select().from(schema.xpEvents).where(eq(schema.xpEvents.userId, b.id));
    expect(xp.some((e) => e.reason === "gift_received")).toBe(true);
  });

  it("لا يمكن الإهداء داخل محادثة لست عضواً فيها، ولا لمستلم ليس فيها", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await mutual(a, b); await mutual(a, c);
    await coins(c.id, 1000); await coins(a.id, 1000);
    const g = await gift(10);
    const cid = (await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } })).body.conversation.id;
    const r1 = await api("POST", "/gifts/send", { token: c.token, body: { giftId: g.id, receiverId: b.id, conversationId: cid, idempotencyKey: "dm-out-0001" } });
    expect(r1.status).toBe(403);
    expect(r1.body.error.code).toBe("not_a_member");
    const r2 = await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: c.id, conversationId: cid, idempotencyKey: "dm-out-0002" } });
    expect(r2.body.error.code).toBe("receiver_not_in_conversation");
    expect((await api("GET", "/wallet", { token: c.token })).body.wallet.coins).toBe(1000);
    expect((await api("GET", "/wallet", { token: a.token })).body.wallet.coins).toBe(1000);
  });

  it("هدية على منشور: لصاحب المنشور فقط، والمنشور يجب أن يكون مرئياً للمرسل", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await coins(a.id, 1000);
    const g = await gift(25, { animFormat: "none", animationUrl: null, fullscreen: false });
    const p = await api("POST", "/posts", { token: b.token, body: { type: "text", body: "منشور عام", visibility: "public" } });
    expect(p.status).toBe(200);
    const pid = p.body.post.id;
    const wrong = await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: c.id, postId: pid, idempotencyKey: "post-gift-bad" } });
    expect(wrong.body.error.code).toBe("invalid_post");
    // صاحب المنشور ليس مبدعاً: لا هدايا على منشوراته ولا خصم
    const notCreator = await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: b.id, postId: pid, idempotencyKey: "post-gift-nocr" } });
    expect(notCreator.body.error.code).toBe("receiver_not_creator");
    expect((await api("GET", `/posts/${pid}`, { token: a.token })).body.post.giftable).toBe(false);
    await db.insert(schema.creatorProfiles).values({ userId: b.id, status: "active" });
    expect((await api("GET", `/posts/${pid}`, { token: a.token })).body.post.giftable).toBe(true);
    const ok = await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: b.id, postId: pid, idempotencyKey: "post-gift-ok01" } });
    expect(ok.status).toBe(200);
    expect(ok.body.balance).toBe(975);
    const priv = await api("POST", "/posts", { token: b.token, body: { type: "text", body: "خاص", visibility: "private" } });
    const hidden = await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: b.id, postId: priv.body.post.id, idempotencyKey: "post-gift-priv" } });
    expect(hidden.body.error.code).toBe("invalid_post");
    expect((await api("GET", "/wallet", { token: a.token })).body.wallet.coins).toBe(975);
  });

  it("إرسال متزامن بنفس المفتاح لا يخصم مرتين", async () => {
    const a = await makeUser(), b = await makeUser();
    await coins(a.id, 100000);
    const g = await gift(29999);
    const rs = await Promise.all(Array.from({ length: 6 }, () => api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: b.id, idempotencyKey: "same-key-race1" } })));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect((await api("GET", "/wallet", { token: a.token })).body.wallet.coins).toBe(100000 - 29999);
    const txs = await db.select().from(schema.giftTransactions).where(eq(schema.giftTransactions.senderId, a.id));
    expect(txs).toHaveLength(1);
  });

  it("هدية مؤرشفة أو معطلة لا تُرسل، والرصيد غير الكافي يُرفض", async () => {
    const a = await makeUser(), b = await makeUser();
    await coins(a.id, 50);
    const arch = await gift(10, { archivedAt: new Date() });
    const off = await gift(10, { active: false });
    const big = await gift(9999);
    for (const [g, k] of [[arch, "arch-gift-01"], [off, "off-gift-001"]] as const) {
      const r = await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: b.id, idempotencyKey: k } });
      expect(r.status).toBe(404);
    }
    const poor = await api("POST", "/gifts/send", { token: a.token, body: { giftId: big.id, receiverId: b.id, idempotencyKey: "poor-gift-01" } });
    expect(poor.body.error.code).toBe("insufficient_funds");
    expect((await api("GET", "/wallet", { token: a.token })).body.wallet.coins).toBe(50);
  });
});

describe("الهدايا السينمائية: لوحة الإدارة", () => {
  it("رفع الأصول يفحص المحتوى الفعلي: SVGA صالح يُقبل مع مدته، والملفات المزيفة تُرفض", async () => {
    const admin = await withRole("admin");
    const good = await uploadAsset(admin.token, "animation", staticFile("gifts/fx/whsto-royal.svga"), "royal.svga");
    expect(good.status).toBe(200);
    expect(good.body.url).toMatch(/^\/v1\/gift-assets\/[0-9a-f-]{36}\.svga$/);
    expect(good.body.durationMs).toBeGreaterThan(1000);
    expect(good.body.hasAudio).toBe(true);
    // الملف المرفوع يُخدم علناً كما هو
    const a = await getApp();
    const served = await a.inject({ method: "GET", url: good.body.url });
    expect(served.statusCode).toBe(200);
    expect(served.rawPayload.equals(staticFile("gifts/fx/whsto-royal.svga"))).toBe(true);
    expect(String(served.headers["cache-control"])).toContain("immutable");
    // PNG باسم svga، وملف zlib تالف، وSVGA 1.x (ZIP)
    expect((await uploadAsset(admin.token, "animation", await pngBuffer(), "fake.svga")).body.error.code).toBe("svga_invalid");
    expect((await uploadAsset(admin.token, "animation", zlib.deflateSync(Buffer.from("not a protobuf at all ......")), "bad.svga")).body.error.code).toBe("svga_invalid");
    expect((await uploadAsset(admin.token, "animation", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]), "old.svga")).body.error.code).toBe("svga_v1_unsupported");
    // أيقونة وصوت
    expect((await uploadAsset(admin.token, "icon", await pngBuffer(), "i.png")).body.url).toMatch(/\.png$/);
    expect((await uploadAsset(admin.token, "icon", fixture("voice.mp3"), "i.png")).body.error.code).toBe("unsupported_file_type");
    expect((await uploadAsset(admin.token, "sound", fixture("voice.mp3"), "s.mp3")).body.url).toMatch(/\.mp3$/);
    expect((await uploadAsset(admin.token, "sound", await pngBuffer(), "s.mp3")).body.error.code).toBe("audio_required");
    expect((await a.inject({ method: "GET", url: "/v1/gift-assets/..%2F..%2Fpackage.json" })).statusCode).toBe(404);
    // مستخدم عادي لا يرفع
    const u = await makeUser();
    expect((await uploadAsset(u.token, "icon", await pngBuffer())).status).toBe(403);
  });

  it("إنشاء وتعديل وترتيب وأرشفة واستعادة، وحذف نهائي لهدية بلا معاملات", async () => {
    const admin = await withRole("admin");
    const base = { slug: `adm-${Date.now().toString(36)}`, name: { ar: "تاج", en: "Crown", fr: "Couronne" }, category: "premium", priceCoins: 500, rarity: "epic", iconUrl: "/static/gifts/icons/whsto-royal.webp", sort: 5, active: true };
    expect((await api("POST", "/admin/gifts", { token: admin.token, body: { ...base, animFormat: "svga" } })).body.error.code).toBe("animation_required");
    const c = await api("POST", "/admin/gifts", { token: admin.token, body: { ...base, animFormat: "svga", animationUrl: "/static/gifts/fx/whsto-royal.svga", fullscreen: true, durationMs: 5000 } });
    expect(c.status).toBe(200);
    const id = c.body.gift.id;
    expect(c.body.gift.diamondsValue).toBeGreaterThan(0);
    const e = await api("PATCH", `/admin/gifts/${id}`, { token: admin.token, body: { priceCoins: 800, soundUrl: "/v1/gift-assets/x.mp3" } });
    expect(e.body.gift.priceCoins).toBe(800);
    // التعديل الجزئي لا يغيّر بقية الحقول (لا تفعيل ولا فقدان للحركة)
    expect(e.body.gift).toMatchObject({ animFormat: "svga", fullscreen: true, rarity: "epic", category: "premium", sort: 5, active: true });
    const off = await gift(10, { active: false, source: "voltkit", rarity: "legendary" });
    const e2 = await api("PATCH", `/admin/gifts/${off.id}`, { token: admin.token, body: { priceCoins: 20 } });
    expect(e2.body.gift).toMatchObject({ active: false, source: "voltkit", rarity: "legendary", animFormat: "svga", fullscreen: true });
    const g2 = await gift(10);
    expect((await api("PUT", "/admin/gifts/order", { token: admin.token, body: { ids: [g2.id, id] } })).status).toBe(200);
    const [r1] = await db.select().from(schema.gifts).where(eq(schema.gifts.id, id));
    expect(r1.sort).toBe(20);
    // هدية لها معاملة تُؤرشف بدل الحذف
    const s = await makeUser(), rcv = await makeUser();
    await coins(s.id, 5000);
    expect((await api("POST", "/gifts/send", { token: s.token, body: { giftId: id, receiverId: rcv.id, idempotencyKey: "adm-gift-001" } })).status).toBe(200);
    const d = await api("DELETE", `/admin/gifts/${id}`, { token: admin.token });
    expect(d.body.archived).toBe(true);
    expect((await api("GET", "/gifts")).body.items.some((g: any) => g.id === id)).toBe(false);
    expect((await api("PATCH", `/admin/gifts/${id}`, { token: admin.token, body: { active: true } })).body.error.code).toBe("gift_archived");
    const arch = await api("GET", "/admin/gifts?archived=true", { token: admin.token });
    expect(arch.body.items.some((g: any) => g.id === id)).toBe(true);
    expect((await api("POST", `/admin/gifts/${id}/restore`, { token: admin.token })).body.gift.archivedAt).toBeNull();
    // سجل المعاملات للمراقبة
    const tx = await api("GET", `/admin/gifts/transactions?giftId=${id}`, { token: admin.token });
    expect(tx.status).toBe(200);
    expect(tx.body.items).toHaveLength(1);
    expect(Number(tx.body.items[0].coins)).toBe(800);
    expect(tx.body.items[0].quantity).toBe(1);
    // هدية بلا معاملات تُحذف نهائياً
    const d2 = await api("DELETE", `/admin/gifts/${g2.id}`, { token: admin.token });
    expect(d2.body.archived).toBe(false);
    expect(await db.select().from(schema.gifts).where(eq(schema.gifts.id, g2.id))).toHaveLength(0);
    // مشرف بلا صلاحية gifts.manage
    const mod = await withRole("moderator");
    expect((await api("GET", "/admin/gifts", { token: mod.token })).status).toBe(403);
  });
  it("هدايا Noto المتحركة: تُبذر مفعّلة بصيغة WebP مع الترخيص، والملفات موجودة، والمشرف يرفع WebP متحركاً", async () => {
    await seedGifts();
    const rows = (await db.select().from(schema.gifts).where(eq(schema.gifts.source, "noto")));
    expect(rows.length).toBe(38);
    for (const g of rows) {
      expect(g).toMatchObject({ animFormat: "webp", active: true });
      expect(g.licenseNote).toMatch(/CC BY 4\.0/);
      expect(g.durationMs).toBeGreaterThanOrEqual(1800);
      expect(g.durationMs).toBeLessThanOrEqual(7000);
      for (const u of [g.iconUrl, g.animationUrl!]) expect(fs.existsSync(new URL(`../static${u.replace("/static", "")}`, import.meta.url))).toBe(true);
    }
    expect(new Set(rows.map((g) => g.slug)).size).toBe(38);
    // كل الحركات بنسخة HD، والصفوف القديمة (512px) تُرقّى تلقائياً، وما غيّرته الإدارة يبقى كما هو
    expect(rows.every((g) => g.animationUrl!.endsWith("-hd.webp"))).toBe(true);
    await db.update(schema.gifts).set({ animationUrl: "/static/gifts/fx/noto-eagle.webp" }).where(eq(schema.gifts.slug, "noto-eagle"));
    await db.update(schema.gifts).set({ animationUrl: "/static/gifts/fx/noto-star.webp" }).where(eq(schema.gifts.slug, "noto-lion"));
    await seedGifts();
    const after = Object.fromEntries((await db.select().from(schema.gifts).where(eq(schema.gifts.source, "noto"))).map((g) => [g.slug, g.animationUrl]));
    expect(after["noto-eagle"]).toBe("/static/gifts/fx/noto-eagle-hd.webp");
    expect(after["noto-lion"]).toBe("/static/gifts/fx/noto-star.webp");
    await db.update(schema.gifts).set({ animationUrl: "/static/gifts/fx/noto-lion-hd.webp" }).where(eq(schema.gifts.slug, "noto-lion"));
    const list = await api("GET", "/gifts");
    const lion = list.body.items.find((g: any) => g.slug === "noto-lion");
    expect(lion).toMatchObject({ animFormat: "webp", source: "noto", fullscreen: true, rarity: "legendary" });
    expect(lion.licenseNote).toBeUndefined();
    const fx = await getApp().then((a) => a.inject({ method: "GET", url: "/static/gifts/fx/noto-rose.webp" }));
    expect(fx.statusCode).toBe(200);
    expect(fx.headers["content-type"]).toMatch(/image\/webp/);
    // المشرف: رفع WebP كحركة مقبول، وإنشاء هدية webp يتطلب ملف الحركة
    const admin = await withRole("admin");
    const up = await uploadAsset(admin.token, "animation", staticFile("gifts/fx/noto-star.webp"), "star.webp");
    expect(up.status).toBe(200);
    expect(up.body.url).toMatch(/\.webp$/);
    const base = { slug: `wp-${Date.now().toString(36)}`, name: { ar: "نجمة", en: "Star", fr: "Étoile" }, category: "premium", priceCoins: 40, rarity: "rare", iconUrl: "/static/gifts/icons/noto-star.webp", sort: 1 };
    expect((await api("POST", "/admin/gifts", { token: admin.token, body: { ...base, animFormat: "webp" } })).body.error.code).toBe("animation_required");
    const c = await api("POST", "/admin/gifts", { token: admin.token, body: { ...base, animFormat: "webp", animationUrl: up.body.url, durationMs: 3000 } });
    expect(c.status).toBe(200);
    expect(c.body.gift).toMatchObject({ animFormat: "webp", animationUrl: up.body.url });
  });
});
