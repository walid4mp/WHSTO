import { z } from "zod";

/**
 * صيغة المحرر المشتركة بين القصص والريلز: نفس النصوص والملصقات والرسم، فيُعاد استخدام محرر واحد في التطبيق والموقع.
 * المواضع نسبية (0..1) فتظهر بنفس المكان على كل الشاشات. حقول التوقيت (start/end بالثواني) خاصة بالريلز.
 */
export const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const unit = z.number().min(0).max(1);
const timing = { start: z.number().min(0).max(600).optional(), end: z.number().min(0).max(600).optional() };

export const stickerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("poll"), question: z.string().max(100), options: z.array(z.string().max(40)).min(2).max(4), x: z.number(), y: z.number(), ...timing }),
  z.object({ type: z.literal("question"), prompt: z.string().max(100), x: z.number(), y: z.number(), ...timing }),
  z.object({ type: z.literal("mention"), userId: z.string().uuid(), username: z.string().max(40).optional(), x: z.number(), y: z.number(), ...timing }),
  z.object({ type: z.literal("hashtag"), tag: z.string().max(60), x: z.number(), y: z.number(), ...timing }),
  z.object({ type: z.literal("sticker"), stickerId: z.string().uuid(), x: z.number(), y: z.number(), scale: z.number().default(1), ...timing }),
  z.object({ type: z.literal("link"), url: z.string().url(), x: z.number(), y: z.number(), ...timing }),
  // ملصقات إضافية في الريلز: الموقع (نص يكتبه صاحب المحتوى، دون إحداثيات جغرافية) و GIF من مصدر مرخّص
  z.object({ type: z.literal("location"), name: z.string().trim().min(1).max(80), x: z.number(), y: z.number(), ...timing }),
  z.object({ type: z.literal("gif"), url: z.string().url().regex(/^https:\/\/(media\d?\.giphy\.com|media\.tenor\.com)\//), x: z.number(), y: z.number(), scale: z.number().min(0.2).max(3).default(1), ...timing }),
  // ملصق WHSTO المتحرك من مكتبة التطبيق (مفتاح ثابت)
  z.object({ type: z.literal("whsto"), key: z.string().regex(/^[a-z0-9_-]{2,40}$/), x: z.number(), y: z.number(), scale: z.number().min(0.2).max(3).default(1), ...timing }),
]);

export const overlaySchema = z.object({
  type: z.enum(["text", "emoji"]), text: z.string().trim().min(1).max(200), x: unit, y: unit,
  size: z.number().min(0.02).max(0.4).default(0.07), color: hex.default("#ffffff"), bg: z.enum(["none", "solid", "soft"]).default("none"),
  rotation: z.number().min(-180).max(180).default(0),
  font: z.enum(["default", "bold", "serif", "mono", "hand", "neon"]).default("default"),
  align: z.enum(["left", "center", "right"]).default("center"),
  animation: z.enum(["none", "fade", "pop", "slide", "bounce", "typewriter"]).default("none"),
  ...timing,
});
export const strokeSchema = z.object({ color: hex, width: z.number().min(0.002).max(0.05), points: z.array(z.tuple([unit, unit])).min(1).max(400) });

export const REEL_FILTERS = ["none", "warm", "cool", "mono", "vivid", "fade", "royal", "gold"] as const;
export const REEL_EFFECTS = ["none", "glow", "vignette", "grain", "sparkle"] as const;
/** تحرير الريلز: يُخزَّن مع المنشور ويُطبَّق عند التشغيل في التطبيق والموقع */
export const reelEditSchema = z.object({
  overlays: z.array(overlaySchema).max(30).default([]),
  stickers: z.array(stickerSchema).max(10).default([]),
  drawing: z.array(strokeSchema).max(60).default([]),
  trimStart: z.number().min(0).optional(), trimEnd: z.number().positive().optional(),
  speed: z.union([z.literal(0.5), z.literal(0.75), z.literal(1), z.literal(1.25), z.literal(1.5), z.literal(2)]).default(1),
  filter: z.enum(REEL_FILTERS).default("none"),
  effect: z.enum(REEL_EFFECTS).default("none"),
  aspect: z.enum(["9:16", "4:5", "1:1", "16:9"]).default("9:16"),
  videoMuted: z.boolean().default(false),
  videoVolume: z.number().min(0).max(1).default(1),
  /** موسيقى من مكتبة WHSTO (trackId) أو ملف صوتي رفعه صاحب الريلز (mediaId) */
  music: z.object({
    trackId: z.string().uuid().optional(), mediaId: z.string().uuid().optional(),
    start: z.number().min(0).max(3600).default(0), end: z.number().min(0).max(3600).optional(),
    volume: z.number().min(0).max(1).default(1),
  }).refine((m) => !!m.trackId !== !!m.mediaId, "music_source").refine((m) => m.end === undefined || m.end - m.start >= 1, "music_range").optional(),
  coverTime: z.number().min(0).max(600).optional(),
});
export type ReelEdit = z.infer<typeof reelEditSchema>;
