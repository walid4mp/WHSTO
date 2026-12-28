/**
 * دمج موسيقى الريلز في ملف الفيديو عند التنزيل («دمج الصوت عند التصدير»).
 * الموسيقى تُشغَّل فوق الفيديو أثناء العرض فقط، فالتنزيل يحتاج ملفاً واحداً يجمعهما.
 * يُجهَّز الملف مرة واحدة لكل (فيديو + إعدادات الصوت) ويُحفظ متغيراً للوسائط (mx<hash>)،
 * بنسخ صورة الفيديو كما هي (بلا إعادة ترميز) حتى يكفي خادم صغير.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { spawn } from "node:child_process";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { abs, ffprobe, openStored, persistFiles, run } from "./storage.js";

type Music = { trackId?: string; mediaId?: string; start?: number; end?: number; volume?: number };
export type MixEdit = { music?: Music; videoVolume?: number; videoMuted?: boolean };

const STATIC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../static");
const inflight = new Map<string, Promise<void>>();
let chain: Promise<unknown> = Promise.resolve();

/** اسم المتغير المحفوظ: يتغير إذا تغيرت الموسيقى أو مستويات الصوت */
export function mixVariant(e: MixEdit): string {
  const m = e.music ?? {};
  const sig = JSON.stringify([m.trackId ?? null, m.mediaId ?? null, m.start ?? 0, m.end ?? null, m.volume ?? 1, e.videoMuted ? 0 : e.videoVolume ?? 1]);
  return "mx" + crypto.createHash("sha256").update(sig).digest("hex").slice(0, 8);
}

/** يطلب التجهيز في الخلفية (طابور واحد، بلا تكرار لنفس الملف) */
export function requestMix(mediaId: string, edit: MixEdit): void {
  const v = mixVariant(edit), k = `${mediaId}:${v}`;
  if (inflight.has(k)) return;
  const job = chain.then(() => buildMix(mediaId, edit, v)).catch((e) => console.error("reel mix failed", mediaId, (e as Error).message))
    .finally(() => inflight.delete(k));
  chain = job;
  inflight.set(k, job);
}
export const mixInFlight = (mediaId: string, edit: MixEdit) => inflight.has(`${mediaId}:${mixVariant(edit)}`);

async function download(key: string, to: string) {
  const f = await openStored(key);
  if (!f) throw new Error("source_missing");
  await pipeline(f.stream, fs.createWriteStream(to));
}

/** مسار ملف الموسيقى محلياً: مقطع مدمج من /static، أو ملف صوتي مرفوع (مكتبة الإدارة أو صاحب الريلز) */
export async function musicFile(m: Music, dir: string): Promise<string | null> {
  let mediaId = m.mediaId ?? null;
  if (m.trackId) {
    const [t] = await db.select().from(schema.musicTracks).where(eq(schema.musicTracks.id, m.trackId));
    if (!t) return null;
    if (t.srcPath) {
      const p = path.resolve(STATIC_ROOT, t.srcPath);
      return p.startsWith(STATIC_ROOT + path.sep) && fs.existsSync(p) ? p : null;
    }
    mediaId = t.mediaId;
  }
  if (!mediaId) return null;
  const [a] = await db.select().from(schema.media).where(eq(schema.media.id, mediaId));
  if (!a || a.status !== "ready") return null;
  const key = a.variants?.audio ?? a.storageKey;
  const to = path.join(dir, "music" + (path.extname(key) || ".m4a"));
  await download(key, to);
  return to;
}

