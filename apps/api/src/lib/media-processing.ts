import sharp from "sharp";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import fsp from "node:fs/promises";
import { abs, ffprobe, persistFiles, removeStoredDir, run } from "./storage.js";

const fileExists = (f: string) => fsp.access(f).then(() => true, () => false);

const M = schema.media;
/**
 * طابوران: الصور (حتى 2 معاً) والفيديو (واحد فقط في كل مرة).
 * خادم Render المجاني فيه 512MB و0.1 من نواة معالج: تحويلان متزامنان لفيديو قد يستهلكان الذاكرة ويُسقطان الخادم.
 */
const queue: string[] = [], videoQueue: string[] = [];
let running = 0, videoRunning = 0;
const MAX_PARALLEL = 2, MAX_VIDEO_PARALLEL = 1;

export function enqueueMedia(id: string, kind?: string) { (kind === "video" ? videoQueue : queue).push(id); pump(); }
function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const id = queue.shift()!;
    running++;
    processMedia(id).catch(() => {}).finally(() => { running--; pump(); });
  }
  while (videoRunning < MAX_VIDEO_PARALLEL && videoQueue.length) {
    const id = videoQueue.shift()!;
    videoRunning++;
    processMedia(id).catch(() => {}).finally(() => { videoRunning--; pump(); });
  }
}
export async function resumePendingMedia() {
  const rows = await db.select({ id: M.id, kind: M.kind }).from(M).where(inArray(M.status, ["uploaded", "processing"]));
  rows.forEach((r) => enqueueMedia(r.id, r.kind));
}
/** للاختبارات: انتظار انتهاء المعالجة */
export async function drainMedia() { while (queue.length || videoQueue.length || running || videoRunning) await new Promise((r) => setTimeout(r, 50)); }

export type ProbeStream = { codec_type: string; codec_name?: string; bit_rate?: string; pix_fmt?: string; width?: number; height?: number; side_data_list?: Array<{ rotation?: number }>; tags?: { rotate?: string } };
/** زاوية التدوير المسجلة في الفيديو (الهواتف تصوّر أفقياً وتكتب زاوية العرض) */
export function rotationOf(s?: ProbeStream) {
  const r = s?.side_data_list?.find((d) => typeof d.rotation === "number")?.rotation ?? Number(s?.tags?.rotate ?? 0);
  return ((Math.round(r) % 360) + 360) % 360;
}
/** أبعاد العرض الفعلية بعد التدوير (لنسبة العرض الصحيحة في التطبيق والموقع) */
export function displaySize(s?: ProbeStream) {
  const w = s?.width, h = s?.height;
  return rotationOf(s) % 180 === 90 ? { width: h, height: w } : { width: w, height: h };
}
/**
 * هل يمكن تشغيل الفيديو كما هو في المتصفحات والهواتف؟ (H.264 بثماني بتات + AAC/MP3 أو بلا صوت)
 * عندها نعيد تغليفه فقط (ثوانٍ) بدل إعادة الترميز (نحو 5 دقائق لكل 30 ثانية من فيديو 1080p على الخطة المجانية).
 */
export function canRemux(streams: ProbeStream[], formatName: string, uhd = false) {
  const v = streams.find((s) => s.codec_type === "video");
  const a = streams.filter((s) => s.codec_type === "audio");
  if (!v || v.codec_name !== "h264" || !["yuv420p", "yuvj420p"].includes(v.pix_fmt ?? "")) return false;
  if (a.length && !["aac", "mp3"].includes(a[0].codec_name ?? "")) return false;
  // مشتركو ميزة 4K: يبقى فيديو H.264 حتى 3840 بكسل (4K/60) كما هو. غيرهم حتى 1080p
  if (Math.max(v.width ?? 0, v.height ?? 0) > (uhd ? 3840 : 1920)) return false;
  // معدل بتات مفرط يتقطّع عند البث على الشبكات العادية (حتى 14Mbps لـ1080p و60Mbps لـ4K، وهو معدل فيديو الهاتف 4K/60 الخام)
  if (Number(v.bit_rate ?? 0) > (uhd ? 60_000_000 : 14_000_000)) return false;
  return /mp4|mov/.test(formatName);
}

