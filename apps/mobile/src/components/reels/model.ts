import type { Overlay, Sticker, Stroke } from "../stories/model";

/** تحرير الريلز كما يخزنه الخادم (lib/editor.ts) — نفس صيغة محرر القصص مع التوقيت والسرعة والفلاتر */
export type ReelMusic = { trackId?: string; mediaId?: string; start: number; end?: number; volume: number };
export type ReelEdit = {
  overlays?: Overlay[]; stickers?: Sticker[]; drawing?: Stroke[];
  trimStart?: number; trimEnd?: number; speed?: number; filter?: Filter; effect?: Effect; aspect?: Aspect;
  videoMuted?: boolean; videoVolume?: number; music?: ReelMusic; coverTime?: number;
};
/** موسيقى الريل كما تصل مع المنشور (رابط تشغيل جاهز) */
export type ReelMusicView = { trackId: string | null; title: string | null; artist: string | null; coverUrl: string | null; url: string | null; start: number; end: number | null; volume: number };

export const FILTERS = ["none", "warm", "cool", "mono", "vivid", "fade", "royal", "gold"] as const;
export const EFFECTS = ["none", "glow", "vignette", "grain", "sparkle"] as const;
export const ASPECTS = ["9:16", "4:5", "1:1", "16:9"] as const;
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export type Filter = (typeof FILTERS)[number];
export type Effect = (typeof EFFECTS)[number];
export type Aspect = (typeof ASPECTS)[number];

/** الفلاتر كدوال CSS (يدعمها الموقع وأندرويد في React Native) */
export const FILTER_CSS: Record<Filter, string> = {
  none: "",
  warm: "sepia(0.25) saturate(1.25) hue-rotate(-8deg)",
  cool: "saturate(1.1) hue-rotate(14deg) brightness(1.03)",
  mono: "grayscale(1) contrast(1.1)",
  vivid: "saturate(1.6) contrast(1.1)",
  fade: "saturate(0.7) brightness(1.08) contrast(0.9)",
  royal: "saturate(1.3) hue-rotate(22deg) contrast(1.05)",
  gold: "sepia(0.45) saturate(1.4) brightness(1.05)",
};
/** لون معاينة لكل فلتر في شريط الاختيار */
export const FILTER_SWATCH: Record<Filter, string> = { none: "#2a2738", warm: "#E9A317", cool: "#4285E8", mono: "#8a8a8a", vivid: "#FF4D8D", fade: "#c9bfe6", royal: "#7652D6", gold: "#E9A317" };
export const aspectRatio = (a?: Aspect) => { const [x, y] = (a ?? "9:16").split(":").map(Number); return x / y; };

/** هل يظهر عنصر في هذه اللحظة (التوقيت بالثواني من بداية المقطع كما يُشاهَد) */
export const visibleAt = (x: { start?: number; end?: number }, t: number | null) => t === null || ((x.start ?? 0) <= t + 0.001 && (x.end === undefined || t < x.end));
export const hasTiming = (e?: ReelEdit | null) => !!e && [...(e.overlays ?? []), ...(e.stickers ?? [])].some((x) => x.start !== undefined || x.end !== undefined || ("animation" in x && x.animation && x.animation !== "none"));
/** المدة الفعلية بعد القص والسرعة */
export const outDuration = (srcSec: number, e?: ReelEdit | null) => Math.max(0, ((e?.trimEnd ?? srcSec) - (e?.trimStart ?? 0)) / (e?.speed ?? 1));
