import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { api, fixture, makeUser, pngBuffer, readyMedia } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { creditPayment } from "../src/lib/wallet.js";

const follow = async (who: { token: string }, target: { id: string }) => expect((await api("POST", `/users/${target.id}/follow`, { token: who.token })).status).toBe(200);
const feedIds = async (token: string) => ((await api("GET", "/stories/feed", { token })).body.items as Array<{ stories: Array<{ id: string }> }>).flatMap((g) => g.stories.map((s) => s.id));
const textStory = async (token: string, extra: Record<string, unknown> = {}) => {
  const r = await api("POST", "/stories", { token, body: { type: "text", text: "قصة تجريبية", background: "#5b21b6", ...extra } });
  expect(r.status).toBe(200);
  return r.body.story as Record<string, any>;
};

describe("القصص: الخصوصية والإعدادات الجديدة", () => {
  it("إخفاء القصة عن شخص: لا يراها في الشريط ولا بالرابط، وقائمة الإخفاء لا تُكشف لغير صاحبها", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await follow(b, a); await follow(c, a);
    const s = await textStory(a.token, { audience: "followers", hiddenFrom: [c.id, a.id] });
    expect(s.hiddenFrom).toEqual([c.id]); // صاحبها لا يُخفى عن نفسه
    expect(await feedIds(b.token)).toContain(s.id);
    expect(await feedIds(c.token)).not.toContain(s.id);
    expect((await api("POST", `/stories/${s.id}/view`, { token: c.token })).status).toBe(404);
    const seenByB = ((await api("GET", "/stories/feed", { token: b.token })).body.items as any[]).flatMap((g) => g.stories).find((x) => x.id === s.id);
    expect(seenByB.hiddenFrom).toBeUndefined();
    expect(seenByB.customAudience).toBeUndefined();
    // صاحبها يرفع الإخفاء بعد النشر
    const p = await api("PATCH", `/stories/${s.id}`, { token: a.token, body: { hiddenFrom: [] } });
    expect(p.status).toBe(200);
    expect(await feedIds(c.token)).toContain(s.id);
    // غيره لا يعدّل قصته
    expect((await api("PATCH", `/stories/${s.id}`, { token: b.token, body: { allowReplies: false } })).status).toBe(404);
  });

  it("أشخاص محددون والمقربون", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await follow(b, a); await follow(c, a);
    const only = await textStory(a.token, { audience: "private", customAudience: [b.id] });
    expect(await feedIds(b.token)).toContain(only.id);
    expect(await feedIds(c.token)).not.toContain(only.id);
    expect((await api("POST", "/stories", { token: a.token, body: { type: "text", text: "x", audience: "private" } })).status).toBe(400);
    expect((await api("PUT", `/me/close-friends/${c.id}`, { token: a.token })).status).toBe(200);
    const close = await textStory(a.token, { audience: "close_friends" });
    expect(await feedIds(c.token)).toContain(close.id);
    expect(await feedIds(b.token)).not.toContain(close.id);
  });

  it("المدة والنصوص والرسم تُحفظ، والقيم غير الصالحة تُرفض", async () => {
    const a = await makeUser();
    const s = await textStory(a.token, {
      durationSec: 9,
      overlays: [{ type: "text", text: "مرحباً", x: 0.5, y: 0.3, color: "#ffd166", bg: "solid" }, { type: "emoji", text: "🔥", x: 0.2, y: 0.8, size: 0.12 }],
      drawing: [{ color: "#ffffff", width: 0.01, points: [[0.1, 0.1], [0.2, 0.25], [0.3, 0.2]] }],
    });
    expect(s.durationSec).toBe(9);
    expect(s.overlays).toHaveLength(2);
    expect(s.overlays[1].size).toBe(0.12);
    expect(s.drawing[0].points).toHaveLength(3);
    for (const bad of [{ durationSec: 30 }, { overlays: [{ type: "text", text: "x", x: 2, y: 0 }] }, { drawing: [{ color: "red", width: 0.01, points: [[0, 0]] }] }, { trimStart: 1, trimEnd: 3 }]) {
      expect((await api("POST", "/stories", { token: a.token, body: { type: "text", text: "x", ...bad } })).status).toBe(400);
    }
  });

  it("منع الردود يمنع الرد فعلياً", async () => {
    const a = await makeUser(), b = await makeUser();
    await follow(b, a);
    const s = await textStory(a.token, { allowReplies: false });
    expect((await api("POST", `/stories/${s.id}/reply`, { token: b.token, body: { body: "رد" } })).status).toBe(403);
    await api("PATCH", `/stories/${s.id}`, { token: a.token, body: { allowReplies: true } });
    expect((await api("POST", `/stories/${s.id}/reply`, { token: b.token, body: { body: "رد" } })).status).toBe(200);
  });
});