export async function processMedia(id: string) {
  const [m] = await db.select().from(M).where(eq(M.id, id));
  if (!m || m.status === "ready") return;
  await db.update(M).set({ status: "processing" }).where(eq(M.id, id));
  const dir = m.storageKey.replace(/\/[^/]+$/, "");
  /** رفع الملفات إلى التخزين الدائم أولاً، ثم إعلان الجاهزية */
  const finish = async (variants: Record<string, string>, extra: Partial<typeof M.$inferInsert> = {}) => {
    await persistFiles([m.storageKey, ...Object.values(variants)], dir);
    await db.update(M).set({ status: "ready", variants, ...extra }).where(eq(M.id, id));
  };
  try {
    // قرص Render مؤقت: إن أُعيد تشغيل الخادم قبل انتهاء المعالجة يضيع الملف الأصلي، فنطلب من المستخدم إعادة الرفع
    if (!(await fileExists(abs(m.storageKey)))) throw new Error("media_lost: original file is gone (server restarted before processing finished)");
    const animPurpose = m.purpose === "avatar_anim" || m.purpose === "profile_bg";
    if (m.kind === "image" && animPurpose) {
      await finish(...(await animatedImage(m, dir)));
    } else if (m.kind === "video" && m.purpose === "avatar_anim") {
      await finish(...(await animatedAvatarFromVideo(m, dir)));
    } else if (m.kind === "image") {
      const src = abs(m.storageKey);
      const meta = await sharp(src).metadata();
      const variants: Record<string, string> = {};
      for (const [name, w] of [["lg", 1440], ["md", 720], ["sm", 320]] as const) {
        const key = `${dir}/${name}.webp`;
        await sharp(src).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 82 }).toFile(abs(key));
        variants[name] = key;
      }
      const w = meta.autoOrient?.width ?? meta.width, h = meta.autoOrient?.height ?? meta.height;
      await finish(variants, { width: w, height: h });
    } else if (m.kind === "video") {
      const src = abs(m.storageKey);
      const probe = await ffprobe(src);
      const streams = probe.streams as ProbeStream[];
      const v = streams.find((s) => s.codec_type === "video");
      if (!v) throw new Error("no_video_stream");
      const durationMs = Math.round(Number(probe.format.duration ?? 0) * 1000);
      const poster = `${dir}/poster.jpg`;
      const t0 = Date.now();
      let out: string;
      const { userHasPlanBenefit } = await import("./plans.js");
      const uhd = ["reel", "story", "post", "message"].includes(m.purpose ?? "") && (await userHasPlanBenefit(m.ownerId, "video4k"));
      if (canRemux(streams, probe.format.format_name, uhd)) {
        // إعادة تغليف بلا إعادة ترميز: المسار الأول للفيديو والصوت فقط، مع faststart للتشغيل أثناء التحميل
        out = `${dir}/play.mp4`;
        await run("ffmpeg", ["-y", "-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+faststart", abs(out)], 10 * 60_000);
      } else {
        // HEVC أو VP9 أو 10 بت أو معدل بتات مفرط: تحويل إلى H.264/AAC بجودة عالية حتى 1080p ومعدل إطارات حتى 60
        // (superfast أسرع من veryfast بجودة قريبة، وسقف 9Mbps يكفي 1080p/60 بلا تقطّع، ومفتاح كل ثانيتين يسرّع البدء والتنقّل)
        // صوت AAC بـ192kbps و48kHz: جودة عالية قريبة من الأصل
        out = `${dir}/1080.mp4`;
        await run("ffmpeg", ["-y", "-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale='if(gt(iw,ih),-2,min(1080,iw))':'if(gt(iw,ih),min(1080,ih),-2)',fps='min(source_fps,60)'",
          "-c:v", "libx264", "-preset", "superfast", "-crf", "20", "-maxrate", "9M", "-bufsize", "18M", "-force_key_frames", "expr:gte(t,n_forced*2)", "-profile:v", "high", "-pix_fmt", "yuv420p", "-threads", "2",
          "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", abs(out)], 60 * 60_000);
      }
      await run("ffmpeg", ["-y", "-ss", String(Math.min(1, durationMs / 2000)), "-i", src, "-frames:v", "1", "-vf", "scale=720:-2", abs(poster)]);
      console.log(`[media] ${id} video ${out.endsWith("play.mp4") ? "remux" : "transcode"} ${Math.round(durationMs / 1000)}s in ${Math.round((Date.now() - t0) / 1000)}s`);
      await finish({ mp4: out, poster }, { ...displaySize(v), durationMs });
    } else if (m.kind === "audio") {
      const src = abs(m.storageKey);
      const probe = await ffprobe(src);
      const out = `${dir}/audio.m4a`;
      await run("ffmpeg", ["-y", "-i", src, "-vn", "-c:a", "aac", "-b:a", "96k", abs(out)]);
      // تسجيلات المتصفح (webm من MediaRecorder) بلا مدة في الترويسة: نقيس الملف الناتج بدلها
      let sec = Number(probe.format.duration);
      if (!Number.isFinite(sec) || sec <= 0) sec = Number((await ffprobe(abs(out))).format.duration);
      await finish({ audio: out }, { durationMs: Number.isFinite(sec) && sec > 0 ? Math.round(sec * 1000) : null });
    } else {
      await finish({ file: m.storageKey });
    }
  } catch (e) {
    const message = (e as Error).message ?? String(e);
    // سطر في السجل حتى يظهر سبب الفشل في سجلات Render (بلا بيانات المستخدم ولا أسرار)
    console.error(`[media] ${id} (${m.kind}) failed: ${message.slice(0, 300)}`);
    await db.update(M).set({ status: "failed", error: message.slice(0, 500) }).where(eq(M.id, id));
    // الوسيط الفاشل لا يُستخدم أبداً (المستخدم يعيد الرفع): لا نترك نسخه المحلية ولا ما رُفع منه جزئياً
    await removeStoredDir(dir).catch(() => {});
  }
}

export async function removeMediaFiles(storageKey: string) {
  await removeStoredDir(storageKey.replace(/\/[^/]+$/, ""));
}

