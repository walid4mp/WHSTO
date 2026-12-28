/**
 * رفع الوسائط في الموقع: فحص قبل الإرسال (النوع، الحجم، مدة الفيديو)، نسبة تقدم، إلغاء، إعادة محاولة،
 * وانتظار تجهيز الملف في الخادم. الملف يبقى في الذاكرة فإعادة المحاولة لا تحتاج إعادة الاختيار.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, upload, type MediaRef } from "./api";
import { optimizeVideo } from "./video-optimize";

export type Purpose = "post" | "reel" | "story" | "message" | "avatar" | "love" | "verification" | "avatar_anim" | "profile_bg" | "voice";
export const isCancelled = (e: unknown) => e instanceof ApiError && e.code === "upload_cancelled";
const isTransient = (e: unknown) => e instanceof ApiError && (e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500);

/** ينتظر انتهاء معالجة الوسائط على الخادم؛ الانقطاع العابر أثناء الانتظار لا يُفشل الرفع */
export async function waitReady(id: string, timeoutMs = 180_000, signal?: AbortSignal): Promise<MediaRef> {
  const t0 = Date.now();
  for (;;) {
    if (signal?.aborted) throw new ApiError(0, "upload_cancelled", "cancelled");
    try {
      const { media } = await api<{ media: MediaRef }>(`/media/${id}`, { signal });
      if (media.status === "ready") return media;
      // failReason: storage_unavailable أو media_lost أو media_failed
      if (media.status === "failed") throw new ApiError(422, media.failReason ?? "media_failed", "media_failed");
    } catch (e) {
      if (signal?.aborted || (e as Error).name === "AbortError") throw new ApiError(0, "upload_cancelled", "cancelled");
      if (!isTransient(e)) throw e;
    }
    if (Date.now() - t0 > timeoutMs) throw new ApiError(408, "media_not_ready", "media_timeout");
    await new Promise((r) => setTimeout(r, 1500));
  }
}

type Limits = { maxUploadMb: number; maxVideoSec: Record<string, number> };
const DEFAULT_LIMITS: Limits = { maxUploadMb: 200, maxVideoSec: { post: 900, reel: 180, story: 60, message: 900 } };
let cached: Limits | null = null;
export async function getLimits(): Promise<Limits> {
  if (cached) return cached;
  try { cached = await api<Limits>("/media/limits"); return cached; } catch { return DEFAULT_LIMITS; }
}
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|3gp)$/i, IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif)$/i;
export const kindOf = (f: File): "image" | "video" | "other" =>
  f.type.startsWith("video/") || (!f.type && VIDEO_EXT.test(f.name)) ? "video" : f.type.startsWith("image/") || (!f.type && IMAGE_EXT.test(f.name)) ? "image" : "other";

/** مدة الفيديو من بياناته الوصفية في المتصفح (null إن تعذرت قراءتها، والخادم يفحص على أي حال) */
export function videoDurationSec(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    let done = false;
    const end = (d: number | null) => { if (done) return; done = true; URL.revokeObjectURL(url); resolve(d); };
    v.preload = "metadata";
    v.onloadedmetadata = () => end(Number.isFinite(v.duration) ? v.duration : null);
    v.onerror = () => end(null);
    setTimeout(() => end(null), 5000);
    v.src = url;
  });
}

/** يفحص الملف قبل الرفع ويعيد خطأً برمز الخادم نفسه أو null */
export async function checkFile(f: File, purpose: Purpose): Promise<ApiError | null> {
  const l = await getLimits();
  const kind = kindOf(f);
  const docsOk = purpose === "message" || purpose === "verification";
  if (kind === "other" && !docsOk) return new ApiError(400, "unsupported_file_type", "unsupported");
  if (kind === "video" && (purpose === "avatar" || purpose === "love")) return new ApiError(400, "unsupported_file_type", "unsupported");
  if (purpose === "reel" && kind !== "video") return new ApiError(400, "video_post_requires_one_video", "reel_needs_video");
  if (f.size > l.maxUploadMb * 1024 * 1024) return new ApiError(413, "file_too_large", "too_large", { maxMb: l.maxUploadMb, sizeMb: Math.ceil(f.size / 1048576) });
  if (kind === "video") {
    const maxSec = l.maxVideoSec[purpose] ?? l.maxVideoSec.post ?? 900;
    const d = await videoDurationSec(f);
    if (d && d > maxSec + 0.5) return new ApiError(400, "media_too_long", "too_long", { maxSec, durationSec: Math.round(d) });
  }
  return null;
}

/** ميزة 4K للحساب الحالي (من باقته، والمالك يملكها دائماً)؛ تُحفظ 5 دقائق، وعند الخطأ نكتفي بـ1080p */
let perks: { at: number; uhd: boolean } | null = null;
async function videoTier() {
  if (perks && Date.now() - perks.at < 5 * 60_000) return { uhd: perks.uhd };
  const uhd = await api<{ video4k: boolean }>("/me/video-perks").then((r) => !!r.video4k).catch(() => false);
  perks = { at: Date.now(), uhd };
  return { uhd };
}

/** رفع ملف وانتظار تجهيزه، مع التقدم والإلغاء (للشاشات التي ترفع ملفاً واحداً) */
const OPTIMIZE_FOR = new Set(["reel", "story", "post", "message"]);
/** الفيديو الثقيل يُحسَّن على الجهاز أولاً (التقدم 0→30٪ للتحسين ثم 30→100٪ للرفع) */
async function prepare(file: File, purpose: string | undefined, o: { onProgress?: (f: number) => void; signal?: AbortSignal }) {
  if (kindOf(file) !== "video" || !OPTIMIZE_FOR.has(purpose ?? "")) return { file, onProgress: o.onProgress };
  const out = await optimizeVideo(file, { signal: o.signal, tier: await videoTier(), onProgress: (p) => o.onProgress?.(Math.min(0.3, p * 0.3)) });
  if (out === file) return { file, onProgress: o.onProgress };
  return { file: out, onProgress: o.onProgress && ((p: number) => o.onProgress!(p >= 1 ? 1 : 0.3 + p * 0.7)) };
}

