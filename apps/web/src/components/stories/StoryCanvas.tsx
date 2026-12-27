import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { absUrl } from "../../lib/api";
import { Icon } from "../Icon";
import { pub } from "../../lib/base";

/** عرض القصة: الخلفية أو الصورة أو الفيديو، ثم الرسم، ثم النصوص والملصقات. كل المواضع نسبية (0..1) فتظهر بالشكل نفسه في أي حجم. */
/** start/end بالثواني وخط ومحاذاة وحركة: للريلز (القصص تتجاهلها) — نفس صيغة الخادم والتطبيق */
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
/** ملصقات WHSTO (نفس التطبيق) */
export const WHSTO_STICKERS: Array<{ key: string; emoji?: string; label?: string; colors: [string, string] }> = [
  { key: "logo", colors: ["#7652D6", "#E9A317"] }, { key: "crown", emoji: "👑", label: "WHSTO", colors: ["#2a1257", "#E9A317"] },
  { key: "love", emoji: "💜", label: "WHSTO", colors: ["#7652D6", "#FF4D8D"] }, { key: "fire", emoji: "🔥", label: "HOT", colors: ["#16131F", "#E9A317"] },
  { key: "new", emoji: "✨", label: "NEW", colors: ["#4285E8", "#7652D6"] }, { key: "live", emoji: "🔴", label: "LIVE", colors: ["#16131F", "#7652D6"] },
  { key: "vip", emoji: "💎", label: "VIP", colors: ["#0b0a10", "#4285E8"] }, { key: "wow", emoji: "🤩", label: "WOW", colors: ["#E9A317", "#FF4D8D"] },
];
const FONT_CSS: Record<string, CSSProperties> = {
  bold: { fontWeight: 900 }, serif: { fontFamily: "Georgia, 'Times New Roman', serif" }, mono: { fontFamily: "ui-monospace, 'Courier New', monospace" },
  hand: { fontStyle: "italic", fontWeight: 600 }, neon: {},
};
export type MediaLite = { id: string; kind: string; urls: Record<string, string>; durationMs?: number | null; width?: number | null; height?: number | null };
export type StoryData = {
  id: string; authorId?: string; type: "image" | "video" | "text"; text?: string | null; background?: string | null; media?: MediaLite | null;
  overlays?: Overlay[]; drawing?: Stroke[]; stickers?: Sticker[]; durationSec?: number; videoMuted?: boolean; videoVolume?: number;
  trimStart?: number | null; trimEnd?: number | null; music?: MediaLite | null; musicTitle?: string | null; musicStart?: number; musicVolume?: number;
  allowReplies?: boolean; allowShare?: boolean; audience?: string; customAudience?: string[]; hiddenFrom?: string[]; viewCount?: number;
  expiresAt?: string; createdAt?: string; seen?: boolean;
};

/** إطار القصة 9:16: الرسم يستعمل هذه المقاييس حتى لا يتشوّه سمك الخط */
export const VB_W = 1000, VB_H = 1778;
export const BACKGROUNDS = ["#7652D6", "#4285E8", "#E9A317", "#FF4D8D", "#12B886", "#16131F", "linear-gradient(160deg,#2a1257,#7652D6 55%,#E9A317)", "linear-gradient(160deg,#0b0a10,#3b1f7a)"];
export const COLORS = ["#ffffff", "#000000", "#E9A317", "#7652D6", "#FF4D8D", "#4285E8", "#12B886", "#ff5a5f"];

export const mediaSrc = (m?: MediaLite | null) => absUrl(m ? (m.kind === "video" ? m.urls.mp4 ?? m.urls.original : m.urls.lg ?? m.urls.md ?? m.urls.original ?? Object.values(m.urls)[0]) : null);
export const mediaThumb = (m?: MediaLite | null) => absUrl(m ? m.urls.poster ?? m.urls.sm ?? m.urls.md ?? m.urls.lg : null);
export const audioSrc = (m?: MediaLite | null) => absUrl(m ? m.urls.audio ?? m.urls.m4a ?? m.urls.original ?? Object.values(m.urls)[0] : null);

export const strokePath = (s: Stroke) => s.points.map(([x, y], i) => `${i ? "L" : "M"}${(x * VB_W).toFixed(1)} ${(y * VB_H).toFixed(1)}`).join(" ") + (s.points.length === 1 ? " l0.1 0" : "");

