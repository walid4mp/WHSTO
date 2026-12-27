import { useEffect, useRef, useState, type ReactNode } from "react";
import { StaticSticker, overlayStyle, strokePath, VB_H, VB_W, type Overlay, type Sticker } from "../stories/StoryCanvas";
import { FILTER_CSS, aspectRatio, visibleAt, type ReelEdit } from "./model";

/** نص الريل بحركته (CSS) — الحركة تبدأ من لحظة ظهوره */
function TimedText({ o, t }: { o: Overlay; t: number }) {
  const lt = t - (o.start ?? 0);
  const text = o.animation === "typewriter" ? o.text.slice(0, Math.max(1, Math.ceil(o.text.length * Math.min(1, lt / Math.max(0.6, o.text.length * 0.06))))) : o.text;
  return <div className={`story-overlay reel-anim-${o.animation ?? "none"}`} style={overlayStyle(o)} dir="auto" data-testid="reel-overlay">{text}</div>;
}

type Props = {
  src: string | null; poster?: string | null; edit?: ReelEdit | null; musicUrl?: string | null;
  playing: boolean; muted: boolean; hideLayers?: boolean; renderSticker?: (s: Sticker, i: number) => ReactNode;
  onTime?: (t: number) => void; onSoundBlocked?: () => void; onProgress?: (f: number) => void; children?: ReactNode;
};

/**
 * مسرح الريل على الموقع: الفيديو مع القص والسرعة والصوت والفلتر والأبعاد، والموسيقى المتزامنة، والنصوص والملصقات بتوقيتها.
 * نفس منطق التطبيق (ReelStage) والمواضع نسبية لإطار 9:16.
 */
export function ReelStage({ src, poster, edit, musicUrl, playing, muted, hideLayers, renderSticker, onTime, onSoundBlocked, onProgress, children }: Props) {
  const v = useRef<HTMLVideoElement>(null);
  const a = useRef<HTMLAudioElement>(null);
  const e = edit ?? {};
  const s0 = e.trimStart ?? 0, s1 = e.trimEnd ?? null, speed = e.speed ?? 1;
  const mStart = e.music?.start ?? 0, mEnd = e.music?.end ?? null;
  const [now, setNow] = useState(0);

  useEffect(() => { if (v.current) { v.current.playbackRate = speed; (v.current as HTMLVideoElement & { preservesPitch?: boolean }).preservesPitch = true; } }, [speed, src]);
  useEffect(() => {
    if (v.current) { v.current.muted = muted || !!e.videoMuted; v.current.volume = Math.max(0, Math.min(1, e.videoVolume ?? 1)); }
    if (a.current) { a.current.muted = muted; a.current.volume = Math.max(0, Math.min(1, e.music?.volume ?? 1)); }
  }, [muted, e.videoMuted, e.videoVolume, e.music?.volume, musicUrl]);
  useEffect(() => {
    const el = v.current, au = a.current;
    if (!el) return;
    if (!playing) { el.pause(); au?.pause(); return; }
    el.play().catch((err: DOMException) => { if (err.name === "NotAllowedError" && !el.muted) { el.muted = true; if (au) au.muted = true; onSoundBlocked?.(); el.play().catch(() => {}); } });
    au?.play().catch(() => {});
  }, [playing, src, musicUrl, onSoundBlocked]);
  // القص: البداية من s0 والتكرار عند s1، والموسيقى تعود معها
  useEffect(() => { const el = v.current; if (el && (el.currentTime < s0 || (s1 !== null && el.currentTime > s1))) el.currentTime = s0; }, [s0, s1]);
  const restart = () => { const el = v.current; if (!el) return; el.currentTime = s0; if (a.current) a.current.currentTime = mStart; if (playing) void el.play().catch(() => {}); };

  const ar = aspectRatio(e.aspect);
  const filter = FILTER_CSS[e.filter ?? "none"];
  return (
    <div className="story-canvas reel-canvas" data-testid="reel-stage">
      <div className="reel-video-box" style={{ aspectRatio: String(ar), width: ar >= 9 / 16 ? "100%" : undefined, height: ar < 9 / 16 ? "100%" : undefined, filter: filter || undefined }} data-testid="reel-video-box">
        {src && <video ref={v} data-media="" className="reel-video" src={src} poster={poster ?? undefined} playsInline preload="auto" muted={muted} loop={s1 === null && !s0}
          onLoadedMetadata={(ev) => { ev.currentTarget.playbackRate = speed; if (s0) ev.currentTarget.currentTime = s0; }}
          onTimeUpdate={(ev) => {
            const el = ev.currentTarget;
            if (s1 !== null && el.currentTime >= s1) { restart(); return; }
            const t = Math.max(0, (el.currentTime - s0) / speed);
            setNow(t); onTime?.(t);
            const span = ((s1 ?? el.duration) - s0) / speed;
            if (Number.isFinite(span) && span > 0) onProgress?.(Math.min(1, t / span));
          }}
          onEnded={restart} />}
      </div>
      {musicUrl && <audio ref={a} src={musicUrl} preload="auto" loop={mEnd === null}
        onLoadedMetadata={(ev) => { ev.currentTarget.currentTime = mStart; }}
        onTimeUpdate={(ev) => { if (mEnd !== null && ev.currentTarget.currentTime >= mEnd) ev.currentTarget.currentTime = mStart; }} />}
      {e.effect && e.effect !== "none" && <div className={`reel-fx reel-fx-${e.effect}`} aria-hidden="true" />}
      {!!e.drawing?.length && (
        <svg className="story-draw" viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" aria-hidden="true">
          {e.drawing.map((st, i) => <path key={i} d={strokePath(st)} stroke={st.color} strokeWidth={st.width * VB_W} fill="none" strokeLinecap="round" strokeLinejoin="round" />)}
        </svg>
      )}
      {!hideLayers && e.overlays?.map((o, i) => visibleAt(o, now) && <TimedText key={`${i}-${o.start ?? 0}`} o={o} t={now} />)}
      {!hideLayers && e.stickers?.map((st, i) => visibleAt(st, now) && (
        <div key={`st${i}`} className="story-sticker-pos" style={{ left: `${st.x * 100}%`, top: `${st.y * 100}%` }} data-testid="reel-sticker">
          {renderSticker ? renderSticker(st, i) : <StaticSticker s={st} />}
        </div>
      ))}
      {children}
    </div>
  );
}