export async function uploadReady(file: File, query: Record<string, string>, o: { onProgress?: (f: number) => void; signal?: AbortSignal } = {}) {
  const prep = await prepare(file, query.purpose, o);
  file = prep.file;
  const up = await upload(file, query, { ...o, onProgress: prep.onProgress });
  return up.media.status === "ready" ? up.media : waitReady(up.media.id, kindOf(file) === "video" ? 30 * 60_000 : 3 * 60_000, o.signal);
}

export type UpState = "preparing" | "uploading" | "processing" | "ready" | "error";
export type UpItem = { key: string; file: File; preview: string; kind: "image" | "video" | "other"; state: UpState; progress: number; media?: MediaRef; error?: unknown };

export function useUploads(purpose: Purpose, opts: { max?: number; query?: Record<string, string> } = {}) {
  const [items, setItemsState] = useState<UpItem[]>([]);
  // نسخة متزامنة من القائمة تقرؤها الدوال بين نقرتين قبل أن تتحدث الحالة (تُكتب مع الحالة دائماً، لا أثناء العرض)
  const ref = useRef<UpItem[]>([]);
  const ctls = useRef(new Map<string, AbortController>());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; ctls.current.forEach((c) => c.abort()); ref.current.forEach((x) => URL.revokeObjectURL(x.preview)); }; }, []);
  const setItems = useCallback((next: UpItem[] | ((xs: UpItem[]) => UpItem[])) => {
    const v = typeof next === "function" ? next(ref.current) : next;
    ref.current = v;
    if (alive.current) setItemsState(v);
  }, []);
  const patch = (key: string, p: Partial<UpItem>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const run = useCallback(async (key: string, file: File) => {
    ctls.current.get(key)?.abort();
    const c = new AbortController();
    ctls.current.set(key, c);
    patch(key, { state: "preparing", progress: 0, error: undefined, media: undefined });
    try {
      const prep = await prepare(file, purpose, { signal: c.signal, onProgress: (p) => patch(key, { state: "preparing", progress: p }) });
      const shrunk = prep.file !== file;
      const up = await upload(prep.file, { purpose, ...opts.query }, { signal: c.signal, onProgress: (p) => patch(key, { state: "uploading", progress: shrunk ? 0.3 + p * 0.7 : p }) });
      patch(key, { state: "processing", progress: 1, media: up.media });
      const ready = up.media.status === "ready" ? up.media : await waitReady(up.media.id, kindOf(file) === "video" ? 30 * 60_000 : 3 * 60_000, c.signal);
      patch(key, { state: "ready", media: ready });
    } catch (e) {
      if (!isCancelled(e)) patch(key, { state: "error", error: e });
    } finally { if (ctls.current.get(key) === c) ctls.current.delete(key); }
  }, [purpose, opts.query]);

  const discard = (it: UpItem) => {
    ctls.current.get(it.key)?.abort();
    URL.revokeObjectURL(it.preview);
    if (it.media?.id) api(`/media/${it.media.id}`, { method: "DELETE" }).catch(() => {});
  };
  /** يضيف الملفات بعد فحصها؛ يعيد أول خطأ فحص ليعرضه المستدعي */
  const add = useCallback(async (files: File[], replace = false): Promise<unknown> => {
    let firstErr: unknown = null;
    const fresh: UpItem[] = [];
    for (const f of files) {
      const bad = await checkFile(f, purpose);
      if (bad) { firstErr ??= bad; continue; }
      fresh.push({ key: crypto.randomUUID(), file: f, preview: URL.createObjectURL(f), kind: kindOf(f), state: "preparing", progress: 0 });
    }
    if (!fresh.length) return firstErr;
    if (replace) ref.current.forEach(discard);
    const next = (replace ? fresh : [...ref.current, ...fresh]).slice(0, opts.max ?? 10);
    setItems(next);
    fresh.filter((f) => next.includes(f)).forEach((it) => void run(it.key, it.file));
    return firstErr;
  }, [purpose, run, opts.max]);
  const retry = useCallback((key: string) => { const it = ref.current.find((x) => x.key === key); if (it) void run(key, it.file); }, [run]);
  const retryFailed = useCallback(() => ref.current.filter((x) => x.state === "error").forEach((x) => void run(x.key, x.file)), [run]);
  const remove = useCallback((key: string) => { const it = ref.current.find((x) => x.key === key); if (it) discard(it); setItems((xs) => xs.filter((x) => x.key !== key)); }, []);
  /** بعد النشر: نفرغ القائمة دون حذف الوسائط (أصبحت جزءاً من المنشور) */
  const reset = useCallback(() => { ctls.current.forEach((c) => c.abort()); ctls.current.clear(); ref.current.forEach((x) => URL.revokeObjectURL(x.preview)); setItems([]); }, []);
  const clear = useCallback(() => { ref.current.forEach(discard); setItems([]); }, []);
  const pending = items.some((x) => x.state === "preparing" || x.state === "uploading" || x.state === "processing");
  const failed = items.filter((x) => x.state === "error");
  const ready = items.filter((x) => x.state === "ready" && x.media);
  return { items, add, retry, retryFailed, remove, reset, clear, pending, failed, ready };
}
