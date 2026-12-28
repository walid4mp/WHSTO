import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import type { Readable } from "node:stream";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, DeleteObjectsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "../config.js";
import { hmac, safeEqual } from "./crypto.js";

export const storageRoot = path.resolve(config.STORAGE_DIR);
fs.mkdirSync(storageRoot, { recursive: true });

export const abs = (key: string) => {
  const p = path.resolve(storageRoot, key);
  if (!p.startsWith(storageRoot + path.sep)) throw new Error("path_traversal");
  return p;
};
export async function ensureDir(key: string) { await fsp.mkdir(path.dirname(abs(key)), { recursive: true }); }

/** روابط موقّعة للوسائط الخاصة */
/** رابط موقّع مؤقت. noStore: للمحتوى المحمي (رسائل مؤقتة) يُخدَم بلا تخزين في ذاكرة المتصفح أو الوسطاء */
export function signedMediaUrl(mediaId: string, variant: string, ttlSec = 3600, noStore = false) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = hmac(`${mediaId}:${variant}:${exp}${noStore ? ":ns" : ""}`).slice(0, 32);
  return `${config.PUBLIC_API_URL}/v1/media/${mediaId}/${variant}?exp=${exp}&sig=${sig}${noStore ? "&ns=1" : ""}`;
}
export function verifyMediaSig(mediaId: string, variant: string, exp?: string, sig?: string, noStore = false) {
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  return safeEqual(hmac(`${mediaId}:${variant}:${exp}${noStore ? ":ns" : ""}`).slice(0, 32), sig);
}
export const publicMediaUrl = (mediaId: string, variant: string) => `${config.PUBLIC_API_URL}/v1/media/${mediaId}/${variant}`;

/* ── ffmpeg/ffprobe: المسار المخصص، ثم الموجود في PATH، ثم النسخة المضمّنة مع الحزمة (لخوادم بلا ffmpeg مثل Render) ── */
const require = createRequire(import.meta.url);
const onPath = (bin: string) => spawnSync(bin, ["-version"], { stdio: "ignore" }).status === 0;
function resolveBin(bin: "ffmpeg" | "ffprobe"): string {
  const custom = bin === "ffmpeg" ? config.FFMPEG_PATH : config.FFPROBE_PATH;
  if (custom) return custom;
  if (onPath(bin)) return bin;
  try {
    const p = bin === "ffmpeg" ? (require("ffmpeg-static") as string) : (require("@ffprobe-installer/ffprobe") as { path: string }).path;
    // pnpm لا يشغّل سكربت تثبيت ffprobe الذي يضبط صلاحية التنفيذ
    try { fs.accessSync(p, fs.constants.X_OK); } catch { fs.chmodSync(p, 0o755); }
    return p;
  } catch { return bin; }
}
const bins: Partial<Record<string, string>> = {};
const binFor = (cmd: string) => (cmd === "ffmpeg" || cmd === "ffprobe" ? (bins[cmd] ??= resolveBin(cmd)) : cmd);

export function run(cmd: string, args: string[], timeoutMs = 10 * 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(binFor(cmd), args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const t = setTimeout(() => { p.kill("SIGKILL"); reject(new Error("timeout")); }, timeoutMs);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => { clearTimeout(t); reject(e); });
    p.on("close", (code) => { clearTimeout(t); code === 0 ? resolve(out) : reject(new Error(err.slice(-500))); });
  });
}

export async function ffprobe(file: string) {
  const out = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], 60_000);
  return JSON.parse(out) as { format: { duration?: string; format_name: string }; streams: Array<{ codec_type: string; width?: number; height?: number }> };
}

/* ── تخزين دائم متوافق مع S3 ──
 * المعالجة (sharp/ffmpeg) تتم على القرص المحلي، ثم تُرفع الملفات الناتجة إلى الحاوية وتُحذف النسخة المحلية.
 * بدون إعدادات S3 تبقى الملفات محلياً (مناسب للتطوير أو لخادم بقرص دائم). */
export const s3: S3Client | null = config.S3_BUCKET && config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY
  ? new S3Client({
    region: config.S3_REGION, endpoint: config.S3_ENDPOINT, forcePathStyle: !!config.S3_ENDPOINT,
    credentials: { accessKeyId: config.S3_ACCESS_KEY_ID, secretAccessKey: config.S3_SECRET_ACCESS_KEY },
  })
  : null;

const MIME: Record<string, string> = { webp: "image/webp", jpg: "image/jpeg", png: "image/png", gif: "image/gif", mp4: "video/mp4", m4a: "audio/mp4", pdf: "application/pdf", webm: "video/webm", ogg: "audio/ogg", mp3: "audio/mpeg", wav: "audio/wav", heic: "image/heic" };
export const mimeOf = (key: string) => MIME[path.extname(key).slice(1).toLowerCase()] ?? "application/octet-stream";

/** رمز خطأ التخزين للسجلات والتشخيص (اسم الخطأ ورمز HTTP فقط، بلا مفاتيح ولا عناوين) */
export function storageErrorCode(e: unknown) {
  const err = e as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  const status = err.$metadata?.httpStatusCode;
  return `${err.name ?? err.Code ?? "Error"}${status ? ` (${status})` : ""}`;
}
/** فشل الحفظ في التخزين الدائم: مشكلة في الخادم لا في ملف المستخدم */
export class StorageWriteError extends Error {
  constructor(cause: unknown) {
    super(`storage: ${(cause as Error)?.message ?? "write failed"} [${storageErrorCode(cause)}]`, { cause });
    this.name = "StorageWriteError";
  }
}

