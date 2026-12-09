import type { FastifyInstance } from "fastify";
import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.js";
import { requireVerified, me, optionalAuth } from "../lib/auth.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { abs, ensureDir, ffprobe, mimeOf, openStored, verifyMediaSig, publicMediaUrl, signedMediaUrl } from "../lib/storage.js";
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

export function mediaView(m: typeof M.$inferSelect) {
  const url = (v: string) => (m.isPrivate ? signedMediaUrl(m.id, v) : publicMediaUrl(m.id, v));
  const urls: Record<string, string> = {};
  for (const k of Object.keys(m.variants ?? {})) urls[k] = url(k);
  // سبب الفشل للعميل: تعذّر الحفظ في الخادم (ليس ذنب الملف) أو ملف لم تمكن معالجته
  const failReason = m.status === "failed" ? (m.error?.startsWith("storage:") ? "storage_unavailable" : "media_failed") : undefined;
  return { id: m.id, kind: m.kind, status: m.status, mime: m.mime, width: m.width, height: m.height, durationMs: m.durationMs, urls, ...(failReason ? { failReason } : {}) };
}

export default async function mediaRoutes(app: FastifyInstance) {
  app.post("/media", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const q = parse(z.object({ private: z.enum(["true", "false"]).default("false"), purpose: z.enum(["post", "message", "story", "avatar", "verification", "love", "ad", "community", "sticker"]).default("post") }), req.query);
    const file = await req.file();
    if (!file) throw badRequest("no_file");
    const id = crypto.randomUUID();
    const d = new Date();
    const dir = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${id}`;
    const tmpKey = `${dir}/upload.bin`;
    await ensureDir(tmpKey);
    await pipeline(file.file, fs.createWriteStream(abs(tmpKey)));
    if (file.file.truncated) { await fsp.rm(abs(dir), { recursive: true, force: true }); throw badRequest("file_too_large"); }
    const fh = await fsp.open(abs(tmpKey), "r");
    const head = Buffer.alloc(32);
    await fh.read(head, 0, 32, 0);
    await fh.close();
    const t = sniff(head);
    const allowDocs = q.purpose === "verification" || q.purpose === "message";
    if (!t || (t.kind === "document" && !allowDocs)) { await fsp.rm(abs(dir), { recursive: true, force: true }); throw badRequest("unsupported_file_type"); }
    const key = `${dir}/original.${t.ext}`;
    await fsp.rename(abs(tmpKey), abs(key));
    if (t.kind === "video" || t.kind === "audio") {
      try {
        const p = await ffprobe(abs(key));
        const dur = Number(p.format.duration ?? 0);
        if (q.purpose === "story" && dur > 60) throw new Error("too_long");
        if (dur > 15 * 60) throw new Error("too_long");
      } catch (e) {
        await fsp.rm(abs(dir), { recursive: true, force: true });
        throw badRequest((e as Error).message === "too_long" ? "media_too_long" : "corrupt_media");
      }
    }
    const { size } = await fsp.stat(abs(key));
    const isPrivate = q.private === "true" || ["verification", "love", "message"].includes(q.purpose);
    const [row] = await db.insert(M).values({
      id, ownerId: me(req).id, kind: t.kind === "document" ? "document" : t.kind, mime: t.mime, size, storageKey: key, isPrivate,
    }).returning();
    enqueueMedia(row.id);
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
  app.get("/media/:id/:variant", async (req, reply) => {
    const { id, variant } = parse(z.object({ id: z.string().uuid(), variant: z.string().regex(/^[a-z0-9]{1,12}$/) }), req.params);
    const { exp, sig } = req.query as { exp?: string; sig?: string };
    const [m] = await db.select().from(M).where(eq(M.id, id));
    if (!m) throw notFound();
    if (m.isPrivate) {
      let ok = verifyMediaSig(id, variant, exp, sig);
      if (!ok && m.kind === "document") ok = false;
      if (!ok) throw forbidden("invalid_signature");
    }
    const key = variant === "original" ? m.storageKey : m.variants?.[variant];
    if (!key) throw notFound();
    reply.header("Content-Type", mimeOf(key));
    reply.header("Accept-Ranges", "bytes");
    reply.header("Cache-Control", m.isPrivate ? "private, max-age=600" : "public, max-age=31536000, immutable");
    reply.header("X-Content-Type-Options", "nosniff");
    if (m.kind === "document") reply.header("Content-Disposition", "attachment");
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