/* ───────── الزينة المتحركة: صورة شخصية متحركة وخلفية متحركة ─────────
 * المخرج webp متحرك بحجم صغير (320 للصورة الشخصية، 720 للخلفية) + نسخة ثابتة للأداء وتقليل الحركة. */
const AVATAR_SIZE = 320, BG_WIDTH = 720, MAX_ANIM_BYTES = 2.5 * 1024 * 1024, MAX_AVATAR_MS = 8000, MAX_FRAMES = 240;

/** مربع القص لإطار w×h من نسب (cx, cy, cs) */
export function cropBox(w: number, h: number, o?: { cx?: number; cy?: number; cs?: number } | null) {
  const side = Math.max(1, Math.round(Math.min(w, h) * Math.min(1, Math.max(0.2, o?.cs ?? 1))));
  const left = Math.round(Math.min(w - side, Math.max(0, (o?.cx ?? 0.5) * w - side / 2)));
  const top = Math.round(Math.min(h - side, Math.max(0, (o?.cy ?? 0.5) * h - side / 2)));
  return { left, top, width: side, height: side };
}

async function animatedImage(m: typeof M.$inferSelect, dir: string): Promise<[Record<string, string>, Partial<typeof M.$inferInsert>]> {
  const src = abs(m.storageKey);
  const meta = await sharp(src, { animated: true }).metadata();
  const pages = meta.pages ?? 1;
  if (pages < 2) throw new Error("not_animated: the image has a single frame");
  if (pages > MAX_FRAMES) throw new Error("animation_too_long");
  const fw = meta.width ?? 0, fh = meta.pageHeight ?? meta.height ?? 0;
  const totalMs = (meta.delay ?? []).reduce((a, b) => a + (b || 100), 0);
  const avatar = m.purpose === "avatar_anim";
  if (avatar && totalMs > MAX_AVATAR_MS) throw new Error("animation_too_long");
  const box = avatar ? cropBox(fw, fh, m.processOpts) : null;
  const encode = async (size: number, quality: number) => {
    let img = sharp(src, { animated: true, limitInputPixels: 1e9 });
    if (box) img = img.extract(box).resize(size, size); else img = img.resize({ width: size, withoutEnlargement: true });
    return img.webp({ quality, effort: 4, loop: 0 }).toBuffer();
  };
  let buf = await encode(avatar ? AVATAR_SIZE : BG_WIDTH, 72);
  if (buf.length > MAX_ANIM_BYTES) buf = await encode(avatar ? 240 : 540, 55);
  if (buf.length > MAX_ANIM_BYTES) throw new Error("animation_too_large");
  const anim = `${dir}/anim.webp`, still = `${dir}/still.webp`;
  await fsp.writeFile(abs(anim), buf);
  let first = sharp(src); // الإطار الأول
  first = box ? first.extract(box).resize(AVATAR_SIZE, AVATAR_SIZE) : first.resize({ width: BG_WIDTH, withoutEnlargement: true });
  await first.webp({ quality: 80 }).toFile(abs(still));
  return [{ anim, still }, { width: box ? AVATAR_SIZE : fw, height: box ? AVATAR_SIZE : fh, durationMs: totalMs }];
}

async function animatedAvatarFromVideo(m: typeof M.$inferSelect, dir: string): Promise<[Record<string, string>, Partial<typeof M.$inferInsert>]> {
  const src = abs(m.storageKey);
  const probe = await ffprobe(src);
  const v = (probe.streams as ProbeStream[]).find((s) => s.codec_type === "video");
  if (!v) throw new Error("no_video_stream");
  const { width: w = 0, height: h = 0 } = displaySize(v);
  const b = cropBox(w, h, m.processOpts);
  const anim = `${dir}/anim.webp`, still = `${dir}/still.webp`;
  const vf = (size: number, fps: number) => `crop=${b.width}:${b.height}:${b.left}:${b.top},scale=${size}:${size},fps=${fps}`;
  const enc = (size: number, fps: number, q: number) => run("ffmpeg", ["-y", "-t", String(MAX_AVATAR_MS / 1000), "-i", src, "-an", "-vf", vf(size, fps), "-c:v", "libwebp_anim", "-lossless", "0", "-q:v", String(q), "-loop", "0", "-preset", "picture", abs(anim)], 3 * 60_000);
  await enc(AVATAR_SIZE, 15, 65);
  if ((await fsp.stat(abs(anim))).size > MAX_ANIM_BYTES) await enc(240, 12, 50);
  if ((await fsp.stat(abs(anim))).size > MAX_ANIM_BYTES) throw new Error("animation_too_large");
  await run("ffmpeg", ["-y", "-i", src, "-frames:v", "1", "-vf", `crop=${b.width}:${b.height}:${b.left}:${b.top},scale=${AVATAR_SIZE}:${AVATAR_SIZE}`, abs(still)]);
  return [{ anim, still }, { width: AVATAR_SIZE, height: AVATAR_SIZE, durationMs: Math.min(MAX_AVATAR_MS, Math.round(Number(probe.format.duration ?? 0) * 1000)) }];
}
