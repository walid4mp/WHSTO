/** تجهيز الملفات قبل الرفع: نوع MIME واسم صحيحان، وفحص الحجم والمدة برسالة واضحة قبل الإرسال */
import { Platform } from "react-native";
import type { ImagePickerAsset } from "expo-image-picker";
import { api, ApiError, type UploadFile } from "./api";

export type Purpose = "post" | "reel" | "story" | "message" | "avatar" | "love" | "avatar_anim" | "profile_bg";
export type PickedFile = UploadFile & { kind: "image" | "video"; size?: number; durationMs?: number };

const EXT_MIME: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif",
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", "3gp": "video/3gpp", webm: "video/webm", mkv: "video/x-matroska",
};
const MIME_EXT: Record<string, string> = Object.fromEntries(Object.entries(EXT_MIME).filter(([e]) => !["jpeg", "m4v"].includes(e)).map(([e, m]) => [m, e]));
const extOf = (s?: string | null) => s?.split(/[?#]/)[0].match(/\.([a-z0-9]{2,5})$/i)?.[1].toLowerCase() ?? "";

/**
 * ما يعيده منتقي الصور يختلف بين الأجهزة: قد يغيب fileName أو mimeType، وقد لا يحمل الرابط امتداداً.
 * نستنتج النوع من mimeType ثم من الامتداد ثم من نوع العنصر، ونعطي الملف اسماً بامتداد مطابق.
 * (الخادم لا يثق بهذا النوع على أي حال ويفحص محتوى الملف الفعلي.)
 */
export function fileFromAsset(a: Pick<ImagePickerAsset, "uri" | "type" | "fileName" | "mimeType" | "fileSize" | "duration">): PickedFile {
  const ext0 = extOf(a.fileName) || extOf(a.uri);
  const declared = a.mimeType?.toLowerCase();
  const mime0 = declared && /^(image|video)\/[\w.+-]+$/.test(declared) ? declared : EXT_MIME[ext0];
  const kind: "image" | "video" = a.type === "video" || mime0?.startsWith("video/") ? "video" : "image";
  const type = mime0 ?? (kind === "video" ? "video/mp4" : "image/jpeg");
  const ext = MIME_EXT[type] ?? (ext0 || (kind === "video" ? "mp4" : "jpg"));
  const base = (a.fileName ?? "").replace(/\.[^.]*$/, "").replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || `${kind}_${Date.now()}`;
  // المدة بالمللي ثانية على أندرويد وiOS، لكن منتقي الويب يعيدها بالثواني (مدة عنصر <video>)
  const durationMs = kind === "video" && a.duration ? (Platform.OS === "web" ? a.duration * 1000 : a.duration) : undefined;
  return { uri: a.uri, name: `${base}.${ext}`, type, kind, size: a.fileSize ?? undefined, durationMs };
}

export type Limits = { maxUploadMb: number; maxVideoSec: Record<string, number> };
const DEFAULT_LIMITS: Limits = { maxUploadMb: 200, maxVideoSec: { post: 900, reel: 180, story: 60, message: 900 } };
let cached: Limits | null = null;
/** الحدود المعلنة من الخادم (وإن تعذر الوصول نستعمل الحدود الافتراضية والخادم يفحص على أي حال) */
export async function getLimits(): Promise<Limits> {
  if (cached) return cached;
  try { cached = await api<Limits>("/media/limits"); return cached; } catch { return DEFAULT_LIMITS; }
}

/** يفحص الملف قبل رفعه: يعيد خطأً برمز الخادم نفسه (فتظهر الرسالة نفسها) أو null */
export function checkFile(f: PickedFile, purpose: Purpose, l: Limits = DEFAULT_LIMITS): ApiError | null {
  if (!/^(image|video)\//.test(f.type)) return new ApiError(400, "unsupported_file_type", "unsupported");
  if (f.kind === "video" && (purpose === "avatar" || purpose === "love")) return new ApiError(400, "unsupported_file_type", "unsupported");
  if (purpose === "reel" && f.kind !== "video") return new ApiError(400, "video_post_requires_one_video", "reel_needs_video");
  if (f.size && f.size > l.maxUploadMb * 1024 * 1024) return new ApiError(413, "file_too_large", "too_large", { maxMb: l.maxUploadMb, sizeMb: Math.ceil(f.size / 1048576) });
  const maxSec = l.maxVideoSec[purpose] ?? l.maxVideoSec.post ?? 900;
  if (f.kind === "video" && f.durationMs && f.durationMs / 1000 > maxSec + 0.5) return new ApiError(400, "media_too_long", "too_long", { maxSec, durationSec: Math.round(f.durationMs / 1000) });
  return null;
}
