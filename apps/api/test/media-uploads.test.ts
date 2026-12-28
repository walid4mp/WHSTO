/** رفع الوسائط: الحدود والأخطاء الواضحة، المسار السريع للفيديو، التدوير، ومنع تكرار المنشورات والقصص */
import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { api, getApp, makeUser, pngBuffer, upload, readyMedia, fixture } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { config } from "../src/config.js";
import { abs, ffprobe } from "../src/lib/storage.js";
import { drainMedia, processMedia } from "../src/lib/media-processing.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "whsto-media-"));
const ff = (args: string[]) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args]);
/** فيديو صغير بأبعاد ومدة محددة (إطار واحد في الثانية حتى يبقى خفيفاً) */
function makeVideo(name: string, opts: { w?: number; h?: number; sec: number; codec?: "h264" | "hevc"; rotate?: number; fps?: number }) {
  const out = path.join(tmp, name);
  const src = path.join(tmp, `src-${name}`);
  ff(["-f", "lavfi", "-i", `testsrc2=size=${opts.w ?? 64}x${opts.h ?? 64}:rate=${opts.fps ?? 1}`, "-f", "lavfi", "-i", "sine=frequency=300:sample_rate=22050",
    "-t", String(opts.sec), ...(opts.codec === "hevc" ? ["-c:v", "libx265", "-x265-params", "log-level=error", "-tag:v", "hvc1"] : ["-c:v", "libx264", "-preset", "ultrafast"]),
    "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", opts.rotate ? src : out]);
  if (opts.rotate) ff(["-display_rotation", String(opts.rotate), "-i", src, "-c", "copy", out]);
  return fs.readFileSync(out);
}

let a: Awaited<ReturnType<typeof makeUser>>, b: Awaited<ReturnType<typeof makeUser>>;
beforeAll(async () => { a = await makeUser(); b = await makeUser(); });