export function overlayStyle(o: Overlay): CSSProperties {
  const bg = o.bg === "solid" ? (o.color.toLowerCase() === "#ffffff" ? "#000000cc" : "#ffffffee") : o.bg === "soft" ? "rgba(0,0,0,.45)" : "transparent";
  const fg = o.bg === "solid" && o.color.toLowerCase() !== "#ffffff" ? o.color : o.color;
  return {
    position: "absolute", left: `${o.x * 100}%`, top: `${o.y * 100}%`, transform: `translate(-50%, -50%) rotate(${o.rotation || 0}deg)`,
    fontSize: `${o.size * 100}cqw`, color: fg, background: bg, padding: o.bg === "none" ? 0 : "0.15em 0.4em", borderRadius: "0.3em",
    fontWeight: 700, lineHeight: 1.2, whiteSpace: "pre-wrap", textAlign: o.align ?? "center", maxWidth: "90%", textShadow: o.bg === "none" && o.type === "text" ? "0 1px 4px rgba(0,0,0,.6)" : undefined,
    ...(o.type === "text" && o.font ? FONT_CSS[o.font] : null),
    ...(o.type === "text" && o.font === "neon" ? { textShadow: `0 0 0.2em ${o.color}, 0 0 0.45em ${o.color}` } : null),
  };
}

export type CanvasHandle = { video: HTMLVideoElement | null; audio: HTMLAudioElement | null };

type Props = {
  story: StoryData;
  /** يعمل الفيديو والموسيقى (العارض والمعاينة) */
  playing?: boolean;
  muted?: boolean;
  /** نسبة التقدم داخل الفيديو (بعد القص) */
  onVideoProgress?: (f: number) => void;
  onVideoEnd?: () => void;
  onReady?: () => void;
  /** ملصقات تفاعلية في العارض */
  renderSticker?: (s: Sticker, i: number) => ReactNode;
  /** تعطيل الروابط داخل القصة (المحرر) */
  inert?: boolean;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
};

export const StoryCanvas = forwardRef<CanvasHandle, Props>(function StoryCanvas({ story: s, playing = false, muted = false, onVideoProgress, onVideoEnd, onReady, renderSticker, inert, children, className, style }, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [loaded, setLoaded] = useState(s.type === "text");
  useImperativeHandle(ref, () => ({ video: video.current, audio: audio.current }));
  const start = s.trimStart ?? 0;
  const end = s.trimEnd ?? null;

  // تشغيل وإيقاف الفيديو والموسيقى حسب حالة العارض
  useEffect(() => {
    for (const el of [video.current, audio.current]) {
      if (!el) continue;
      if (playing) el.play().catch(() => { /* المتصفح منع التشغيل بالصوت: يبقى العرض صامتاً حتى يتفاعل المستخدم */ });
      else el.pause();
    }
  }, [playing, loaded]);
  useEffect(() => {
    if (video.current) { video.current.muted = muted || !!s.videoMuted; video.current.volume = Math.max(0, Math.min(1, s.videoVolume ?? 1)); }
    if (audio.current) { audio.current.muted = muted; audio.current.volume = Math.max(0, Math.min(1, s.musicVolume ?? 1)); }
  }, [muted, s.videoMuted, s.videoVolume, s.musicVolume]);

  const bgIsGradient = (s.background ?? "").startsWith("linear-gradient");
  const frameBg = s.type === "text" ? (bgIsGradient ? undefined : s.background ?? BACKGROUNDS[0]) : "#000";
  return (
    <div className={`story-canvas ${className ?? ""}`} style={{ ...style, background: frameBg, backgroundImage: s.type === "text" && bgIsGradient ? s.background! : undefined }} data-story-id={s.id}>
      {s.type === "video" && s.media ? (
        <video
          data-media=""
          ref={video} key={s.media.id} className="story-media" src={mediaSrc(s.media) ?? undefined} playsInline preload="auto" poster={mediaThumb(s.media) ?? undefined}
          onLoadedMetadata={(e) => { if (start) e.currentTarget.currentTime = start; setLoaded(true); onReady?.(); }}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            const stop = end ?? v.duration;
            if (Number.isFinite(stop) && stop > start) onVideoProgress?.(Math.min(1, Math.max(0, (v.currentTime - start) / (stop - start))));
            if (end !== null && v.currentTime >= end) { v.pause(); onVideoEnd?.(); }
          }}
          onEnded={() => onVideoEnd?.()}
        />
      ) : s.type === "image" && s.media ? (
        <img key={s.media.id} className="story-media" src={mediaSrc(s.media) ?? undefined} alt="" onLoad={() => { setLoaded(true); onReady?.(); }} draggable={false} />
      ) : s.type === "text" && s.text ? (
        <div className="story-text" dir="auto">{s.text}</div>
      ) : null}
      {s.music && <audio ref={audio} src={audioSrc(s.music) ?? undefined} loop preload="auto" onLoadedMetadata={(e) => { if (s.musicStart) e.currentTarget.currentTime = s.musicStart; }} />}
      {!!s.drawing?.length && (
        <svg className="story-draw" viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" aria-hidden="true">
          {s.drawing.map((st, i) => <path key={i} d={strokePath(st)} stroke={st.color} strokeWidth={st.width * VB_W} fill="none" strokeLinecap="round" strokeLinejoin="round" />)}
        </svg>
      )}
      {s.overlays?.map((o, i) => <div key={i} className="story-overlay" style={overlayStyle(o)} dir="auto">{o.text}</div>)}
      {s.stickers?.map((st, i) => (
        <div key={`st${i}`} className="story-sticker-pos" style={{ left: `${st.x * 100}%`, top: `${st.y * 100}%` }}>
          {renderSticker ? renderSticker(st, i) : <StaticSticker s={st} inert={inert} />}
        </div>
      ))}
      {s.musicTitle && s.music && <div className="story-music-tag"><Icon name="music" size={14} /><span className="ellipsis" dir="auto">{s.musicTitle}</span></div>}
      {children}
    </div>
  );
});

