/**
 * تحسين الفيديو الثقيل داخل المتصفح قبل رفعه (بمرمّز الجهاز نفسه عبر WebCodecs):
 * الفيديو الأكبر من الدقة المسموحة أو بمعدل بتات مفرط أو بترميز لا يعمل في كل المتصفحات (HEVC/VP9)
 * يُحوَّل إلى H.264 بالإطارات نفسها (حتى 60): حتى 1080p بنحو 9Mbps، ولمشتركي ميزة 4K حتى 2160p بنحو 30Mbps.
 * الخادم المجاني أضعف من أن يعيد ترميز كل فيديو بنفسه. وإن لم يدعم المتصفح ذلك يُرفع الأصل كما هو.
 */
import { ApiError } from "./api";

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
/** أقصى حجم نرفعه (أقل قليلاً من حد الخادم 200MB) حتى لا يُرفض فيديو طويل بعد ترميزه */
const MAX_UPLOAD_BYTES = 190 * 1024 * 1024;

export type VideoPlan = { needed: boolean; width: number; height: number; bitrate: number; reason: string };
/** uhd: الحساب يملك ميزة 4K (فيديو حتى 3840×2160 و60 إطاراً)، وإلا فحتى 1080p */
export type VideoTier = { uhd?: boolean };

/** معدل البتات المستهدف حسب الدقة: يكفي 60 إطاراً بلا تشويش (1080p ≈ 9Mbps، 1440p ≈ 16Mbps، 4K ≈ 30Mbps) */
const targetFor = (short: number) => (short <= 720 ? 5_000_000 : short <= 1080 ? 9_000_000 : short <= 1440 ? 16_000_000 : 30_000_000);

/** هل يحتاج الفيديو إلى تحسين، وما الأبعاد ومعدل البتات المستهدف؟ (دالة صافية تسهل تجربتها) */
export function planVideo(meta: { codec: string | null; width: number; height: number; sizeBytes: number; durationSec: number }, tier: VideoTier = {}): VideoPlan {
  const { codec, width: w, height: h } = meta;
  const [maxShort, maxLong] = tier.uhd ? [2160, 3840] : [1080, 1920];
  const bps = meta.durationSec > 0 ? (meta.sizeBytes * 8) / meta.durationSec : 0;
  const short = Math.min(w, h), long = Math.max(w, h);
  const scale = Math.min(1, maxShort / short, maxLong / long);
  const target = targetFor(Math.min(short * scale, maxShort));
  // معدل مفرط: أعلى من المستهدف بنحو النصف (فيديو الهاتف الخام)، أو ملف أكبر من حد الرفع
  const tooBig = meta.sizeBytes > MAX_UPLOAD_BYTES;
  const reason = codec !== "avc" ? "codec" : scale < 1 ? "resolution" : bps > target * 1.5 ? "bitrate" : tooBig ? "size" : "";
  const fit = meta.durationSec > 0 ? Math.floor((MAX_UPLOAD_BYTES * 8 * 0.95) / meta.durationSec) : Infinity;
  const bitrate = Math.max(1_000_000, Math.round(Math.min(target, bps ? bps * 0.9 : target, fit)));
  return { needed: !!reason, width: even(w * scale), height: even(h * scale), bitrate, reason };
}

export function canOptimizeVideo() {
  return typeof window !== "undefined" && "VideoEncoder" in window && "VideoDecoder" in window;
}

/** يعيد ملفاً محسّناً أو الملف الأصلي نفسه (لا يرمي خطأً إلا عند الإلغاء) */
export async function optimizeVideo(file: File, o: { onProgress?: (f: number) => void; signal?: AbortSignal; tier?: VideoTier } = {}): Promise<File> {
  if (!canOptimizeVideo()) return file;
  const cancelled = () => new ApiError(0, "upload_cancelled", "cancelled");
  let mb: typeof import("mediabunny");
  try { mb = await import("mediabunny"); } catch { return file; }
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    const v = await input.getPrimaryVideoTrack();
    if (!v) return file;
    const durationSec = await input.computeDuration().catch(() => 0);
    const plan = planVideo({ codec: v.codec, width: v.displayWidth, height: v.displayHeight, sizeBytes: file.size, durationSec }, o.tier);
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