describe("مشاركة القصة في المحادثات", () => {
  it("تُرسل كبطاقة إذا سمح صاحبها، ومن لا يراها يجد «غير متاحة»، وإيقاف المشاركة يمنعها", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await follow(b, a);
    const m = await readyMedia(a.token, await pngBuffer(), "s.png", "?purpose=story");
    const r0 = await api("POST", "/stories", { token: a.token, body: { type: "image", mediaId: m.id, audience: "followers" } });
    const s = r0.body.story;
    // b (متابع) يرسلها إلى c الذي لا يتابع a
    const r = await api("POST", `/stories/${s.id}/send`, { token: b.token, body: { userIds: [c.id], body: "شوف" } });
    expect(r.status).toBe(200);
    expect(r.body.sent).toBe(1);
    const conv = r.body.results[0].conversationId;
    const forC = (await api("GET", `/conversations/${conv}/messages`, { token: c.token })).body.items.find((x: any) => x.kind === "story_share");
    expect(forC.story.unavailable).toBe(true);
    expect(forC.story.media).toBeUndefined();
    const forB = (await api("GET", `/conversations/${conv}/messages`, { token: b.token })).body.items.find((x: any) => x.kind === "story_share");
    expect(forB.story.unavailable).toBe(false);
    expect(forB.story.author.id).toBe(a.id);
    expect(forB.story.media.urls).toBeTruthy();
    // إيقاف المشاركة
    await api("PATCH", `/stories/${s.id}`, { token: a.token, body: { allowShare: false } });
    const blocked = await api("POST", `/stories/${s.id}/send`, { token: b.token, body: { userIds: [c.id] } });
    expect(blocked.status).toBe(403);
    // صاحبها يبقى قادراً على إرسالها
    expect((await api("POST", `/stories/${s.id}/send`, { token: a.token, body: { userIds: [b.id] } })).body.sent).toBe(1);
    // من لا يراها لا يستطيع مشاركتها
    expect((await api("POST", `/stories/${s.id}/send`, { token: c.token, body: { userIds: [b.id] } })).status).toBe(404);
  });
});

describe("هدية على قصة", () => {
  it("تُقبل لصاحب القصة فقط ولمن يراها", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await follow(b, a);
    const s = await textStory(a.token, { audience: "followers" });
    // شحن عبر دفعة حقيقية في السجل (لا تعديل مباشر للرصيد) حتى تبقى المطابقة المالية سليمة
    const [pkg] = await db.insert(schema.rechargePackages).values({ sku: `t_story_${Date.now()}`, coins: 100, bonusCoins: 0, priceCents: 199 }).returning();
    for (const u of [b, c]) {
      const [pay] = await db.insert(schema.payments).values({ userId: u.id, packageId: pkg.id, provider: "stripe", providerRef: `cs_story_${u.id}`, amountCents: 199, currency: "USD" }).returning();
      await creditPayment(pay.id, { test: true });
    }
    const [g] = await db.insert(schema.gifts).values({ slug: `rose_${Math.random().toString(36).slice(2, 8)}`, name: { ar: "وردة", en: "Rose", fr: "Rose" }, category: "roses", priceCoins: 5, diamondsValue: 2, iconUrl: "/gifts/rose.webp" }).returning();
    const ok = await api("POST", "/gifts/send", { token: b.token, body: { giftId: g.id, receiverId: a.id, storyId: s.id, idempotencyKey: "story-gift-0001" } });
    expect(ok.status).toBe(200);
    const [tx] = await db.select().from(schema.giftTransactions).where(eq(schema.giftTransactions.idempotencyKey, "story-gift-0001"));
    expect(tx.storyId).toBe(s.id);
    // غير المتابع لا يرى القصة
    expect((await api("POST", "/gifts/send", { token: c.token, body: { giftId: g.id, receiverId: a.id, storyId: s.id, idempotencyKey: "story-gift-0002" } })).status).toBe(400);
  });
});