/** الملصق كما يظهر دون تفاعل (المحرر والمعاينة وصاحب القصة) */
export function StaticSticker({ s, inert, results }: { s: Sticker; inert?: boolean; results?: Record<string, number> | null }) {
  if (s.type === "poll") {
    const total = results ? Object.values(results).reduce((a, b) => a + b, 0) : 0;
    return (
      <div className="story-sticker poll">
        <b dir="auto">{s.question}</b>
        {s.options.map((o) => (
          <span key={o} className="poll-opt-s" dir="auto">
            {results && <i style={{ width: `${total ? Math.round(((results[o] ?? 0) / total) * 100) : 0}%` }} />}
            <span>{o}</span>{results && <small>{total ? Math.round(((results[o] ?? 0) / total) * 100) : 0}%</small>}
          </span>
        ))}
      </div>
    );
  }
  if (s.type === "whsto") {
    const d = WHSTO_STICKERS.find((x) => x.key === s.key) ?? WHSTO_STICKERS[0];
    return (
      <span className="story-sticker whsto" style={{ background: `linear-gradient(135deg, ${d.colors[0]}, ${d.colors[1]})`, fontSize: `${(s.scale ?? 1) * 16}px` }}>
        {d.key === "logo" ? <img src={pub("/brand/whsto-icon-64.png")} alt="" width={28} height={28} /> : <span aria-hidden="true">{d.emoji}</span>}<b>{d.label ?? "WHSTO"}</b>
      </span>
    );
  }
  if (s.type === "gif") return <img className="story-gif" src={s.url} alt="GIF" style={{ width: 140 * (s.scale ?? 1) }} />;
  if (s.type === "location") return <span className="story-sticker tag"><Icon name="location" size={14} /> <span dir="auto">{s.name}</span></span>;
  if (s.type === "question") return <div className="story-sticker question"><b dir="auto">{s.prompt}</b><span className="q-ph">…</span></div>;
  if (s.type === "mention") return inert || !s.username ? <span className="story-sticker tag">@{s.username ?? "…"}</span> : <Link className="story-sticker tag" to={`/u/${s.username}`} onPointerDown={(e) => e.stopPropagation()}>@{s.username}</Link>;
  if (s.type === "hashtag") return inert ? <span className="story-sticker tag">#{s.tag}</span> : <Link className="story-sticker tag" to={`/tag/${encodeURIComponent(s.tag)}`} onPointerDown={(e) => e.stopPropagation()}>#{s.tag}</Link>;
  const host = (() => { try { return new URL(s.url).hostname; } catch { return s.url; } })();
  return inert ? <span className="story-sticker tag"><Icon name="link" size={14} /> {host}</span>
    : <a className="story-sticker tag" href={s.url} target="_blank" rel="noopener noreferrer nofollow" onPointerDown={(e) => e.stopPropagation()}><Icon name="link" size={14} /> {host}</a>;
}