describe("حدود الرفع ورسائل الخطأ", () => {
  it("يعلن الحدود للتطبيق والموقع", async () => {
    const r = await api("GET", "/media/limits");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ maxUploadMb: 20, maxVideoSec: { post: 900, reel: 180, story: 60, message: 900, story_music: 600, avatar_anim: 6, profile_bg: 15, voice: 600 } });
  });

  it("الملف الأكبر من الحد يُرفض بـ 413 ورمز file_too_large مع الحد، ولا يبقى منه شيء على القرص", async () => {
    const before = await countUploadBins();
    const big = Buffer.concat([await pngBuffer(8, 8), crypto.randomBytes((config.MAX_UPLOAD_MB + 1) * 1024 * 1024)]);
    const r = await upload(a.token, big, "big.png");
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe("file_too_large");
    expect(r.body.error.details.maxMb).toBe(20);
    expect(await countUploadBins()).toBe(before);
  });

  it("طلب ليس multipart يعطي no_file وليس رمز Fastify داخلياً", async () => {
    const r = await api("POST", "/media", { token: a.token, body: { x: 1 } });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("no_file");
  });

  it("Reel: فيديو أطول من 3 دقائق يُرفض عند الرفع مع الحد والمدة", async () => {
    const r = await upload(a.token, makeVideo("long.mp4", { sec: 185 }), "long.mp4", "?purpose=reel");
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("media_too_long");
    expect(r.body.error.details).toMatchObject({ maxSec: 180, durationSec: 185 });
  });

  it("Reel: صورة بدل فيديو تُرفض برسالة واضحة", async () => {
    const r = await upload(a.token, await pngBuffer(), "x.png", "?purpose=reel");
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("video_post_requires_one_video");
  });

  it("قصة فيديو أطول من 60 ثانية تُرفض، وفيديو 60 ثانية بالضبط يُقبل", async () => {
    const long = await upload(a.token, makeVideo("story61.mp4", { sec: 62 }), "s.mp4", "?purpose=story");
    expect(long.status).toBe(400);
    expect(long.body.error).toMatchObject({ code: "media_too_long", details: { maxSec: 60 } });
    const ok = await upload(a.token, makeVideo("story60.mp4", { sec: 60 }), "s.mp4", "?purpose=story");
    expect(ok.status).toBe(200);
    expect(ok.body.media.durationMs).toBeGreaterThan(59_000);
  });

  it("ملف تالف بامتداد فيديو يُرفض (corrupt_media)", async () => {
    const fake = Buffer.concat([Buffer.from("0000001866747970", "hex"), Buffer.from("isom"), crypto.randomBytes(4000)]);
    const r = await upload(a.token, fake, "broken.mp4");
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("corrupt_media");
  });

  it("انقطاع الاتصال أثناء الرفع لا يترك ملفاً ناقصاً على القرص", async () => {
    const app = await getApp();
    const addr = await app.listen({ port: 0, host: "127.0.0.1" });
    const before = await countUploadBins();
    const port = Number(new URL(addr).port);
    const boundary = "----cut" + Date.now();
    await new Promise<void>((resolve) => {
      const s = net.connect(port, "127.0.0.1", () => {
        s.write(`POST /v1/media HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${a.token}\r\nContent-Type: multipart/form-data; boundary=${boundary}\r\nContent-Length: 5000000\r\n\r\n`);
        s.write(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="v.mp4"\r\nContent-Type: video/mp4\r\n\r\n`);
        s.write(crypto.randomBytes(300_000), async () => {
          // نتأكد أن ملفاً ناقصاً بدأ يُكتب فعلاً قبل قطع الاتصال (وإلا كان الاختبار بلا معنى)
          for (let i = 0; i < 50 && (await countUploadBins()) === before; i++) await new Promise((r) => setTimeout(r, 50));
          expect(await countUploadBins()).toBe(before + 1);
          s.destroy(); resolve();
        });
      });
    });
    // ننتظر حتى يلاحظ الخادم الانقطاع وينظف
    for (let i = 0; i < 40 && (await countUploadBins()) !== before; i++) await new Promise((r) => setTimeout(r, 100));
    expect(await countUploadBins()).toBe(before);
  });
});

describe("معالجة الفيديو", () => {
  it("فيديو H.264 متوافق يُعاد تغليفه فقط (play.mp4) ويصبح جاهزاً مع صورة مصغرة", async () => {
    const m = await readyMedia(a.token, fixture("clip.mp4"), "clip.mp4");
    expect(m.status).toBe("ready");
    expect(Object.keys(m.urls).sort()).toEqual(["mp4", "poster"]);
    const [row] = await db.select().from(schema.media).where(eq(schema.media.id, m.id));
    expect(row.variants.mp4).toMatch(/play\.mp4$/);
    expect(row.durationMs).toBeGreaterThan(1500);
    const p = await ffprobe(abs(row.variants.mp4));
    expect(p.streams.map((s) => s.codec_type).sort()).toEqual(["audio", "video"]);
  });

  it("فيديو مصوَّر بالهاتف عمودياً (تدوير 90°) يُسجَّل بأبعاد العرض الصحيحة", async () => {
    const m = await readyMedia(a.token, makeVideo("rot.mp4", { w: 320, h: 180, sec: 2, rotate: 90, fps: 5 }), "rot.mp4");
    expect(m.status).toBe("ready");
    expect({ w: m.width, h: m.height }).toEqual({ w: 180, h: 320 });
  });

  it("فيديو HEVC يُحوَّل إلى H.264 عالي الجودة (1080.mp4) حتى يعمل في كل المتصفحات", async () => {
    const m = await readyMedia(a.token, makeVideo("hevc.mp4", { w: 320, h: 240, sec: 2, codec: "hevc", fps: 5 }), "hevc.mp4");
    expect(m.status).toBe("ready");
    const [row] = await db.select().from(schema.media).where(eq(schema.media.id, m.id));
    expect(row.variants.mp4).toMatch(/1080\.mp4$/);
    const p = await ffprobe(abs(row.variants.mp4)) as { streams: Array<{ codec_type: string; codec_name?: string }> };
    expect(p.streams.find((s) => s.codec_type === "video")?.codec_name).toBe("h264");
  });

  it("إذا ضاع الملف الأصلي (إعادة تشغيل الخادم أثناء المعالجة) يظهر سبب واضح media_lost", async () => {
    const [row] = await db.insert(schema.media).values({ ownerId: a.id, kind: "image", mime: "image/png", size: 10, storageKey: `2026/01/${crypto.randomUUID()}/original.png` }).returning();
    await processMedia(row.id);
    const g = await api("GET", `/media/${row.id}`, { token: a.token });
    expect(g.body.media.status).toBe("failed");
    expect(g.body.media.failReason).toBe("media_lost");
  });

  it("الملف التالف أثناء المعالجة يفشل دون أن يترك نسخاً محلية", async () => {
    const key = `2026/01/${crypto.randomUUID()}/original.png`;
    await fsp.mkdir(path.dirname(abs(key)), { recursive: true });
    await fsp.writeFile(abs(key), Buffer.from("89504e470d0a1a0a", "hex"));
    const [row] = await db.insert(schema.media).values({ ownerId: a.id, kind: "image", mime: "image/png", size: 8, storageKey: key }).returning();
    await processMedia(row.id);
    const [after] = await db.select().from(schema.media).where(eq(schema.media.id, row.id));
    expect(after.status).toBe("failed");
    expect(fs.existsSync(path.dirname(abs(key)))).toBe(false);
  });
});

describe("منع التكرار عند النشر", () => {
  it("نقرتان متزامنتان بالمفتاح نفسه تنشئان منشوراً واحداً", async () => {
    const m = await readyMedia(a.token, await pngBuffer(), "p.png");
    const body = { type: "photo", body: "صورة مع نص", mediaIds: [m.id], clientKey: "draft-" + crypto.randomUUID() };
    const [r1, r2] = await Promise.all([api("POST", "/posts", { token: a.token, body }), api("POST", "/posts", { token: a.token, body })]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(r1.body.post.id).toBe(r2.body.post.id);
    const rows = await db.select().from(schema.posts).where(and(eq(schema.posts.authorId, a.id), eq(schema.posts.clientKey, body.clientKey)));
    expect(rows).toHaveLength(1);
    // إعادة المحاولة لاحقاً (بعد انقطاع) تعيد المنشور نفسه
    const r3 = await api("POST", "/posts", { token: a.token, body });
    expect(r3.body).toMatchObject({ duplicate: true, post: { id: r1.body.post.id } });
  });

  it("إعادة إرسال الوسائط نفسها بلا مفتاح (تطبيق أُغلق بعد النشر) لا تنشئ نسخة ثانية", async () => {
    const m = await readyMedia(a.token, fixture("clip.mp4"), "v.mp4");
    const r1 = await api("POST", "/posts", { token: a.token, body: { type: "reel", body: "", mediaIds: [m.id] } });
    expect(r1.status).toBe(200);
    const r2 = await api("POST", "/posts", { token: a.token, body: { type: "reel", body: "", mediaIds: [m.id] } });
    expect(r2.body).toMatchObject({ duplicate: true, post: { id: r1.body.post.id } });
    // استعمال جزء من وسائط منشور سابق في منشور جديد يُرفض برسالة واضحة
    const m2 = await readyMedia(a.token, await pngBuffer(), "p2.png");
    const p = await api("POST", "/posts", { token: a.token, body: { type: "photo", mediaIds: [m2.id] } });
    const m3 = await readyMedia(a.token, await pngBuffer(), "p3.png");
    const mix = await api("POST", "/posts", { token: a.token, body: { type: "photo", mediaIds: [m2.id, m3.id] } });
    expect(p.status).toBe(200);
    expect(mix.status).toBe(400);
    expect(mix.body.error.code).toBe("media_already_used");
  });

  it("لا يمكن إنشاء منشور بوسائط لم تكتمل أو لا تخص صاحب الحساب", async () => {
    const mine = await readyMedia(a.token, await pngBuffer(), "own.png");
    const other = await api("POST", "/posts", { token: b.token, body: { type: "photo", mediaIds: [mine.id] } });
    expect(other.status).toBe(400);
    expect(other.body.error.code).toBe("invalid_media");
    const [pending] = await db.insert(schema.media).values({ ownerId: a.id, kind: "image", mime: "image/png", size: 10, storageKey: "x/y/original.png", status: "processing" }).returning();
    const early = await api("POST", "/posts", { token: a.token, body: { type: "photo", mediaIds: [pending.id] } });
    expect(early.body.error.code).toBe("media_not_ready");
  });

  it("القصة بالمفتاح نفسه أو الوسائط نفسها تُحفظ مرة واحدة", async () => {
    const m = await readyMedia(a.token, await pngBuffer(), "story.png", "?purpose=story");
    const body = { type: "image", mediaId: m.id, clientKey: "story-" + crypto.randomUUID() };
    const [s1, s2] = await Promise.all([api("POST", "/stories", { token: a.token, body }), api("POST", "/stories", { token: a.token, body })]);
    expect(s1.body.story.id).toBe(s2.body.story.id);
    const s3 = await api("POST", "/stories", { token: a.token, body: { type: "image", mediaId: m.id } });
    expect(s3.body).toMatchObject({ duplicate: true, story: { id: s1.body.story.id } });
    const rows = await db.select().from(schema.stories).where(eq(schema.stories.mediaId, m.id));
    expect(rows).toHaveLength(1);
  });
});

describe("حذف الملفات مع المحتوى وعدم ترك ملفات يتيمة", () => {
  const gone = async (m: { id: string; storageKey?: string }, ms = 5000) => {
    const t0 = Date.now();
    for (;;) {
      const [row] = await db.select().from(schema.media).where(eq(schema.media.id, m.id));
      if (!row) return true;
      if (Date.now() - t0 > ms) return false;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const rowOf = async (id: string) => (await db.select().from(schema.media).where(eq(schema.media.id, id)))[0];
  const dirOf = (key: string) => abs(key.replace(/\/[^/]+$/, ""));

  it("حذف صاحب المنشور يحذف ملفاته من التخزين، والرابط لا يعود يعمل", async () => {
    const m = await readyMedia(a.token, await pngBuffer(), "del.png");
    const row = await rowOf(m.id);
    expect(row.purpose).toBe("post");
    expect(fs.existsSync(dirOf(row.storageKey))).toBe(true);
    const p = await api("POST", "/posts", { token: a.token, body: { type: "photo", mediaIds: [m.id] } });
    expect(p.status).toBe(200);
    // ما دام منشوراً لا يُحذف ملفه منفرداً
    const early = await api("DELETE", `/media/${m.id}`, { token: a.token });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe("media_in_use");
    expect((await api("DELETE", `/posts/${p.body.post.id}`, { token: a.token })).status).toBe(200);
    expect(await gone(m)).toBe(true);
    expect(fs.existsSync(dirOf(row.storageKey))).toBe(false);
    const app = await getApp();
    expect((await app.inject({ method: "GET", url: `/v1/media/${m.id}/md` })).statusCode).toBe(404);
  });

  it("حذف المشرف لمنشور يبقي ملفاته للمراجعة", async () => {
    const m = await readyMedia(a.token, await pngBuffer(), "mod.png");
    const p = await api("POST", "/posts", { token: a.token, body: { type: "photo", mediaIds: [m.id] } });
    await db.update(schema.users).set({ adminRole: "moderator" }).where(eq(schema.users.id, b.id));
    try {
      expect((await api("DELETE", `/posts/${p.body.post.id}`, { token: b.token })).status).toBe(200);
    } finally { await db.update(schema.users).set({ adminRole: null }).where(eq(schema.users.id, b.id)); }
    await new Promise((r) => setTimeout(r, 400));
    expect(await rowOf(m.id)).toBeTruthy();
  });

  it("حذف القصة يحذف ملفها، والرسالة المحذوفة للجميع تحذف ملفها الخاص", async () => {
    const sm = await readyMedia(a.token, await pngBuffer(), "s.png", "?purpose=story");
    const st = await api("POST", "/stories", { token: a.token, body: { type: "image", mediaId: sm.id } });
    expect((await api("DELETE", `/stories/${st.body.story.id}`, { token: a.token })).status).toBe(200);
    expect(await gone(sm)).toBe(true);

    await api("POST", `/users/${b.id}/follow`, { token: a.token });
    await api("POST", `/users/${a.id}/follow`, { token: b.token });
    const conv = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
    expect(conv.status).toBe(200);
    const mm = await readyMedia(a.token, await pngBuffer(), "chat.png", "?purpose=message");
    expect(mm.isPrivate ?? true).toBeTruthy();
    const msg = await api("POST", `/conversations/${conv.body.conversation.id}/messages`, { token: a.token, body: { kind: "image", mediaId: mm.id } });
    expect(msg.status).toBe(200);
    const msgId = msg.body.message?.id ?? msg.body.id;
    expect((await api("DELETE", `/messages/${msgId}?for=everyone`, { token: a.token })).status).toBe(200);
    expect(await gone(mm)).toBe(true);
  });

  it("التنظيف الدوري: يحذف المرفوع غير المنشور بعد 48 ساعة فقط، ولا يلمس المستخدم ولا القديم ولا الصورة الشخصية", async () => {
    const { purgeMedia } = await import("../src/lib/media-cleanup.js");
    const old = new Date(Date.now() - 3 * 24 * 3600e3);
    const abandoned = await readyMedia(a.token, await pngBuffer(), "ab.png");
    const recent = await readyMedia(a.token, await pngBuffer(), "recent.png");
    const used = await readyMedia(a.token, await pngBuffer(), "used.png");
    await api("POST", "/posts", { token: a.token, body: { type: "photo", mediaIds: [used.id] } });
    const legacy = await readyMedia(a.token, await pngBuffer(), "legacy.png");
    const avatar = await readyMedia(a.token, await pngBuffer(), "av.png");
    await db.update(schema.media).set({ createdAt: old }).where(inArray(schema.media.id, [abandoned.id, used.id, legacy.id, avatar.id]));
    await db.update(schema.media).set({ purpose: null }).where(eq(schema.media.id, legacy.id));
    // صورة شخصية مرفوعة بغرض منشور (عبر API) ومستخدمة برابط: لا تُحذف
    await db.update(schema.users).set({ avatarUrl: `http://x/v1/media/${avatar.id}/md` }).where(eq(schema.users.id, a.id));
    const n = await purgeMedia(null, "test");
    expect(n).toBeGreaterThanOrEqual(1);
    expect(await rowOf(abandoned.id)).toBeUndefined();
    for (const keep of [recent, used, legacy, avatar]) expect(await rowOf(keep.id)).toBeTruthy();
    await db.update(schema.users).set({ avatarUrl: null }).where(eq(schema.users.id, a.id));
  });

  it("رفع انقطع بتوقف الخادم يترك upload.bin يُحذف بعد 3 ساعات، والرفع الجاري لا يُمس", async () => {
    const { cleanStaleUploads } = await import("../src/lib/media-cleanup.js");
    const oldDir = abs(`2020/01/${crypto.randomUUID()}`), newDir = abs(`2020/01/${crypto.randomUUID()}`);
    for (const d of [oldDir, newDir]) { await fsp.mkdir(d, { recursive: true }); await fsp.writeFile(path.join(d, "upload.bin"), "partial"); }
    const past = new Date(Date.now() - 4 * 3600e3);
    await fsp.utimes(path.join(oldDir, "upload.bin"), past, past);
    expect(await cleanStaleUploads()).toBeGreaterThanOrEqual(1);
    expect(fs.existsSync(oldDir)).toBe(false);
    expect(fs.existsSync(path.join(newDir, "upload.bin"))).toBe(true);
    await fsp.rm(newDir, { recursive: true, force: true });
  });
});

async function countUploadBins() {
  const root = path.resolve(config.STORAGE_DIR);
  let n = 0;
  const walk = async (d: string): Promise<void> => {
    for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory()) await walk(path.join(d, e.name));
      else if (e.name === "upload.bin") n++;
    }
  };
  await walk(root);
  return n;
}
