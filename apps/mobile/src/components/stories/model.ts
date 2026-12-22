/** بيانات القصة كما يرسلها الخادم: نفس الأنواع المستعملة في الموقع، فتظهر القصة بالشكل نفسه على الجهازين */
import { abs } from "../../lib/api";

/** start/end (بالثواني) وخط ومحاذاة وحركة: خاصة بالريلز، والقصص تتجاهلها (نفس صيغة الخادم) */
export type Timing = { start?: number; end?: number };
export type Overlay = { type: "text" | "emoji"; text: string; x: number; y: number; size: number; color: string; bg: "none" | "solid" | "soft"; rotation: number;
  font?: "default" | "bold" | "serif" | "mono" | "hand" | "neon"; align?: "left" | "center" | "right"; animation?: "none" | "fade" | "pop" | "slide" | "bounce" | "typewriter" } & Timing;
export type Stroke = { color: string; width: number; points: Array<[number, number]> };
export type Sticker = (
  | { type: "poll"; question: string; options: string[]; x: number; y: number }
  | { type: "question"; prompt: string; x: number; y: number }
  | { type: "mention"; userId: string; username?: string; x: number; y: number }
  | { type: "hashtag"; tag: string; x: number; y: number }
  | { type: "link"; url: string; x: number; y: number }
  | { type: "location"; name: string; x: number; y: number }
  | { type: "whsto"; key: string; scale?: number; x: number; y: number }
  | { type: "gif"; url: string; scale?: number; x: number; y: number }
) & Timing;
/** ملصقات WHSTO (تصميم أصلي بألوان الهوية: بنفسجي، ذهبي، أسود، أزرق) */
export const WHSTO_STICKERS: Array<{ key: string; emoji?: string; label?: string; colors: [string, string] }> = [
  { key: "logo", colors: ["#7652D6", "#E9A317"] }, { key: "crown", emoji: "👑", label: "WHSTO", colors: ["#2a1257", "#E9A317"] },
  { key: "love", emoji: "💜", label: "WHSTO", colors: ["#7652D6", "#FF4D8D"] }, { key: "fire", emoji: "🔥", label: "HOT", colors: ["#16131F", "#E9A317"] },
  { key: "new", emoji: "✨", label: "NEW", colors: ["#4285E8", "#7652D6"] }, { key: "live", emoji: "🔴", label: "LIVE", colors: ["#16131F", "#7652D6"] },
  { key: "vip", emoji: "💎", label: "VIP", colors: ["#0b0a10", "#4285E8"] }, { key: "wow", emoji: "🤩", label: "WOW", colors: ["#E9A317", "#FF4D8D"] },
];
export type MediaLite = { id: string; kind: string; urls: Record<string, string>; durationMs?: number | null; width?: number | null; height?: number | null };
export type StoryData = {
  id: string; authorId?: string; type: "image" | "video" | "text"; text?: string | null; background?: string | null; media?: MediaLite | null;
  overlays?: Overlay[]; drawing?: Stroke[]; stickers?: Sticker[]; durationSec?: number; videoMuted?: boolean; videoVolume?: number;
  trimStart?: number | null; trimEnd?: number | null; music?: MediaLite | null; musicTitle?: string | null; musicStart?: number; musicVolume?: number;
  allowReplies?: boolean; allowShare?: boolean; audience?: string; customAudience?: string[]; hiddenFrom?: string[]; viewCount?: number;
  expiresAt?: string; createdAt?: string; seen?: boolean;
};
export type StoryAuthor = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType?: string | null };
export type StoryGroup = { author: StoryAuthor; stories: StoryData[]; hasUnseen?: boolean; isSelf: boolean; title?: string };
export type UserLite = StoryAuthor;

/** إطار القصة 9:16 (نفس مقاييس الموقع حتى يتطابق سمك خطوط الرسم) */
export const VB_W = 1000, VB_H = 1778;
export const RATIO = VB_H / VB_W;
export const BACKGROUNDS = ["#7652D6", "#4285E8", "#E9A317", "#FF4D8D", "#12B886", "#16131F", "linear-gradient(160deg,#2a1257,#7652D6 55%,#E9A317)", "linear-gradient(160deg,#0b0a10,#3b1f7a)"];
export const COLORS = ["#ffffff", "#000000", "#E9A317", "#7652D6", "#FF4D8D", "#4285E8", "#12B886", "#ff5a5f"];
export const REACTIONS = ["❤️", "🔥", "😂", "😮", "😢", "👏"];
export const EMOJIS = ["😀", "😂", "🥰", "😍", "😎", "🤩", "🥳", "😭", "😡", "🤔", "🙏", "👏", "💪", "🔥", "✨", "💜", "💛", "❤️", "💯", "🎉", "🎂", "⚽", "🌙", "☀️", "🌹", "🍀", "☕", "🎵", "📸", "✈️", "🏆", "👑"];
/** مواضع افتراضية متباعدة للملصقات الجديدة */
export const STICKER_SPOTS = [{ x: 0.5, y: 0.62 }, { x: 0.5, y: 0.3 }, { x: 0.5, y: 0.82 }, { x: 0.3, y: 0.46 }, { x: 0.7, y: 0.46 }];
export const LIMITS = { overlays: 20, strokes: 60, stickers: 10, points: 400 } as const;

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const isLocal = (u?: string) => !!u && /^(file|content|blob|data|ph|assets-library):/.test(u);
const url = (u?: string | null) => (!u ? undefined : isLocal(u) ? u : abs(u));
export const mediaSrc = (m?: MediaLite | null) => url(m ? (m.kind === "video" ? m.urls.mp4 ?? m.urls.original : m.urls.lg ?? m.urls.md ?? m.urls.original ?? Object.values(m.urls)[0]) : null);
export const mediaThumb = (m?: MediaLite | null) => url(m ? m.urls.poster ?? m.urls.sm ?? m.urls.md ?? m.urls.lg : null);
export const audioSrc = (m?: MediaLite | null) => url(m ? m.urls.audio ?? m.urls.m4a ?? m.urls.original ?? Object.values(m.urls)[0] : null);
export const isExpired = (s: StoryData) => !!s.expiresAt && new Date(s.expiresAt).getTime() < Date.now();

/** خلفية «linear-gradient(...)» من الموقع إلى ألوان LinearGradient (ولون واحد يبقى كما هو) */
export function parseBackground(bg?: string | null): { solid: string } | { colors: [string, string, ...string[]]; locations: [number, number, ...number[]] } {
  const v = bg ?? BACKGROUNDS[0];
  if (!v.startsWith("linear-gradient")) return { solid: /^#[0-9a-f]{3,8}$/i.test(v) ? v : BACKGROUNDS[0] };
  const stops = [...v.matchAll(/(#[0-9a-f]{3,8})(?:\s+(\d+)%)?/gi)].map((m) => ({ c: m[1], p: m[2] ? Number(m[2]) / 100 : null }));
  if (stops.length < 2) return { solid: stops[0]?.c ?? BACKGROUNDS[0] };
  const locs = stops.map((s, i) => s.p ?? i / (stops.length - 1));
  return { colors: stops.map((s) => s.c) as [string, string, ...string[]], locations: locs as [number, number, ...number[]] };
}

export const strokePath = (s: Stroke) => s.points.map(([x, y], i) => `${i ? "L" : "M"}${(x * VB_W).toFixed(1)} ${(y * VB_H).toFixed(1)}`).join(" ") + (s.points.length === 1 ? " l0.1 0" : "");
export const linkHost = (u: string) => { const m = u.match(/^https?:\/\/([^/?#]+)/i); return m ? m[1] : u; };
