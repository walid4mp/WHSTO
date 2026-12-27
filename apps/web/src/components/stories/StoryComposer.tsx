import { useEffect, useMemo, useRef, useState } from "react";
import { api, type MediaRef } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { checkFile, isCancelled, kindOf, uploadReady } from "../../lib/uploads";
import { Sheet, Spinner, useToast } from "../ui";
import { Icon } from "../Icon";
import { BACKGROUNDS, COLORS, StaticSticker, StoryCanvas, VB_H, VB_W, overlayStyle, type CanvasHandle, type Overlay, type Sticker, type StoryData, type Stroke } from "./StoryCanvas";
import { PrivacyFields, Toggle, type Privacy } from "./StorySettings";
import { PeoplePicker } from "./PeoplePicker";
import { CameraCapture } from "./CameraCapture";

export const EMOJIS = ["😀", "😂", "🥰", "😍", "😎", "🤩", "🥳", "😭", "😡", "🤔", "🙏", "👏", "💪", "🔥", "✨", "💜", "💛", "❤️", "💯", "🎉", "🎂", "⚽", "🌙", "☀️", "🌹", "🍀", "☕", "🎵", "📸", "✈️", "🏆", "👑"];
type Tool = null | "text" | "emoji" | "draw" | "music" | "stickers" | "video";
type Up = { state: "uploading" | "processing" | "ready" | "error"; p: number; media?: MediaRef; error?: unknown };
type Src = { kind: "image" | "video"; url: string; file: File; duration: number | null };
type Music = { file: File; url: string; title: string; start: number; volume: number; duration: number | null };

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const MAX_OVERLAYS = 20, MAX_STROKES = 60, MAX_POINTS = 400;
const audioOk = (f: File) => f.type.startsWith("audio/") || /\.(mp3|m4a|aac|ogg|oga|wav)$/i.test(f.name);

function audioDuration(url: string): Promise<number | null> {
  return new Promise((res) => { const a = new Audio(); a.preload = "metadata"; a.onloadedmetadata = () => res(Number.isFinite(a.duration) ? a.duration : null); a.onerror = () => res(null); a.src = url; setTimeout(() => res(null), 5000); });
}

/**
 * إنشاء قصة: التقاط أو اختيار صورة/فيديو أو قصة نصية، ثم نصوص ورموز ورسم وملصقات وموسيقى، وقص الفيديو والتحكم بالصوت،
 * ثم المدة والجمهور والخصوصية، ومعاينة كاملة قبل النشر. الملف يُرفع فور اختياره حتى يكون جاهزاً عند النشر.
 */
