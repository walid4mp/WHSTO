/**
 * العلامة المائية المتحركة لتنزيل الفيديو.
 * من لا يملك ميزة «التنزيل بلا علامة» يحصل على نسخة فيها شعار WHSTO يتحرك بهدوء في الزاوية العليا،
 * ثم ينتقل بتلاشٍ ناعم إلى الزاوية السفلى في منتصف المقطع (حتى لا يُقصّ بسهولة).
 * تُجهَّز النسخة مرة واحدة لكل فيديو وتُحفظ متغيراً للوسائط (wm1، أو w1<hash> لريلز بموسيقى)،
 * في طابور واحد بلا تكرار، بدقة حتى 720p و30 إطاراً وبأسرع إعداد ترميز ليكفي خادم صغير.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { abs, ffprobe, openStored, persistFiles, run } from "./storage.js";
import { displaySize, type ProbeStream } from "./media-processing.js";

/** يتغير الرقم إن تغيّر شكل العلامة، فتُجهَّز نسخ جديدة */
const WM_VERSION = "1";
const LOGO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../static/brand/watermark.png");
const inflight = new Map<string, Promise<void>>();
const failed = new Map<string, number>();
let chain: Promise<unknown> = Promise.resolve();

/** اسم المتغير: wm1 للفيديو العادي، وw1<hash> لنسخة الموسيقى المدمجة mx<hash> (≤ 12 حرفاً) */
export const wmVariant = (srcVariant: string) => (/^mx[a-f0-9]{8}$/.test(srcVariant) ? `w${WM_VERSION}${srcVariant.slice(2)}` : `wm${WM_VERSION}`);
/** متغيرات تُعطى عبر مسار التنزيل فقط (لا تظهر في روابط العرض) */
export const isDownloadVariant = (k: string) => /^(mx[a-f0-9]{8}|wm\d+|w\d[a-f0-9]{8})$/.test(k);

/** فشل حديث (خلال 10 دقائق): لا نعيد المحاولة فوراً حتى لا يُستنزف الخادم */
export const wmFailed = (mediaId: string, variant: string) => (failed.get(`${mediaId}:${variant}`) ?? 0) > Date.now() - 10 * 60_000;

export function requestWatermark(mediaId: string, srcKey: string, variant: string): void {
  const k = `${mediaId}:${variant}`;
  if (inflight.has(k) || wmFailed(mediaId, variant)) return;
  const job = chain.then(() => buildWatermark(mediaId, srcKey, variant))
    .catch((e) => { failed.set(k, Date.now()); console.error("watermark failed", mediaId, (e as Error).message); })
    .finally(() => inflight.delete(k));
  chain = job;
  inflight.set(k, job);
}

/**
 * مرشّح ffmpeg: الشعار بعرض 30% من الفيديو وشفافية 80%، يتمايل ببطء (جيب وجيب تمام) حول موضعه.
 * المقاطع الأطول من 4 ثوانٍ: النصف الأول أعلى اليسار ثم يتلاشى ويظهر أسفل اليمين.
 */
export function watermarkFilter(w: number, h: number, durSec: number) {
  const lw = Math.max(120, Math.round(w * 0.3) & ~1);
  const half = durSec > 4 ? durSec / 2 : 0;
  const pre = `[1:v]format=rgba,scale=${lw}:-1,colorchannelmixer=aa=0.8`;
  const x1 = `W*0.05+W*0.02*sin(t*0.9)`, y1 = `H*0.07+H*0.012*cos(t*0.7)`;
  const x2 = `W-w-W*0.05+W*0.02*sin(t*0.8)`, y2 = `H-h-H*0.15+H*0.012*cos(t*0.6)`;
  if (!half) return `${pre}[wm];[0:v][wm]overlay=x='${x1}':y='${y1}'[v]`;
  const f = 0.5;
  return `${pre},split[a][b];` +
    `[a]fade=t=out:st=${(half - f).toFixed(2)}:d=${f}:alpha=1[wa];` +
    `[b]fade=t=in:st=${half.toFixed(2)}:d=${f}:alpha=1[wb];` +
    `[0:v][wa]overlay=x='${x1}':y='${y1}':enable='lte(t,${half.toFixed(2)})'[t1];` +
    `[t1][wb]overlay=x='${x2}':y='${y2}':enable='gte(t,${half.toFixed(2)})'[v]`;
}

async function buildWatermark(mediaId: string, srcKey: string, variant: string) {
  const [v] = await db.select().from(schema.media).where(eq(schema.media.id, mediaId));
  if (!v || v.kind !== "video" || v.status !== "ready" || v.variants?.[variant]) return;
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "whsto-wm-"));
  try {
    const src = path.join(tmp, "src.mp4");
    const f = await openStored(srcKey);
    if (!f) throw new Error("source_missing");
    await pipeline(f.stream, fs.createWriteStream(src));
    const probe = await ffprobe(src);
    const streams = probe.streams as ProbeStream[];
    const vs = streams.find((s) => s.codec_type === "video");
    const { width: sw, height: sh } = displaySize(vs);
    if (!sw || !sh) throw new Error("no_video_stream");
    const hasAudio = streams.some((s) => s.codec_type === "audio");
    // أبعاد الناتج بعد التدوير (ffmpeg يدوّر الإطارات قبل المرشّحات): الضلع القصير حتى 720
    const k = Math.min(1, 720 / Math.min(sw, sh));
    const ow = Math.round((sw * k) / 2) * 2, oh = Math.round((sh * k) / 2) * 2;
    const dur = Number(probe.format.duration ?? 0);
    const key = `wm/${mediaId}/${variant}.mp4`;
    await fsp.mkdir(path.dirname(abs(key)), { recursive: true });
    const filter = `[0:v]scale=${ow}:${oh},fps='min(source_fps,30)'[s];` + watermarkFilter(ow, oh, dur).replace("[0:v][w", "[s][w");
    await run("ffmpeg", ["-y", "-i", src, "-loop", "1", "-i", LOGO, "-filter_complex", filter, "-map", "[v]", ...(hasAudio ? ["-map", "0:a:0", "-c:a", "copy"] : []),
      "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-maxrate", "4M", "-bufsize", "8M", "-pix_fmt", "yuv420p", "-threads", "2",
      "-shortest", "-movflags", "+faststart", abs(key)], 30 * 60_000);
    await persistFiles([key], `wm/${mediaId}`);
    await db.update(schema.media).set({ variants: sql`coalesce(${schema.media.variants}, '{}'::jsonb) || ${JSON.stringify({ [variant]: key })}::jsonb` }).where(eq(schema.media.id, mediaId));
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}
/** للاختبارات: انتظار انتهاء الطابور */
export const drainWatermarks = () => chain;