describe("Highlights", () => {
  it("إنشاء، غلاف مخصص، تعديل العنوان والقصص، ترتيب، وحذف", async () => {
    const a = await makeUser(), b = await makeUser();
    await follow(b, a);
    const s1 = await textStory(a.token, { audience: "public" }), s2 = await textStory(a.token, { audience: "public" }), s3 = await textStory(a.token, { audience: "public" });
    const h1 = (await api("POST", "/highlights", { token: a.token, body: { title: "سفر", storyIds: [s1.id, s2.id] } })).body.highlight;
    expect(h1.coverStoryId).toBe(s1.id);
    const cover = await readyMedia(a.token, await pngBuffer(), "c.png");
    const h2 = (await api("POST", "/highlights", { token: a.token, body: { title: "أكل", storyIds: [s3.id], coverMediaId: cover.id } })).body.highlight;
    let list = (await api("GET", `/users/${a.id}/highlights`, { token: b.token })).body.items;
    expect(list.map((h: any) => h.title)).toEqual(["سفر", "أكل"]);
    expect(list[1].cover.urls).toBeTruthy();
    // تعديل: عنوان جديد وترتيب القصص وإزالة قصة الغلاف
    const e = await api("PATCH", `/highlights/${h1.id}`, { token: a.token, body: { title: "رحلات", storyIds: [s2.id] } });
    expect(e.status).toBe(200);
    expect(e.body.highlight.title).toBe("رحلات");
    expect(e.body.highlight.coverStoryId).toBe(s2.id);
    // قصة ليست له لا تُضاف
    const other = await textStory(b.token);
    expect((await api("PATCH", `/highlights/${h1.id}`, { token: a.token, body: { storyIds: [other.id] } })).status).toBe(400);
    expect((await api("PATCH", `/highlights/${h1.id}`, { token: b.token, body: { title: "x" } })).status).toBe(404);
    // الترتيب
    expect((await api("PUT", "/me/highlights/order", { token: a.token, body: { ids: [h2.id, h1.id] } })).status).toBe(200);
    list = (await api("GET", `/users/${a.id}/highlights`, { token: b.token })).body.items;
    expect(list.map((h: any) => h.title)).toEqual(["أكل", "رحلات"]);
    expect((await api("PUT", "/me/highlights/order", { token: a.token, body: { ids: [h2.id] } })).status).toBe(400);
    // الحذف
    await api("DELETE", `/highlights/${h2.id}`, { token: a.token });
    list = (await api("GET", `/users/${a.id}/highlights`, { token: b.token })).body.items;
    expect(list.map((h: any) => h.title)).toEqual(["رحلات"]);
  });

  it("قواعد الجمهور تبقى سارية داخل Highlights", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await follow(b, a);
    const s = await textStory(a.token, { audience: "followers" });
    await api("POST", "/highlights", { token: a.token, body: { title: "للمتابعين", storyIds: [s.id] } });
    expect((await api("GET", `/users/${a.id}/highlights`, { token: b.token })).body.items).toHaveLength(1);
    expect((await api("GET", `/users/${a.id}/highlights`, { token: c.token })).body.items).toHaveLength(0);
  });

  it("الموسيقى: ملف صوتي لصاحب القصة فقط، ويصل للمشاهد مع مستوى الصوت ونقطة البداية", async () => {
    const a = await makeUser(), b = await makeUser();
    await follow(b, a);
    const audio = await readyMedia(a.token, fixture("voice.mp3"), "voice.mp3", "?purpose=story_music");
    expect((await api("GET", "/media/limits")).body.maxVideoSec.story_music).toBe(600);
    expect(audio.kind).toBe("audio");
    const s = await textStory(a.token, { musicMediaId: audio.id, musicTitle: "لحني", musicStart: 0, musicVolume: 0.6 });
    expect(s.musicMediaId).toBe(audio.id);
    const seen = ((await api("GET", "/stories/feed", { token: b.token })).body.items as any[]).flatMap((g) => g.stories).find((x) => x.id === s.id);
    expect(seen.music?.kind).toBe("audio");
    expect(seen.music.urls.audio).toBeTruthy();
    expect(seen.musicVolume).toBeCloseTo(0.6);
    // ملف صوتي لغيره، أو صورة بدل الصوت، أو بداية بعد نهاية المقطع: مرفوض
    const img = await readyMedia(a.token, await pngBuffer(), "a.png", "?purpose=story");
    const { upload } = await import("./helpers.js");
    expect((await upload(a.token, await pngBuffer(), "b.png", "?purpose=story_music")).status).toBe(400);
    for (const bad of [{ musicMediaId: img.id }, { musicMediaId: audio.id, musicStart: 3000 }, { musicMediaId: audio.id, musicVolume: 2 }]) {
      expect((await api("POST", "/stories", { token: a.token, body: { type: "text", text: "x", ...bad } })).status).toBe(400);
    }
    expect((await api("POST", "/stories", { token: b.token, body: { type: "text", text: "x", musicMediaId: audio.id } })).status).toBe(400);
  });

  it("قصة واحدة بالرابط، والإشارة تأخذ اسم المستخدم من الخادم", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await follow(b, a);
    const s = await textStory(a.token, { stickers: [{ type: "mention", userId: b.id, username: "fake_name", x: 0.5, y: 0.5 }] });
    expect(s.stickers[0].username).toBe(b.username);
    const g = await api("GET", `/stories/${s.id}`, { token: b.token });
    expect(g.status).toBe(200);
    expect(g.body.author.id).toBe(a.id);
    expect(g.body.story.id).toBe(s.id);
    expect((await api("GET", `/stories/${s.id}`, { token: c.token })).status).toBe(404);
  });

  it("بطاقات مستخدمين بالمعرّفات لمنتقي الأشخاص", async () => {
    const a = await makeUser(), b = await makeUser();
    const r = await api("GET", `/users-by-ids?ids=${b.id},not-a-uuid,${b.id}`, { token: a.token });
    expect(r.status).toBe(200);
    expect(r.body.items.map((u: { id: string }) => u.id)).toEqual([b.id]);
    expect((await api("GET", `/users-by-ids?ids=${b.id}`)).status).toBe(401);
  });
});