export function StoryComposer({ onClose, onPublished, initialFile }: { onClose: () => void; onPublished: () => void; initialFile?: File }) {
  const { t } = useI18n();
  const toast = useToast();
  const [src, setSrc] = useState<Src | null>(null);
  const [up, setUp] = useState<Up | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [text, setText] = useState("");
  const [bg, setBg] = useState(BACKGROUNDS[0]);
  const [overlays, setOverlays] = useState<Overlay[]>([]);
  const [sel, setSel] = useState<{ kind: "o" | "s"; i: number } | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [pen, setPen] = useState({ color: "#ffffff", width: 0.012 });
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [stickerForm, setStickerForm] = useState<null | "poll" | "question" | "mention" | "hashtag" | "link">(null);
  const [music, setMusic] = useState<Music | null>(null);
  const [musicUp, setMusicUp] = useState<Up | null>(null);
  const musicAbort = useRef<AbortController | null>(null);
  const [videoMuted, setVideoMuted] = useState(false);
  const [videoVolume, setVideoVolume] = useState(1);
  const [trim, setTrim] = useState<[number, number] | null>(null);
  const [durationSec, setDurationSec] = useState(5);
  // حدود القصة حسب باقة الاشتراك (الخادم يتحقق منها أيضاً): المجاني 15 ثانية و10 ملصقات
  const [lim, setLim] = useState({ storyDurationSec: 15, storyStickers: 10 });
  useEffect(() => { let on = true; api<{ limits: typeof lim }>("/me/subscription").then((r) => { if (on) setLim(r.limits); }).catch(() => {}); return () => { on = false; }; }, []);
  const MAX_STICKERS = lim.storyStickers;
  const [privacy, setPrivacy] = useState<Privacy>({ audience: "followers", customAudience: [], hiddenFrom: [], allowReplies: true, allowShare: true });
  const [tool, setTool] = useState<Tool>(null);
  const [step, setStep] = useState<"edit" | "publish">("edit");
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clientKey] = useState(() => crypto.randomUUID().replace(/-/g, "").slice(0, 32));
  const file = useRef<HTMLInputElement>(null);
  const audioFile = useRef<HTMLInputElement>(null);
  const canvasBox = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<CanvasHandle>(null);

  useEffect(() => () => { abort.current?.abort(); musicAbort.current?.abort(); }, []);
  useEffect(() => { if (initialFile) void pick(initialFile); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (src) URL.revokeObjectURL(src.url); }, [src]);
  useEffect(() => () => { if (music) URL.revokeObjectURL(music.url); }, [music]);

  const pick = async (f?: File) => {
    if (file.current) file.current.value = "";
    if (!f) return;
    const bad = await checkFile(f, "story");
    if (bad) { toast(errorText(bad, t)); return; }
    const kind = kindOf(f);
    if (kind === "other") return;
    abort.current?.abort();
    const url = URL.createObjectURL(f);
    let duration: number | null = null;
    if (kind === "video") {
      duration = await new Promise<number | null>((res) => { const v = document.createElement("video"); v.preload = "metadata"; v.onloadedmetadata = () => res(Number.isFinite(v.duration) ? v.duration : null); v.onerror = () => res(null); v.src = url; setTimeout(() => res(null), 5000); });
    }
    setSrc({ kind, url, file: f, duration });
    setTrim(kind === "video" && duration ? [0, Math.round(duration * 10) / 10] : null);
    setTool(null);
    const ac = new AbortController(); abort.current = ac;
    setUp({ state: "uploading", p: 0 });
    try {
      const m = await uploadReady(f, { purpose: "story" }, { signal: ac.signal, onProgress: (p) => setUp({ state: p >= 1 ? "processing" : "uploading", p }) });
      setUp({ state: "ready", p: 1, media: m });
    } catch (e) { if (!isCancelled(e)) setUp({ state: "error", p: 0, error: e }); }
  };
  const retryUpload = () => { if (src) void pick(src.file); };
  const clearMedia = () => { abort.current?.abort(); setSrc(null); setUp(null); setTrim(null); };

  const pickMusic = async (f?: File) => {
    if (audioFile.current) audioFile.current.value = "";
    if (!f) return;
    if (!audioOk(f)) { toast(t("stories.audioOnly")); return; }
    musicAbort.current?.abort();
    const url = URL.createObjectURL(f);
    const duration = await audioDuration(url);
    setMusic({ file: f, url, title: f.name.replace(/\.[^.]+$/, "").slice(0, 120), start: 0, volume: 1, duration });
    const ac = new AbortController(); musicAbort.current = ac;
    setMusicUp({ state: "uploading", p: 0 });
    try {
      const m = await uploadReady(f, { purpose: "story_music" }, { signal: ac.signal, onProgress: (p) => setMusicUp({ state: p >= 1 ? "processing" : "uploading", p }) });
      setMusicUp({ state: "ready", p: 1, media: m });
    } catch (e) { if (!isCancelled(e)) { setMusicUp({ state: "error", p: 0, error: e }); toast(errorText(e, t)); } }
  };
  const removeMusic = () => { musicAbort.current?.abort(); setMusic(null); setMusicUp(null); };

  const type: StoryData["type"] = src ? src.kind : "text";
  // القصة كما ستظهر (الملفات المحلية تُعرض من الجهاز إلى أن يجهز الخادم نسختها)
  const draft: StoryData = useMemo(() => ({
    id: "draft", type, text: type === "text" ? text : null, background: type === "text" ? bg : null,
    media: src ? { id: `local-${src.url}`, kind: src.kind, urls: (src.kind === "video" ? { mp4: src.url } : { lg: src.url }) as Record<string, string> } : null,
    overlays, drawing: strokes, stickers, durationSec, videoMuted, videoVolume, trimStart: trim?.[0] ?? null, trimEnd: trim?.[1] ?? null,
    music: music ? { id: `local-${music.url}`, kind: "audio", urls: { audio: music.url } } : null, musicTitle: music?.title ?? null, musicStart: music?.start ?? 0, musicVolume: music?.volume ?? 1,
  }), [type, text, bg, src, overlays, strokes, stickers, durationSec, videoMuted, videoVolume, trim, music]);

  // ── السحب داخل الإطار ──
  const rel = (e: { clientX: number; clientY: number }) => {
    const r = canvasBox.current!.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)] as const;
  };
  const dragStart = (kind: "o" | "s", i: number) => (e: React.PointerEvent<HTMLElement>) => {
    if (tool === "draw") return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSel({ kind, i });
    const move = (ev: PointerEvent) => {
      const [x, y] = rel(ev);
      if (kind === "o") setOverlays((l) => l.map((o, j) => (j === i ? { ...o, x, y } : o)));
      else setStickers((l) => l.map((o, j) => (j === i ? { ...o, x, y } : o)));
    };
    const end = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  };
  // ── الرسم ──
  const drawing = useRef(false);
  const drawDown = (e: React.PointerEvent) => {
    if (strokes.length >= MAX_STROKES) { toast(`${MAX_STROKES}`); return; }
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    setStrokes((l) => [...l, { color: pen.color, width: pen.width, points: [rel(e) as [number, number]] }]);
  };
  const drawMove = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const p = rel(e);
    setStrokes((l) => {
      const last = l[l.length - 1];
      if (!last || last.points.length >= MAX_POINTS) return l;
      const [px, py] = last.points[last.points.length - 1];
      if (Math.hypot(p[0] - px, (p[1] - py) * (VB_H / VB_W)) < 0.004) return l;
      return [...l.slice(0, -1), { ...last, points: [...last.points, [p[0], p[1]]] }];
    });
  };
  const drawUp = () => { drawing.current = false; };

  const addOverlay = (o: Partial<Overlay> & Pick<Overlay, "type" | "text">) => {
    if (overlays.length >= MAX_OVERLAYS) return;
    const n = overlays.length;
    setOverlays((l) => [...l, { x: 0.5, y: clamp(0.35 + (n % 5) * 0.08), size: o.type === "emoji" ? 0.14 : 0.07, color: "#ffffff", bg: "none", rotation: 0, ...o }]);
    setSel({ kind: "o", i: n });
  };
  const addSticker = (s: Sticker) => {
    if (stickers.length >= MAX_STICKERS) return;
    setStickers((l) => [...l, s]);
    setSel({ kind: "s", i: stickers.length });
    setStickerForm(null);
  };
  const selO = sel?.kind === "o" ? overlays[sel.i] : null;
  const patchSel = (p: Partial<Overlay>) => sel?.kind === "o" && setOverlays((l) => l.map((o, j) => (j === sel.i ? { ...o, ...p } : o)));
  const delSel = () => {
    if (!sel) return;
    if (sel.kind === "o") setOverlays((l) => l.filter((_, j) => j !== sel.i)); else setStickers((l) => l.filter((_, j) => j !== sel.i));
    setSel(null);
  };

  const hasContent = type === "text" ? !!text.trim() : !!src;
  const mediaReady = type === "text" || up?.state === "ready";
  const musicReady = !music || musicUp?.state === "ready";
  const privacyOk = privacy.audience !== "private" || privacy.customAudience.length > 0;
  const publish = async () => {
    if (!hasContent || !mediaReady || !musicReady || !privacyOk || busy) return;
    setBusy(true);
    try {
      const vid = type === "video";
      const fullTrim = !trim || !src?.duration || (trim[0] <= 0.05 && trim[1] >= src.duration - 0.05);
      await api("/stories", {
        body: {
          type, clientKey, mediaId: up?.media?.id, text: type === "text" ? text.trim() : undefined, background: type === "text" ? bg : undefined,
          overlays: overlays.filter((o) => o.text.trim()), drawing: strokes, stickers,
          durationSec, videoMuted: vid ? videoMuted : false, videoVolume: vid ? videoVolume : 1,
          ...(vid && !fullTrim ? { trimStart: trim![0], trimEnd: trim![1] } : {}),
          ...(music && musicUp?.media ? { musicMediaId: musicUp.media.id, musicTitle: music.title.trim() || undefined, musicStart: music.start, musicVolume: music.volume } : {}),
          audience: privacy.audience, customAudience: privacy.audience === "private" ? privacy.customAudience : undefined, hiddenFrom: privacy.hiddenFrom,
          allowReplies: privacy.allowReplies, allowShare: privacy.allowShare,
        },
      });
      toast(t("stories.published"));
      onPublished();
      onClose();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };

  const upLabel = up && up.state !== "ready" ? (up.state === "error" ? errorText(up.error, t) : up.state === "uploading" ? t("upload.uploading", { p: Math.round(up.p * 100) }) : t("upload.processing")) : null;
  const vDur = src?.kind === "video" ? src.duration : null;

  // ── شاشة البداية: اختيار نوع القصة ──
  const pickerInputs = <input ref={file} type="file" hidden accept="image/*,video/*" onChange={(e) => pick(e.target.files?.[0])} data-testid="story-file" />;

  return (
    <div className="story-viewer composer" role="dialog" aria-modal="true" aria-label={t("stories.create")} data-testid="story-composer">
      {pickerInputs}
      <input ref={audioFile} type="file" hidden accept="audio/*,.mp3,.m4a,.ogg,.wav" onChange={(e) => pickMusic(e.target.files?.[0])} data-testid="story-audio-file" />
      <div className="composer-wrap">
        <div className="story-frame composer-frame" ref={canvasBox}>
          <StoryCanvas
            ref={canvasRef}
            story={step === "edit" ? { ...draft, text: null, overlays: [], stickers: [] } : draft}
            playing muted={step === "edit" && tool !== "video" && tool !== "music"} inert={step === "edit"}
            onVideoEnd={() => { const v = canvasRef.current?.video; if (v) { v.currentTime = trim?.[0] ?? 0; void v.play().catch(() => {}); } }}
          >
            {step === "edit" && type === "text" && (
              <textarea className="story-text composer-text" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder={t("stories.write")} aria-label={t("stories.write")} dir="auto" data-testid="story-text" />
            )}
            {step === "edit" && overlays.map((o, i) => (
              <div key={i} className={`story-overlay editable${sel?.kind === "o" && sel.i === i ? " selected" : ""}`} style={{ ...overlayStyle(o), touchAction: "none" }} onPointerDown={dragStart("o", i)} dir="auto" data-testid="story-overlay">{o.text || "…"}</div>
            ))}
            {step === "edit" && stickers.map((st, i) => (
              <div key={`s${i}`} className={`story-sticker-pos editable${sel?.kind === "s" && sel.i === i ? " selected" : ""}`} style={{ left: `${st.x * 100}%`, top: `${st.y * 100}%`, touchAction: "none" }} onPointerDown={dragStart("s", i)}>
                <StaticSticker s={st} inert />
              </div>
            ))}
            {step === "edit" && tool === "draw" && <svg className="story-draw capture" viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" onPointerDown={drawDown} onPointerMove={drawMove} onPointerUp={drawUp} onPointerCancel={drawUp} style={{ touchAction: "none" }} data-testid="story-draw-layer" />}
          </StoryCanvas>
          <div className="story-head" style={{ position: "absolute", top: 12, insetInline: 12, zIndex: 4 }}>
            {step === "publish" ? <button className="icon-btn story-glass" onClick={() => setStep("edit")} aria-label={t("common.back")}><Icon name="arrow" size={20} /></button>
              : <button className="icon-btn story-glass" onClick={onClose} aria-label={t("common.close")} data-testid="composer-close"><Icon name="x" /></button>}
            <span className="grow" />
            {step === "edit" && src && <button className="btn btn-sm story-glass" onClick={clearMedia}><Icon name="trash" size={16} />{t("stories.text")}</button>}
          </div>
          {upLabel && (
            <div className="composer-upload" role="status">
              <span className="grow ellipsis">{upLabel}</span>
              {up?.state === "error" ? <button className="btn btn-sm" onClick={retryUpload}><Icon name="refresh" size={14} /></button> : <Spinner />}
              {up?.state !== "error" && <i style={{ width: `${up?.state === "processing" ? 100 : Math.max(4, Math.round((up?.p ?? 0) * 100))}%` }} />}
            </div>
          )}
        </div>

        <div className="composer-panel">
          {step === "edit" ? (<>
            <div className="composer-source">
              <button className="btn btn-sm" onClick={() => setCamera(true)} data-testid="story-camera"><Icon name="camera" size={16} />{t("stories.camera")}</button>
              <button className="btn btn-sm" onClick={() => file.current?.click()} data-testid="story-pick"><Icon name="image" size={16} />{t("stories.pick")}</button>
              {!src && <span className="row" style={{ gap: 4 }} role="radiogroup" aria-label={t("stories.background")}>
                {BACKGROUNDS.map((c) => <button key={c} type="button" role="radio" aria-checked={bg === c} className={`swatch${bg === c ? " on" : ""}`} style={{ background: c }} onClick={() => setBg(c)} aria-label={c} />)}
              </span>}
            </div>
            <div className="composer-tools" role="toolbar">
              {([["text", "text"], ["emoji", "smile"], ["draw", "brush"], ["stickers", "poll"], ["music", "music"], ...(src?.kind === "video" ? [["video", "scissors"]] : [])] as Array<[Exclude<Tool, null>, string]>).map(([k, ic]) => (
                <button key={k} className={`tool-btn${tool === k ? " active" : ""}`} onClick={() => { setTool(tool === k ? null : k); if (k === "text" && tool !== "text") addOverlay({ type: "text", text: t("stories.textPh") }); }} aria-pressed={tool === k} data-testid={`tool-${k}`}>
                  <Icon name={ic} size={20} /><span>{t(`stories.${k === "video" ? "trim" : k}`)}</span>
                </button>
              ))}
            </div>

            {selO && (
              <div className="composer-box" data-testid="overlay-edit">
                {selO.type === "text" && <input className="input" value={selO.text} maxLength={200} onChange={(e) => patchSel({ text: e.target.value })} dir="auto" autoFocus aria-label={t("stories.addText")} data-testid="overlay-text" />}
                <div className="row wrap" style={{ gap: 4 }}>{COLORS.map((c) => <button key={c} className={`swatch sm${selO.color === c ? " on" : ""}`} style={{ background: c }} onClick={() => patchSel({ color: c })} aria-label={c} />)}</div>
                {selO.type === "text" && <div className="row" style={{ gap: 4 }}>{(["none", "soft", "solid"] as const).map((b) => <button key={b} className={`chip${selO.bg === b ? " active" : ""}`} onClick={() => patchSel({ bg: b })}>{t("stories.textBg")} {b === "none" ? "—" : b === "soft" ? "◐" : "●"}</button>)}</div>}
                <label className="range-row"><span>{t("stories.size")}</span><input type="range" min={0.03} max={0.3} step={0.005} value={selO.size} onChange={(e) => patchSel({ size: Number(e.target.value) })} /></label>
                <label className="range-row"><span>↻</span><input type="range" min={-45} max={45} step={1} value={selO.rotation} onChange={(e) => patchSel({ rotation: Number(e.target.value) })} /></label>
                <button className="btn btn-sm btn-ghost" style={{ color: "var(--danger)" }} onClick={delSel}><Icon name="trash" size={14} />{t("common.delete")}</button>
              </div>
            )}
            {sel?.kind === "s" && stickers[sel.i] && <div className="composer-box row"><span className="grow small">{t(`stories.sticker_${stickers[sel.i].type}`)}</span><button className="btn btn-sm btn-ghost" style={{ color: "var(--danger)" }} onClick={delSel}><Icon name="trash" size={14} />{t("common.delete")}</button></div>}

            {tool === "emoji" && <div className="composer-box emoji-grid">{EMOJIS.map((e) => <button key={e} className="emoji-btn" onClick={() => addOverlay({ type: "emoji", text: e })} data-testid="emoji-pick">{e}</button>)}</div>}
            {tool === "draw" && (
              <div className="composer-box">
                <div className="row wrap" style={{ gap: 4 }}>{COLORS.map((c) => <button key={c} className={`swatch sm${pen.color === c ? " on" : ""}`} style={{ background: c }} onClick={() => setPen((p) => ({ ...p, color: c }))} aria-label={c} />)}</div>
                <label className="range-row"><span>{t("stories.size")}</span><input type="range" min={0.004} max={0.04} step={0.002} value={pen.width} onChange={(e) => setPen((p) => ({ ...p, width: Number(e.target.value) }))} /></label>
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn btn-sm" disabled={!strokes.length} onClick={() => setStrokes((l) => l.slice(0, -1))} data-testid="draw-undo"><Icon name="refresh" size={14} />{t("stories.undo")}</button>
                  <button className="btn btn-sm btn-ghost" disabled={!strokes.length} onClick={() => setStrokes([])}><Icon name="trash" size={14} />{t("stories.clear")}</button>
                </div>
              </div>
            )}
            {tool === "stickers" && (
              <div className="composer-box row wrap" style={{ gap: 6 }}>
                {(["poll", "question", "mention", "hashtag", "link"] as const).map((k) => <button key={k} className="chip" disabled={stickers.length >= MAX_STICKERS} onClick={() => setStickerForm(k)} data-testid={`sticker-${k}`}>{t(`stories.sticker_${k}`)}</button>)}
              </div>
            )}
            {tool === "music" && (
              <div className="composer-box">
                {!music ? <button className="btn btn-sm" onClick={() => audioFile.current?.click()} data-testid="music-pick"><Icon name="music" size={16} />{t("stories.uploadAudio")}</button> : (<>
                  <label className="field"><span className="small">{t("stories.musicTitle")}</span><input className="input" value={music.title} maxLength={120} onChange={(e) => setMusic({ ...music, title: e.target.value })} dir="auto" /></label>
                  {music.duration && music.duration > 2 && <label className="range-row"><span>{t("stories.musicStart")} {Math.floor(music.start)}s</span><input type="range" min={0} max={Math.max(0, Math.floor(music.duration - 1))} step={1} value={music.start} onChange={(e) => setMusic({ ...music, start: Number(e.target.value) })} /></label>}
                  <label className="range-row"><span>{t("stories.musicVolume")}</span><input type="range" min={0} max={1} step={0.05} value={music.volume} onChange={(e) => setMusic({ ...music, volume: Number(e.target.value) })} /></label>
                  <div className="row small" style={{ gap: 6 }}>
                    {musicUp?.state === "ready" ? <span className="faint"><Icon name="check" size={14} /> {music.file.name}</span> : musicUp?.state === "error" ? <span style={{ color: "var(--danger)" }}>{errorText(musicUp.error, t)}</span> : <><Spinner /> {musicUp?.state === "processing" ? t("upload.processing") : t("upload.uploading", { p: Math.round((musicUp?.p ?? 0) * 100) })}</>}
                    <span className="grow" />
                    <button className="btn btn-sm btn-ghost" onClick={removeMusic}><Icon name="trash" size={14} />{t("stories.removeMusic")}</button>
                  </div>
                </>)}
              </div>
            )}
            {tool === "video" && src?.kind === "video" && (
              <div className="composer-box">
                {vDur && trim ? (<>
                  <div className="small bold">{t("stories.trim")} · {(trim[1] - trim[0]).toFixed(1)}s</div>
                  <label className="range-row"><span>{t("stories.trimStart")} {trim[0].toFixed(1)}s</span><input type="range" min={0} max={vDur} step={0.1} value={trim[0]} onChange={(e) => { const v = Math.min(Number(e.target.value), trim[1] - 1); setTrim([Math.max(0, v), trim[1]]); const el = canvasRef.current?.video; if (el) el.currentTime = Math.max(0, v); }} data-testid="trim-start" /></label>
                  <label className="range-row"><span>{t("stories.trimEnd")} {trim[1].toFixed(1)}s</span><input type="range" min={0} max={vDur} step={0.1} value={trim[1]} onChange={(e) => setTrim([trim[0], Math.max(Number(e.target.value), trim[0] + 1)])} data-testid="trim-end" /></label>
                </>) : null}
                <Toggle label={t("stories.mute")} value={videoMuted} onChange={setVideoMuted} testId="video-mute" />
                {!videoMuted && <label className="range-row"><span>{t("stories.videoVolume")}</span><input type="range" min={0} max={1} step={0.05} value={videoVolume} onChange={(e) => setVideoVolume(Number(e.target.value))} /></label>}
              </div>
            )}
            <button className="btn btn-primary btn-block" disabled={!hasContent} onClick={() => { setSel(null); setTool(null); setStep("publish"); }} data-testid="composer-next"><Icon name="eye" size={18} />{t("stories.preview")}</button>
          </>) : (<>
            <div className="composer-box">
              {type !== "video" && <label className="range-row"><span>{t("stories.duration")} · {t("stories.seconds", { n: durationSec })}</span><input type="range" min={3} max={lim.storyDurationSec} step={1} value={durationSec} onChange={(e) => setDurationSec(Number(e.target.value))} data-testid="story-duration" /></label>}
              <PrivacyFields value={privacy} onChange={setPrivacy} />
            </div>
            <button className="btn btn-primary btn-block" disabled={busy || !mediaReady || !musicReady || !privacyOk} onClick={publish} data-testid="story-publish">
              {busy || !mediaReady || !musicReady ? <Spinner /> : <Icon name="send" size={18} />}{!mediaReady ? upLabel : t("stories.publish")}
            </button>
          </>)}
        </div>
      </div>
      {camera && <CameraCapture onFile={(f) => void pick(f)} onClose={() => setCamera(false)} />}
      {stickerForm && <StickerForm kind={stickerForm} pos={STICKER_SPOTS[stickers.length % STICKER_SPOTS.length]} onAdd={addSticker} onClose={() => setStickerForm(null)} />}
    </div>
  );
}

/** مواضع افتراضية متباعدة للملصقات الجديدة (يمكن سحبها بعد ذلك) */
export const STICKER_SPOTS = [{ x: 0.5, y: 0.62 }, { x: 0.5, y: 0.3 }, { x: 0.5, y: 0.82 }, { x: 0.3, y: 0.46 }, { x: 0.7, y: 0.46 }];

export type StickerKind = "poll" | "question" | "mention" | "hashtag" | "link" | "location";
/** نموذج إضافة ملصق: مشترك بين محرر القصص ومحرر الريلز */
export function StickerForm({ kind, pos, onAdd, onClose }: { kind: StickerKind; pos: { x: number; y: number }; onAdd: (s: Sticker) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState(["", ""]);
  if (kind === "mention") return <PeoplePicker single title={t("stories.mentionWho")} initial={[]} onDone={(u) => u[0] && onAdd({ type: "mention", userId: u[0].id, username: u[0].username, ...pos })} onClose={onClose} />;
  const valid = kind === "poll" ? !!q.trim() && opts.filter((o) => o.trim()).length >= 2 : kind === "link" ? /^https?:\/\/[^\s.]+\.[^\s]+$/i.test(q.trim()) : !!q.trim();
  const add = () => {
    if (!valid) return;
    const v = q.trim();
    if (kind === "poll") onAdd({ type: "poll", question: v.slice(0, 100), options: [...new Set(opts.map((o) => o.trim().slice(0, 40)).filter(Boolean))].slice(0, 4), ...pos });
    else if (kind === "question") onAdd({ type: "question", prompt: v.slice(0, 100), ...pos });
    else if (kind === "hashtag") onAdd({ type: "hashtag", tag: v.replace(/^#/, "").replace(/\s+/g, "_").slice(0, 60), ...pos });
    else if (kind === "location") onAdd({ type: "location", name: v.slice(0, 80), ...pos });
    else onAdd({ type: "link", url: v, ...pos });
  };
  const label = kind === "poll" ? t("stories.pollQuestion") : kind === "question" ? t("stories.questionPrompt") : kind === "hashtag" ? t("stories.hashtag") : kind === "location" ? t("re.locationPh") : t("stories.link");
  return (
    <Sheet title={kind === "location" ? t("re.stickerKinds.location") : t(`stories.sticker_${kind}`)} onClose={onClose} footer={<button className="btn btn-primary btn-block" disabled={!valid} onClick={add} data-testid="sticker-add"><Icon name="plus" size={18} />{t("stories.addSticker")}</button>}>
      <div className="stack">
        <input className="input" autoFocus placeholder={label} aria-label={label} value={q} onChange={(e) => setQ(e.target.value)} maxLength={kind === "link" ? 300 : 100} dir={kind === "link" ? "ltr" : "auto"} type={kind === "link" ? "url" : "text"} data-testid="sticker-q" />
        {kind === "poll" && opts.map((o, i) => (
          <input key={i} className="input" placeholder={t("stories.pollOption", { n: i + 1 })} value={o} maxLength={40} dir="auto" data-testid="sticker-opt"
            onChange={(e) => setOpts((l) => { const n = l.map((x, j) => (j === i ? e.target.value : x)); return n.length < 4 && n.every((x) => x.trim()) ? [...n, ""] : n; })} />
        ))}
      </div>
    </Sheet>
  );
}