async function buildMix(mediaId: string, edit: MixEdit, variant: string) {
  const [v] = await db.select().from(schema.media).where(eq(schema.media.id, mediaId));
  if (!v || v.kind !== "video" || v.status !== "ready" || v.variants?.[variant]) return;
  const srcKey = v.variants?.mp4 ?? v.variants?.video ?? v.storageKey;
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "whsto-mix-"));
  try {
    const video = path.join(tmp, "video.mp4");
    await download(srcKey, video);
    const music = await musicFile(edit.music ?? {}, tmp);
    if (!music) return;
    const probe = await ffprobe(video);
    const hasAudio = (probe.streams as Array<{ codec_type?: string }>).some((s) => s.codec_type === "audio");
    const m = edit.music ?? {};
    const mv = Math.max(0, Math.min(1, m.volume ?? 1)), vv = edit.videoMuted ? 0 : Math.max(0, Math.min(1, edit.videoVolume ?? 1));
    const cut = ["-ss", String(m.start ?? 0), ...(m.end !== undefined ? ["-to", String(m.end)] : [])];
    // الموسيقى تُمدّ بصمت حتى نهاية الفيديو، والمدة النهائية مدة الفيديو
    const filter = hasAudio && vv > 0
      ? `[1:a]volume=${mv},apad[m];[0:a]volume=${vv}[v];[v][m]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[a]`
      : `[1:a]volume=${mv},apad[a]`;
    const key = `mix/${mediaId}/${variant}.mp4`;
    await fsp.mkdir(path.dirname(abs(key)), { recursive: true });
    await run("ffmpeg", ["-y", "-i", video, ...cut, "-i", music, "-filter_complex", filter, "-map", "0:v:0", "-map", "[a]",
      "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest", "-movflags", "+faststart", abs(key)], 5 * 60_000);
    await persistFiles([key], `mix/${mediaId}`);
    // دمج ذري مع المتغيرات الحالية (لا يمحو متغيراً أُضيف بالتوازي)
    await db.update(schema.media).set({ variants: sql`coalesce(${schema.media.variants}, '{}'::jsonb) || ${JSON.stringify({ [variant]: key })}::jsonb` }).where(eq(schema.media.id, mediaId));
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}
/** للاختبارات: انتظار انتهاء الطابور */
export const drainMixes = () => chain;

/**
 * شكل الموجة للمقطع الصوتي (قمم مُطبَّعة 0..1) لعرضه في شريط قص الموسيقى في الموقع والتطبيق.
 * يُحسب مرة واحدة من الخادم (ffmpeg) ويُحفظ في الذاكرة؛ الأجهزة لا تحتاج فك ترميز الصوت.
 */
const peaksCache = new Map<string, number[]>();
export async function waveformPeaks(m: Music, buckets = 120): Promise<number[] | null> {
  const ck = `${m.trackId ?? ""}:${m.mediaId ?? ""}:${buckets}`;
  const hit = peaksCache.get(ck);
  if (hit) return hit;
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "whsto-wave-"));
  try {
    const file = await musicFile(m, tmp);
    if (!file) return null;
    // صوت أحادي 1000 عينة/ث يكفي للقمم ويبقى صغيراً في الذاكرة (10 دقائق ≈ 1.2MB)
    const pcm = await new Promise<Buffer>((resolve, reject) => {
      const p = spawn("ffmpeg", ["-v", "error", "-i", file, "-t", "600", "-ac", "1", "-ar", "1000", "-f", "s16le", "-"]);
      const out: Buffer[] = [];
      const timer = setTimeout(() => p.kill("SIGKILL"), 60_000);
      p.stdout.on("data", (d: Buffer) => out.push(d));
      p.on("error", reject);
      p.on("close", (code) => { clearTimeout(timer); code === 0 ? resolve(Buffer.concat(out)) : reject(new Error("waveform_failed")); });
    });
    const n = Math.floor(pcm.length / 2);
    if (!n) return null;
    const per = Math.max(1, Math.floor(n / buckets));
    const peaks: number[] = [];
    for (let b = 0; b < buckets && b * per < n; b++) {
      let mx = 0;
      for (let i = b * per; i < Math.min(n, (b + 1) * per); i++) mx = Math.max(mx, Math.abs(pcm.readInt16LE(i * 2)));
      peaks.push(mx);
    }
    const top = Math.max(1, ...peaks);
    const norm = peaks.map((x) => Math.round((x / top) * 100) / 100);
    if (peaksCache.size > 300) peaksCache.delete(peaksCache.keys().next().value!);
    peaksCache.set(ck, norm);
    return norm;
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}
