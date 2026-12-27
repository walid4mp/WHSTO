/**
 * أصول الهدايا التي يرفعها المدير: أيقونة (PNG/WebP/JPEG) أو حركة (SVGA 2.0 أو WebP متحركة) أو صوت MP3.
 * يُفحص المحتوى الفعلي للملف (لا الامتداد)، وتُحفظ بأسماء عشوائية ثابتة فتُخزَّن مؤقتاً بلا انتهاء.
 */
import crypto from "node:crypto";
import fsp from "node:fs/promises";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { inspectSvga, sniff } from "@whsto/svga";
import { config } from "../config.js";
import { badRequest, notFound, AppError } from "./errors.js";
import { abs, ensureDir, mimeOf, s3, StorageWriteError } from "./storage.js";

const MAX = { icon: 1 * 1024 * 1024, animation: 8 * 1024 * 1024, sound: 2 * 1024 * 1024 } as const;
const PREFIX = "gift-assets";

export function validateGiftAsset(kind: "icon" | "animation" | "sound", b: Uint8Array): { ext: string; meta: Record<string, unknown> } {
  if (b.length > MAX[kind]) throw new AppError(413, "file_too_large", undefined, { maxMb: MAX[kind] / 1024 / 1024 });
  if (kind === "icon") {
    const t = sniff(b);
    if (t !== "png" && t !== "webp" && t !== "jpeg") throw badRequest("unsupported_file_type");
    return { ext: t === "jpeg" ? "jpg" : t, meta: {} };
  }
  if (kind === "sound") {
    if (sniff(b) !== "mp3") throw badRequest("audio_required");
    return { ext: "mp3", meta: {} };
  }
  // حركة WebP متحركة (مثل هدايا Noto): تُعرض كصورة متحركة على مسرح الهدايا
  if (sniff(b) === "webp") return { ext: "webp", meta: { format: "webp" } };
  let info: ReturnType<typeof inspectSvga>;
  try { info = inspectSvga(b); } catch (e) {
    const code = (e as Error).message;
    throw badRequest(code === "svga_v1_unsupported" ? "svga_v1_unsupported" : "svga_invalid");
  }
  // المشغّل يدعم الصور المتحركة إطاراً بإطار والتحويلات؛ الأشكال المتجهة والأقنعة تُرفض حتى لا تظهر الهدية ناقصة
  if (info.unsupported.shapes || info.unsupported.matte || info.unsupported.clip) throw badRequest("svga_features_unsupported", undefined, info.unsupported);
  if (info.badImage) throw badRequest("svga_invalid");
  if (info.durationMs > 20_000 || info.frames > 1200) throw badRequest("animation_too_long");
  return { ext: "svga", meta: { durationMs: info.durationMs, width: info.width, height: info.height, fps: info.fps, frames: info.frames, hasAudio: info.hasAudio } };
}

export async function storeGiftAsset(buf: Buffer, ext: string) {
  const name = `${crypto.randomUUID()}.${ext}`;
  const key = `${PREFIX}/${name}`;
  if (s3) {
    try { await s3.send(new PutObjectCommand({ Bucket: config.S3_BUCKET, Key: key, Body: buf, ContentType: ext === "svga" ? "application/octet-stream" : mimeOf(key), CacheControl: "public, max-age=31536000, immutable" })); }
    catch (e) { throw new StorageWriteError(e); }
  } else { await ensureDir(key); await fsp.writeFile(abs(key), buf); }
  return `/v1/gift-assets/${name}`;
}

export async function readGiftAsset(name: string): Promise<{ body: Buffer; type: string }> {
  if (!/^[0-9a-f-]{36}\.(svga|png|webp|jpg|mp3)$/.test(name)) throw notFound();
  const key = `${PREFIX}/${name}`;
  const type = name.endsWith(".svga") ? "application/octet-stream" : mimeOf(key);
  if (s3) {
    try {
      const r = await s3.send(new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
      return { body: Buffer.from(await r.Body!.transformToByteArray()), type };
    } catch { throw notFound(); }
  }
  try { return { body: await fsp.readFile(abs(key)), type }; } catch { throw notFound(); }
}
