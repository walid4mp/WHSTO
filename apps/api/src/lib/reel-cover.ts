import fsp from "node:fs/promises";
import { eq } from "drizzle-orm";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { abs, ensureDir, persistFiles, run, s3 } from "./storage.js";

/**
 * غلاف الريلز المختار من المحرر: إطار من الفيديو في الثانية المختارة يصبح صورة الغلاف (poster) في كل مكان.
 * يُحفظ باسم متغيّر جديد (cv…) حتى لا تعرض الذاكرة المؤقتة (immutable) الغلاف القديم.
 */
export async function makeReelCover(mediaId: string, sec: number) {
  const M = schema.media;
  const [m] = await db.select().from(M).where(eq(M.id, mediaId));
  const variants = (m?.variants ?? {}) as Record<string, string>;
  const srcKey = variants.mp4;
  if (!m || m.kind !== "video" || m.status !== "ready" || !srcKey) return null;
  const t = Math.max(0, Math.min(sec, ((m.durationMs ?? 0) / 1000) - 0.1));
  const dir = srcKey.replace(/\/[^/]+$/, "");
  const name = "cv" + Date.now().toString(36).slice(-8);
  const outKey = `${dir}/${name}.jpg`;
  let local = abs(srcKey), tmp: string | null = null;
  try {
    await fsp.access(local);
  } catch {
    // الأصل في التخزين الدائم (R2/S3): نسخة مؤقتة محلية لاستخراج الإطار
    if (!s3) return null;
    tmp = `${dir}/cover-src.mp4`;
    await ensureDir(tmp);
    const r = await s3.send(new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: srcKey }));
    await fsp.writeFile(abs(tmp), Buffer.from(await r.Body!.transformToByteArray()));
    local = abs(tmp);
  }
  await ensureDir(outKey);
  await run("ffmpeg", ["-y", "-ss", t.toFixed(2), "-i", local, "-frames:v", "1", "-vf", "scale=720:-2", abs(outKey)], 2 * 60_000);
  if (tmp) await fsp.rm(abs(tmp), { force: true });
  // مع التخزين الدائم يُرفع الإطار ثم يُحذف المجلد المحلي المؤقت؛ مع القرص المحلي يبقى كما هو
  if (s3) await persistFiles([outKey], dir);
  const fresh = (await db.select({ v: M.variants }).from(M).where(eq(M.id, mediaId)))[0]?.v as Record<string, string> | undefined;
  const next = Object.fromEntries(Object.entries(fresh ?? variants).filter(([k]) => !/^cv[a-z0-9]+$/.test(k)));
  await db.update(M).set({ variants: { ...next, [name]: outKey } }).where(eq(M.id, mediaId));
  return name;
}