/** رفع ملفات جاهزة إلى التخزين الدائم ثم حذف المجلد المحلي */
export async function persistFiles(keys: string[], localDir: string) {
  if (!s3) return;
  for (const key of new Set(keys)) {
    const body = await fsp.readFile(abs(key));
    try {
      await s3.send(new PutObjectCommand({ Bucket: config.S3_BUCKET, Key: key, Body: body, ContentType: mimeOf(key) }));
    } catch (e) { throw new StorageWriteError(e); }
  }
  await fsp.rm(abs(localDir), { recursive: true, force: true });
}

/**
 * فحص فعلي للتخزين الدائم: كتابة ملف صغير ثم قراءته ثم حذفه.
 * النتيجة قيم منطقية ورمز الخطأ فقط (بلا مفاتيح ولا اسم الحاوية).
 * القراءة تُختبر حتى إن فشلت الكتابة: الرد "غير موجود" يثبت أن المفتاح يملك صلاحية القراءة.
 */
let storageCheck: { at: number; body: Record<string, unknown> } | null = null;
export async function storageHealth(maxAgeMs?: number) {
  if (!s3) return { driver: "local_disk", persistent: false };
  // النجاح يُخزَّن 10 دقائق والفشل دقيقة واحدة (لا يكتب الفحص في الحاوية أكثر من ذلك)
  if (storageCheck && Date.now() - storageCheck.at < (maxAgeMs ?? (storageCheck.body.ok ? 10 * 60_000 : 60_000))) return storageCheck.body;
  const key = `health/probe-${process.pid}-${Date.now()}.txt`;
  const t0 = Date.now();
  const steps: { write?: boolean; read?: boolean; delete?: boolean } = {};
  const errors: Record<string, string> = {};
  try {
    await s3.send(new PutObjectCommand({ Bucket: config.S3_BUCKET, Key: key, Body: "ok", ContentType: "text/plain" }));
    steps.write = true;
  } catch (e) { steps.write = false; errors.write = storageErrorCode(e); }
  try {
    const r = await s3.send(new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key }));
    steps.read = (await r.Body?.transformToString()) === "ok";
  } catch (e) {
    const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    // لم يُكتب الملف: "غير موجود" يعني أن القراءة مسموحة
    steps.read = !steps.write && ((e as { name?: string }).name === "NoSuchKey" || status === 404);
    if (!steps.read) errors.read = storageErrorCode(e);
  }
  if (steps.write) {
    try { await s3.send(new DeleteObjectCommand({ Bucket: config.S3_BUCKET, Key: key })); steps.delete = true; }
    catch (e) { steps.delete = false; errors.delete = storageErrorCode(e); }
  }
  const ok = !!(steps.write && steps.read && steps.delete);
  const body = { driver: "s3", ok, ...steps, latencyMs: Date.now() - t0, ...(Object.keys(errors).length ? { errors } : {}) };
  storageCheck = { at: Date.now(), body };
  return body;
}

/** فتح ملف للقراءة (محلياً أولاً ثم من التخزين الدائم) مع دعم Range */
export async function openStored(key: string, range?: { start: number; end?: number }): Promise<{ stream: Readable; size: number; start: number; end: number } | null> {
  const local = await fsp.stat(abs(key)).catch(() => null);
  if (local) {
    const start = range?.start ?? 0, end = Math.min(range?.end ?? local.size - 1, local.size - 1);
    return { stream: fs.createReadStream(abs(key), { start, end }), size: local.size, start, end };
  }
  if (!s3) return null;
  try {
    const r = await s3.send(new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key, Range: range ? `bytes=${range.start}-${range.end ?? ""}` : undefined }));
    const total = r.ContentRange ? Number(r.ContentRange.split("/")[1]) : Number(r.ContentLength ?? 0);
    const start = range?.start ?? 0;
    const end = start + Number(r.ContentLength ?? total) - 1;
    return { stream: r.Body as Readable, size: total, start, end };
  } catch (e) {
    const code = (e as { name?: string; $metadata?: { httpStatusCode?: number } });
    if (code.name === "NoSuchKey" || code.$metadata?.httpStatusCode === 404) return null;
    if (code.$metadata?.httpStatusCode === 416) throw Object.assign(new Error("range_not_satisfiable"), { statusCode: 416 });
    throw e;
  }
}

/**
 * رابط موقّع مؤقت للملف مباشرة من التخزين الدائم (R2/S3)، حتى يُبث الفيديو من هناك
 * بدل أن يمرّ كل بايت عبر خادم Render الصغير. يعيد null إن كان الملف محلياً أو لا يوجد تخزين دائم.
 */
export async function directStoredUrl(key: string, ttlSec: number): Promise<string | null> {
  if (!s3 || config.MEDIA_REDIRECT === "0") return null;
  if (await fsp.stat(abs(key)).catch(() => null)) return null;
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: config.S3_BUCKET, Key: key, ResponseContentType: mimeOf(key) }), { expiresIn: ttlSec });
}

/** حذف كل ملفات وسيط (المجلد المحلي ونظيره في التخزين الدائم) */
export async function removeStoredDir(dir: string) {
  await fsp.rm(abs(dir), { recursive: true, force: true });
  if (!s3) return;
  const list = await s3.send(new ListObjectsV2Command({ Bucket: config.S3_BUCKET, Prefix: `${dir}/` }));
  const objs = (list.Contents ?? []).map((o) => ({ Key: o.Key! }));
  if (objs.length) await s3.send(new DeleteObjectsCommand({ Bucket: config.S3_BUCKET, Delete: { Objects: objs } }));
}
