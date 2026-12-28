import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { api, getApp, fixture, makeUser, readyMedia } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { seedMusic } from "../src/db/catalog.js";
import { drainMixes } from "../src/lib/reel-mix.js";
import { seedPlans, invalidatePlans } from "../src/lib/plans.js";
import { abs, ffprobe, openStored } from "../src/lib/storage.js";

describe("دمج موسيقى الريلز عند التنزيل", () => {
  it("أول طلب يجهّز النسخة، والثاني يعيد ملفاً واحداً فيه صورة الفيديو وصوت مدمج", async () => {
    await seedMusic();
    const [track] = await db.select().from(schema.musicTracks).where(eq(schema.musicTracks.srcPath, "music/desert-city.m4a"));
    const a = await makeUser(), b = await makeUser();
    // b مشترك بباقة فيها التنزيل بلا علامة مائية (نسخة العلامة في اختبار watermark)
    await seedPlans(); invalidatePlans();
    await db.update(schema.users).set({ planKey: "premium", planUntil: new Date(Date.now() + 86400_000) }).where(eq(schema.users.id, b.id));
    const vid = await readyMedia(a.token, fixture("clip.mp4"), "c.mp4");
    const edit = { music: { trackId: track.id, start: 2, volume: 0.6 }, videoVolume: 0.3 };
    const post = (await api("POST", "/posts", { token: a.token, body: { type: "reel", body: "mix", mediaIds: [vid.id], edit, allowDownload: true } })).body.post;

    const first = await api("POST", `/posts/${post.id}/download`, { token: b.token });
    expect(first.status).toBe(200);
    expect(first.body.mix).toBe("preparing");
    expect(first.body.items).toHaveLength(1); // الأصل متاح دائماً كاحتياط (للمشترك)
    expect(first.body.watermark).toBe(false);
    await drainMixes();

    const second = await api("POST", `/posts/${post.id}/download`, { token: b.token });
    expect(second.body.mix).toBe("ready");
    const url = new URL(second.body.items[0].url);
    expect(url.pathname).toMatch(/\/v1\/media\/[0-9a-f-]+\/mx[0-9a-f]{8}$/);
    const res = await (await getApp()).inject({ method: "GET", url: url.pathname + url.search, headers: { range: "bytes=0-99" } });
    expect(res.statusCode).toBe(206);

    // الملف المحفوظ: فيديو منسوخ كما هو + مسار صوت AAC
    const [m] = await db.select().from(schema.media).where(eq(schema.media.id, vid.id));
    const key = Object.entries(m.variants ?? {}).find(([k]) => k.startsWith("mx"))![1] as string;
    expect(await openStored(key)).not.toBeNull();
    const probe = await ffprobe(abs(key));
    const types = (probe.streams as Array<{ codec_type: string; codec_name: string }>).map((s) => `${s.codec_type}:${s.codec_name}`);
    expect(types).toContain("audio:aac");
    expect(types.some((t) => t.startsWith("video:"))).toBe(true);

    // نسخة الدمج لا تظهر بين روابط الوسائط العادية
    const view = (await api("GET", `/posts/${post.id}`, { token: b.token })).body.post;
    expect(Object.keys(view.media[0].urls).some((k) => k.startsWith("mx"))).toBe(false);

    // تغيير مستوى الصوت = نسخة جديدة (لا تُعاد القديمة)
    await db.update(schema.posts).set({ edit: { ...edit, videoVolume: 0.9 } }).where(eq(schema.posts.id, post.id));
    expect((await api("POST", `/posts/${post.id}/download`, { token: b.token })).body.mix).toBe("preparing");
    await drainMixes();
  }, 120_000);

  it("شكل الموجة: قمم مُطبّعة لمقطع المكتبة، وملف صوتي لغير صاحبه مرفوض", async () => {
    await seedMusic();
    const [track] = await db.select().from(schema.musicTracks).where(eq(schema.musicTracks.srcPath, "music/desert-city.m4a"));
    const a = await makeUser(), b = await makeUser();
    const w = await api("GET", `/music/waveform?trackId=${track.id}`, { token: a.token });
    expect(w.status).toBe(200);
    expect(w.body.peaks.length).toBe(120);
    expect(Math.max(...w.body.peaks)).toBe(1);
    expect(w.body.peaks.every((x: number) => x >= 0 && x <= 1)).toBe(true);
    const own = await readyMedia(a.token, fixture("voice.mp3"), "v.mp3");
    expect((await api("GET", `/music/waveform?mediaId=${own.id}`, { token: a.token })).status).toBe(200);
    expect((await api("GET", `/music/waveform?mediaId=${own.id}`, { token: b.token })).status).toBe(404);
    expect((await api("GET", `/music/waveform`, { token: a.token })).status).toBe(400);
  }, 60_000);

  it("ريلز بلا موسيقى: التنزيل كما كان", async () => {
    const a = await makeUser();
    const vid = await readyMedia(a.token, fixture("clip.mp4"), "c.mp4");
    const post = (await api("POST", "/posts", { token: a.token, body: { type: "reel", body: "plain", mediaIds: [vid.id] } })).body.post;
    const r = await api("POST", `/posts/${post.id}/download`, { token: a.token });
    expect(r.status).toBe(200);
    expect(r.body.mix).toBeUndefined();
  });
});
