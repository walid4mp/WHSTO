/**
 * تحسين الفيديو الثقيل داخل المتصفح قبل رفعه (بمرمّز الجهاز نفسه عبر WebCodecs):
 * الفيديو الأكبر من 1080p أو بمعدل بتات مفرط (فيديو الهاتف 4K/60) أو بترميز لا يعمل في كل المتصفحات (HEVC/VP9)
 * يُحوَّل إلى H.264 بدقة حتى 1080p ونحو 6Mbps: جودة عالية، رفع أسرع، وتشغيل بلا تقطّع.
 * الخادم المجاني أضعف من أن يعيد ترميز كل فيديو بنفسه. وإن لم يدعم المتصفح ذلك يُرفع الأصل كما هو.
 */
import { ApiError } from "./api";

const MAX_SHORT = 1080, MAX_LONG = 1920;
const TARGET_BPS = 6_000_000, HEAVY_BPS = 10_000_000;
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export type VideoPlan = { needed: boolean; width: number; height: number; bitrate: number; reason: string };

/** هل يحتاج الفيديو إلى تحسين، وما الأبعاد ومعدل البتات المستهدف؟ (دالة صافية تسهل تجربتها) */
export function planVideo(meta: { codec: string | null; width: number; height: number; sizeBytes: number; durationSec: number }): VideoPlan {
  const { codec, width: w, height: h } = meta;
  const bps = meta.durationSec > 0 ? (meta.sizeBytes * 8) / meta.durationSec : 0;
  const short = Math.min(w, h), long = Math.max(w, h);
  const scale = Math.min(1, MAX_SHORT / short, MAX_LONG / long);
  const reason = codec !== "avc" ? "codec" : scale < 1 ? "resolution" : bps > HEAVY_BPS ? "bitrate" : "";
  return { needed: !!reason, width: even(w * scale), height: even(h * scale), bitrate: Math.round(bps ? Math.min(TARGET_BPS, bps * 0.9) : TARGET_BPS), reason };
}

export function canOptimizeVideo() {
  return typeof window !== "undefined" && "VideoEncoder" in window && "VideoDecoder" in window;
}

/** يعيد ملفاً محسّناً أو الملف الأصلي نفسه (لا يرمي خطأً إلا عند الإلغاء) */
export async function optimizeVideo(file: File, o: { onProgress?: (f: number) => void; signal?: AbortSignal } = {}): Promise<File> {
  if (!canOptimizeVideo()) return file;
  const cancelled = () => new ApiError(0, "upload_cancelled", "cancelled");
  let mb: typeof import("mediabunny");
  try { mb = await import("mediabunny"); } catch { return file; }
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const v = await input.getPrimaryVideoTrack();
    if (!v) return file;
    const durationSec = await input.computeDuration().catch(() => 0);
    const plan = planVideo({ codec: v.codec, width: v.displayWidth, height: v.displayHeight, sizeBytes: file.size, durationSec });
    if (!plan.needed) return file;
    if (!(await mb.canEncodeVideo("avc", { width: plan.width, height: plan.height, bitrate: plan.bitrate }).catch(() => false))) return file;
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target: new mb.BufferTarget() });
    const conv = await mb.Conversion.init({
      input, output,
      video: { width: plan.width, height: plan.height, fit: "contain", codec: "avc", bitrate: plan.bitrate, keyFrameInterval: 2, forceTranscode: true, hardwareAcceleration: "no-preference" },
      // الصوت يُنسخ كما هو إن كان AAC (أغلب المتصفحات لا تملك مرمّز AAC)
      audio: { codec: "aac" },
    });
    // إن تعذّر نقل الصوت أو الصورة لا نرفع فيديو ناقصاً: نرفع الأصل والخادم يتكفّل به
    if (!conv.isValid || conv.discardedTracks.length) return file;
    if (o.signal?.aborted) throw cancelled();
    const onAbort = () => { void conv.cancel(); };
    o.signal?.addEventListener("abort", onAbort);
    conv.onProgress = (p) => o.onProgress?.(p);
    try { await conv.execute(); } finally { o.signal?.removeEventListener("abort", onAbort); }
    if (o.signal?.aborted) throw cancelled();
    const buf = output.target.buffer;
    if (!buf || buf.byteLength < 1024) return file;
    // تحسين بمعدل البتات وحده لا يُعتمد إن لم يصغر الملف فعلاً
    if (plan.reason === "bitrate" && buf.byteLength >= file.size * 0.9) return file;
    return new File([buf], `${file.name.replace(/\.[^.]+$/, "") || "video"}.mp4`, { type: "video/mp4", lastModified: Date.now() });
  } catch (e) {
    if (o.signal?.aborted || (e instanceof ApiError && e.code === "upload_cancelled")) throw cancelled();
    console.warn("[video] optimize skipped:", (e as Error)?.message ?? e);
    return file;
  } finally {
    try { input.dispose(); } catch { /* */ }
  }
}
