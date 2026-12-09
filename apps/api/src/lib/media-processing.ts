import sharp from "sharp";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { abs, ffprobe, persistFiles, removeStoredDir, run } from "./storage.js";

const M = schema.media;
const queue: string[] = [];
let running = 0;
const MAX_PARALLEL = 2;

export function enqueueMedia(id: string) { queue.push(id); pump(); }
function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const id = queue.shift()!;
    running++;
    processMedia(id).catch(() => {}).finally(() => { running--; pump(); });
  }
}
export async function resumePendingMedia() {
  const rows = await db.select({ id: M.id }).from(M).where(inArray(M.status, ["uploaded", "processing"]));
  rows.forEach((r) => enqueueMedia(r.id));
}
/** للاختبارات: انتظار انتهاء المعالجة */
export async function drainMedia() { while (queue.length || running) await new Promise((r) => setTimeout(r, 50)); }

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
    if (m.kind === "image") {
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
      const v = probe.streams.find((s) => s.codec_type === "video");
      const durationMs = Math.round(Number(probe.format.duration ?? 0) * 1000);
      const out = `${dir}/720.mp4`, poster = `${dir}/poster.jpg`;
      // تحويل إلى H.264/AAC بدقة حتى 720p مع faststart للبث التدريجي
      await run("ffmpeg", ["-y", "-i", src, "-vf", "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-profile:v", "main", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", abs(out)]);
      await run("ffmpeg", ["-y", "-ss", String(Math.min(1, durationMs / 2000)), "-i", src, "-frames:v", "1", "-vf", "scale=720:-2", abs(poster)]);
      await finish({ mp4: out, poster }, { width: v?.width, height: v?.height, durationMs });
    } else if (m.kind === "audio") {
      const src = abs(m.storageKey);
      const probe = await ffprobe(src);
      const out = `${dir}/audio.m4a`;
      await run("ffmpeg", ["-y", "-i", src, "-vn", "-c:a", "aac", "-b:a", "96k", abs(out)]);
      await finish({ audio: out }, { durationMs: Math.round(Number(probe.format.duration ?? 0) * 1000) });
    } else {
      await finish({ file: m.storageKey });
    }
  } catch (e) {
    const message = (e as Error).message ?? String(e);
    // سطر في السجل حتى يظهر سبب الفشل في سجلات Render (بلا بيانات المستخدم ولا أسرار)
    console.error(`[media] ${id} (${m.kind}) failed: ${message.slice(0, 300)}`);
    await db.update(M).set({ status: "failed", error: message.slice(0, 500) }).where(eq(M.id, id));
  }
}

export async function removeMediaFiles(storageKey: string) {
  await removeStoredDir(storageKey.replace(/\/[^/]+$/, ""));
}
