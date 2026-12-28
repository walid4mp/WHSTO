import type { FastifyInstance } from "fastify";
import { isDownloadVariant } from "../lib/watermark.js";
import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.js";
import { requireVerified, me, optionalAuth } from "../lib/auth.js";
import { AppError, badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { config } from "../config.js";
import { abs, ensureDir, ffprobe, mimeOf, openStored, directStoredUrl, verifyMediaSig, publicMediaUrl, signedMediaUrl } from "../lib/storage.js";
import { perkSummary, type summarize } from "../lib/profile-perks.js";
import { enqueueMedia } from "../lib/media-processing.js";
import { parse } from "../lib/validate.js";
import { hasPermission } from "../lib/rbac.js";

const M = schema.media;

/** فحص نوع الملف من محتواه الفعلي (magic bytes) وليس من الامتداد */
function sniff(buf: Buffer): { kind: "image" | "video" | "audio" | "document"; mime: string; ext: string } | null {
  const hex = buf.subarray(0, 16).toString("hex");
  const ascii = buf.subarray(0, 16).toString("latin1");
  if (hex.startsWith("ffd8ff")) return { kind: "image", mime: "image/jpeg", ext: "jpg" };
  if (hex.startsWith("89504e47")) return { kind: "image", mime: "image/png", ext: "png" };
  if (ascii.startsWith("GIF8")) return { kind: "image", mime: "image/gif", ext: "gif" };
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return { kind: "image", mime: "image/webp", ext: "webp" };
  if (ascii.slice(4, 8) === "ftyp") {
    const brand = ascii.slice(8, 12);
    if (["heic", "heix", "mif1"].includes(brand)) return { kind: "image", mime: "image/heic", ext: "heic" };
    if (brand.startsWith("M4A")) return { kind: "audio", mime: "audio/mp4", ext: "m4a" };
    return { kind: "video", mime: brand.startsWith("qt") ? "video/quicktime" : "video/mp4", ext: "mp4" };
  }
  if (hex.startsWith("1a45dfa3")) return { kind: "video", mime: "video/webm", ext: "webm" };
  if (ascii.startsWith("OggS")) return { kind: "audio", mime: "audio/ogg", ext: "ogg" };
  if (ascii.startsWith("ID3") || hex.startsWith("fffb") || hex.startsWith("fff3")) return { kind: "audio", mime: "audio/mpeg", ext: "mp3" };
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WAVE") return { kind: "audio", mime: "audio/wav", ext: "wav" };
  if (ascii.startsWith("%PDF")) return { kind: "document", mime: "application/pdf", ext: "pdf" };
  return null;
}

export function mediaView(m: typeof M.$inferSelect, signed?: { ttlSec: number; noStore: boolean }) {
  const url = (v: string) => (signed ? signedMediaUrl(m.id, v, signed.ttlSec, signed.noStore) : m.isPrivate ? signedMediaUrl(m.id, v) : publicMediaUrl(m.id, v));
  const urls: Record<string, string> = {};
  for (const k of Object.keys(m.variants ?? {})) urls[k] = url(k);
  // غلاف الريلز المختار من المحرر يحل محل الإطار التلقائي
  const cv = Object.keys(m.variants ?? {}).filter((k) => /^cv[a-z0-9]+$/.test(k)).sort().pop();
  if (cv) { urls.poster = urls[cv]; delete urls[cv]; }
  // نسخ التنزيل (المدمجة بالموسيقى mx… وذات العلامة المائية wm…) تُعطى عبر مسار التنزيل فقط
  for (const k of Object.keys(urls)) if (isDownloadVariant(k)) delete urls[k];
  // سبب الفشل للعميل: تعذّر الحفظ في الخادم (ليس ذنب الملف) أو ملف لم تمكن معالجته
  const failReason = m.status === "failed" ? (m.error?.startsWith("storage:") ? "storage_unavailable" : m.error?.startsWith("media_lost") ? "media_lost" : m.error?.startsWith("not_animated") ? "not_animated" : m.error?.startsWith("animation_too_long") ? "animation_too_long" : "media_failed") : undefined;
  return { id: m.id, kind: m.kind, status: m.status, mime: m.mime, width: m.width, height: m.height, durationMs: m.durationMs, urls, ...(failReason ? { failReason } : {}) };
}

/** حدود الرفع المعلنة للتطبيق والموقع (حتى يرفضا الملف المخالف قبل إرساله) */
export const MAX_VIDEO_SEC = { voice: 10 * 60, post: 15 * 60, reel: 180, story: 60, message: 15 * 60, story_music: 10 * 60, avatar_anim: 6, profile_bg: 15 } as const;
const maxSecFor = (purpose: string) => MAX_VIDEO_SEC[purpose as keyof typeof MAX_VIDEO_SEC] ?? 15 * 60;

export default async function mediaRoutes(app: FastifyInstance) {
  app.get("/media/limits", async () => ({ maxUploadMb: config.MAX_UPLOAD_MB, maxVideoSec: MAX_VIDEO_SEC }));

  app.post("/media", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const q = parse(z.object({
      private: z.enum(["true", "false"]).default("false"),
      purpose: z.enum(["post", "reel", "message", "story", "avatar", "verification", "love", "ad", "community", "sticker", "story_music", "avatar_anim", "profile_bg", "voice", "product"]).default("post"),
      // قص الصورة المتحركة (نسب من 0 إلى 1): مركز المربع وطول ضلعه نسبةً إلى الضلع الأقصر
      cx: z.coerce.number().min(0).max(1).optional(), cy: z.coerce.number().min(0).max(1).optional(), cs: z.coerce.number().min(0.2).max(1).optional(),
    }), req.query);
    const t0 = Date.now();
    const reject = (code: string, status = 400, details?: Record<string, unknown>) => {
      req.log.warn({ purpose: q.purpose, code }, "media_upload_rejected");
      return new AppError(status, code, undefined, details);
    };
    if (q.purpose === "product" && !app.hasRoute({ method: "GET", url: "/v1/store/config" })) throw reject("store_disabled"); // المتجر معطّل: لا نخزّن صوراً لا يستخدمها أحد
    // الزينة المتحركة يمنحها المدير فقط: نرفض الرفع قبل أن نستهلك المعالجة
    let perkSum: ReturnType<typeof summarize> | null = null;
    if (q.purpose === "avatar_anim" || q.purpose === "profile_bg") {
      perkSum = await perkSummary(me(req).id);
      if (q.purpose === "avatar_anim" && !perkSum.animatedAvatar) throw reject("perk_required", 403, { perk: "animated_avatar" });
      if (q.purpose === "profile_bg" && !perkSum.backgroundKinds.some((k) => k === "video" || k === "animated_image")) throw reject("perk_required", 403, { perk: "animated_background" });
    }
    const file = await req.file();
    if (!file) throw reject("no_file");
    const id = crypto.randomUUID();
    const d = new Date();
    const dir = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${id}`;
    const cleanup = () => fsp.rm(abs(dir), { recursive: true, force: true }).catch(() => {});
    const tmpKey = `${dir}/upload.bin`;
    await ensureDir(tmpKey);
    try {
      await pipeline(file.file, fs.createWriteStream(abs(tmpKey)));
    } catch (e) {
      // انقطع الاتصال أثناء الرفع: لا نترك ملفاً ناقصاً على القرص
      await cleanup();
      req.log.warn({ purpose: q.purpose, err: (e as Error).message?.slice(0, 120) }, "media_upload_interrupted");
      throw e;
    }
    if (file.file.truncated) { await cleanup(); throw reject("file_too_large", 413, { maxMb: config.MAX_UPLOAD_MB }); }
    const fh = await fsp.open(abs(tmpKey), "r");
    const head = Buffer.alloc(32);
    await fh.read(head, 0, 32, 0);
    await fh.close();
    let t = sniff(head);
    const allowDocs = q.purpose === "verification" || q.purpose === "message";
    if (!t || (t.kind === "document" && !allowDocs)) { await cleanup(); throw reject("unsupported_file_type"); }
    if (q.purpose === "product" && t.kind !== "image") { await cleanup(); throw reject("image_required"); }
    if (q.purpose === "reel" && t.kind !== "video") { await cleanup(); throw reject("video_post_requires_one_video"); }
    // موسيقى القصة: ملف صوتي فقط
    if (q.purpose === "story_music" && t.kind !== "audio") { await cleanup(); throw reject("audio_required"); }
    // رسالة صوتية: صوت فقط. المتصفحات تسجّل webm/mp4 بلا صورة، فيُعاد تصنيفها صوتاً بعد التأكد من خلوّها من الفيديو
    if (q.purpose === "voice") {
      if (t.kind === "video") {
        let streams: Array<{ codec_type?: string }> = [];
        try { streams = (await ffprobe(abs(tmpKey))).streams; } catch { await cleanup(); throw reject("corrupt_media"); }
        if (streams.some((s) => s.codec_type === "video") || !streams.some((s) => s.codec_type === "audio")) { await cleanup(); throw reject("audio_required"); }
        t = { kind: "audio", mime: t.mime.replace("video/", "audio/"), ext: t.ext === "mp4" ? "m4a" : t.ext };
      }
      if (t.kind !== "audio") { await cleanup(); throw reject("audio_required"); }
    }
    if (q.purpose === "avatar_anim" || q.purpose === "profile_bg") {
      const animImg = t.kind === "image" && (t.mime === "image/gif" || t.mime === "image/webp");
      if (t.kind !== "video" && !animImg) { await cleanup(); throw reject("animated_media_required"); }
      if (q.purpose === "profile_bg" && !perkSum!.backgroundKinds.includes(t.kind === "video" ? "video" : "animated_image")) { await cleanup(); throw reject("background_kind_not_allowed", 403, { kind: t.kind === "video" ? "video" : "animated_image" }); }
    }
    const key = `${dir}/original.${t.ext}`;
    await fsp.rename(abs(tmpKey), abs(key));
    let durationMs: number | undefined;
    if (t.kind === "video" || t.kind === "audio") {
      let dur: number;
      try {
        const p = await ffprobe(abs(key));
        dur = Number(p.format.duration ?? 0);
        if (t.kind === "video" && !p.streams.some((s) => s.codec_type === "video")) throw new Error("no_video_stream");
      } catch {
        await cleanup();
        throw reject("corrupt_media");
      }
      const maxSec = maxSecFor(q.purpose);
      if (dur > maxSec + 0.5) { await cleanup(); throw reject("media_too_long", 400, { maxSec, durationSec: Math.round(dur) }); }
      // تسجيلات المتصفح المتدفقة بلا مدة في الترويسة: تُقاس بعد التحويل
      durationMs = Number.isFinite(dur) && dur > 0 ? Math.round(dur * 1000) : undefined;
    }
    const { size } = await fsp.stat(abs(key));
    const isPrivate = q.private === "true" || ["verification", "love", "message", "voice"].includes(q.purpose);
    const [row] = await db.insert(M).values({
      id, ownerId: me(req).id, kind: t.kind === "document" ? "document" : t.kind, mime: t.mime, size, storageKey: key, isPrivate, durationMs, purpose: q.purpose,
      processOpts: q.purpose === "avatar_anim" ? { cx: q.cx ?? 0.5, cy: q.cy ?? 0.5, cs: q.cs ?? 1 } : null,
    }).returning();
    req.log.info({ mediaId: id, kind: row.kind, sizeKb: Math.round(size / 1024), purpose: q.purpose, ms: Date.now() - t0 }, "media_uploaded");
    enqueueMedia(row.id, row.kind);
    return { media: mediaView(row) };
  });

  app.get("/media/:id", { preHandler: optionalAuth }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const [m] = await db.select().from(M).where(eq(M.id, id));
    if (!m) throw notFound();
    if (m.isPrivate && m.ownerId !== req.user?.id) throw forbidden();
    return { media: mediaView(m) };
  });

  // تقديم الملفات مع دعم Range للفيديو
  // ملفات الوسائط ثابتة: مشغّل الفيديو يرسل طلبات Range كثيرة، فلا تخضع لحد 300 طلب في الدقيقة العام
  app.get("/media/:id/:variant", { config: { rateLimit: { max: 3000, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { id, variant } = parse(z.object({ id: z.string().uuid(), variant: z.string().regex(/^[a-z0-9]{1,12}$/) }), req.params);
    const { exp, sig, ns } = req.query as { exp?: string; sig?: string; ns?: string };
    const [m] = await db.select().from(M).where(eq(M.id, id));
    if (!m) throw notFound();
    const noStore = ns === "1";
    if (m.isPrivate || noStore) {
      if (!verifyMediaSig(id, variant, exp, sig, noStore)) throw forbidden("invalid_signature");
    }
    const key = variant === "original" ? m.storageKey : m.variants?.[variant];
    if (!key) throw notFound();
    reply.header("Content-Type", mimeOf(key));
    reply.header("Accept-Ranges", "bytes");
    reply.header("Cache-Control", noStore ? "no-store" : m.isPrivate ? "private, max-age=600" : "public, max-age=31536000, immutable");
    reply.header("X-Content-Type-Options", "nosniff");
    if (m.kind === "document") reply.header("Content-Disposition", "attachment");
    // المشغّلات (طلب Range) للفيديو والصوت: تحويل إلى رابط موقّع من التخزين الدائم فيكون البث سريعاً وبلا تقطّع
    if (req.headers.range && (m.kind === "video" || m.kind === "audio") && !noStore) {
      const ttl = m.isPrivate ? 600 : 6 * 3600;
      const direct = await directStoredUrl(key, ttl).catch(() => null);
      if (direct) return reply.header("Cache-Control", `private, max-age=${Math.min(ttl - 120, 3600)}`).redirect(direct, 302);
    }
    const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
    const want = range && (range[1] || range[2]) ? { start: range[1] ? Number(range[1]) : 0, end: range[2] ? Number(range[2]) : undefined } : undefined;
    const f = await openStored(key, want).catch((e) => { if ((e as { statusCode?: number }).statusCode === 416) return "416" as const; throw e; });
    if (f === "416") return reply.status(416).send();
    if (!f) throw notFound("media_file_missing");
    if (want) {
      if (f.start > f.end || f.start >= f.size) { f.stream.destroy(); return reply.status(416).header("Content-Range", `bytes */${f.size}`).send(); }
      reply.status(206).header("Content-Range", `bytes ${f.start}-${f.end}/${f.size}`).header("Content-Length", f.end - f.start + 1);
      return reply.send(f.stream);
    }
    reply.header("Content-Length", f.size);
    return reply.send(f.stream);
  });

  app.delete("/media/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const [m] = await db.select().from(M).where(eq(M.id, id));
    if (!m) throw notFound();
    if (m.ownerId !== me(req).id && !hasPermission(me(req).adminRole, "content.moderate")) throw forbidden();
    // وسيط ما زال جزءاً من منشور أو قصة أو رسالة لا يُحذف من هنا (يُحذف بحذف المحتوى نفسه)
    const { mediaInUse } = await import("../lib/media-cleanup.js");
    if (await mediaInUse(id)) throw conflict("media_in_use");
    await db.delete(M).where(eq(M.id, id));
    // السجل حُذف فلم يعد الملف متاحاً لأحد (الحاوية خاصة والملفات تُقدَّم عبر الخادم فقط)؛
    // فشل حذف الملف نفسه من التخزين يُسجَّل ولا يُفشل طلب المستخدم
    const { removeMediaFiles } = await import("../lib/media-processing.js");
    await removeMediaFiles(m.storageKey).catch(async (e) => {
      const { storageErrorCode } = await import("../lib/storage.js");
      req.log.error(`[media] ${id} file removal failed: ${storageErrorCode(e)}`);
    });
    return { ok: true };
  });
}
