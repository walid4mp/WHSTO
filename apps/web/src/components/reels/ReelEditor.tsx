import { MusicWaveform } from "./MusicWaveform";
import { useEffect, useMemo, useRef, useState } from "react";
import { PostLinkFields, linkBody, type PostLinkValue } from "../PostLink";
import { absUrl, api, type MediaRef } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { checkFile, isCancelled, uploadReady } from "../../lib/uploads";
import { Sheet, Spinner, useToast } from "../ui";
import { Icon } from "../Icon";
import { MentionInput } from "../MentionInput";
import { COLORS, StaticSticker, VB_H, VB_W, WHSTO_STICKERS, overlayStyle, type Overlay, type Sticker, type Stroke } from "../stories/StoryCanvas";
import { EMOJIS, STICKER_SPOTS, StickerForm, type StickerKind } from "../stories/StoryComposer";
import { Toggle } from "../stories/StorySettings";
import { ReelStage } from "./ReelStage";
import { ASPECTS, EFFECTS, FILTERS, FILTER_SWATCH, SPEEDS, outDuration, visibleAt, type Aspect, type Effect, type Filter, type ReelEdit, type ReelMusic } from "./model";

const GENRE_ORDER = ["oriental", "groove", "dance", "emotional", "epic", "latin", "chill", "happy", "fun", "action", "8bit"];
type Tool = null | "text" | "emoji" | "draw" | "stickers" | "music" | "edit" | "filters" | "cover";
type Up = { state: "uploading" | "processing" | "ready" | "error"; p: number; media?: MediaRef; error?: unknown };
type Track = { id: string; title: string; artist: string | null; genre?: string | null; durationMs: number; url: string | null; licenseNote?: string | null };
type MusicSel = { source: "library"; track: Track } | { source: "own"; name: string; media?: MediaRef; url?: string; state: Up["state"]; p: number; error?: unknown };
type Settings = { visibility: (typeof VIS)[number]; allowComments: boolean; allowDownload: boolean; allowDuet: boolean };
type Draft = { id: string; body: string; updatedAt: string; media: MediaRef | null; state: { edit?: ReelEdit; settings?: Settings; music?: MusicSel | null } };
const VIS = ["public", "followers", "friends", "private"] as const;
const FONTS = ["default", "bold", "serif", "mono", "hand", "neon"] as const;
const ALIGNS = ["right", "center", "left"] as const;
const ANIMS = ["none", "fade", "pop", "slide", "bounce", "typewriter"] as const;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const MAX_OVERLAYS = 20, MAX_STROKES = 60, MAX_STICKERS = 10, MAX_POINTS = 400;
const fmt = (v: number) => `${v.toFixed(1)}s`;

function Pill({ label, on, onClick, testId, color }: { label: string; on?: boolean; onClick: () => void; testId?: string; color?: string }) {
  return <button type="button" className={`re-pill${on ? " on" : ""}`} aria-pressed={!!on} onClick={onClick} data-testid={testId}>{color && <i style={{ background: color }} />}{label}</button>;
}

/**
 * محرر الريلز على الموقع: نفس أدوات التطبيق ونفس صيغة البيانات (نصوص بتوقيت وحركة، ملصقات، رسم، موسيقى مرخّصة أو صوت المستخدم،
 * قص وسرعة وأبعاد وفلاتر وتأثيرات وغلاف، مسودات على الخادم، وإعدادات النشر). المعاينة هي المسرح نفسه الذي يراه المشاهدون.
 */
export function ReelEditor({ onClose, onPublished, draftId: draft0 }: { onClose: () => void; onPublished: (post: unknown) => void; draftId?: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [src, setSrc] = useState<{ url: string; duration: number | null; local: boolean } | null>(null);
  const [up, setUp] = useState<Up | null>(null);
  const [draftId, setDraftId] = useState<string | null>(draft0 ?? null);
  const [cfg, setCfg] = useState<Record<string, Record<string, unknown>> | null>(null);
  const [overlays, setOverlays] = useState<Overlay[]>([]);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [pen, setPen] = useState({ color: "#ffffff", width: 0.012 });
  const [sel, setSel] = useState<{ kind: "o" | "s"; i: number } | null>(null);
  const [stickerForm, setStickerForm] = useState<StickerKind | null>(null);
  const [whstoPick, setWhstoPick] = useState(false);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [trim, setTrim] = useState<[number, number] | null>(null);
  const [speed, setSpeed] = useState(1);
  const [aspect, setAspect] = useState<Aspect>("9:16");
  const [filter, setFilter] = useState<Filter>("none");
  const [effect, setEffect] = useState<Effect>("none");
  const [videoMuted, setVideoMuted] = useState(false);
  const [videoVolume, setVideoVolume] = useState(1);
  const [music, setMusic] = useState<MusicSel | null>(null);
  const [mg, setMg] = useState("all");
  const [mRange, setMRange] = useState<{ start: number; end?: number; volume: number }>({ start: 0, volume: 1 });
  const [coverTime, setCoverTime] = useState(0);
  const [body, setBody] = useState("");
  const [settings, setSettings] = useState<Settings>({ visibility: "public", allowComments: true, allowDownload: true, allowDuet: true });
  const [link, setLink] = useState<PostLinkValue>({ url: "", label: "" });
  const [tool, setTool] = useState<Tool>(null);
  const [step, setStep] = useState<"edit" | "publish">("edit");
  const [busy, setBusy] = useState<null | "draft" | "publish">(null);
  const [now, setNow] = useState(0);
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const creditWho = [...new Set((tracks ?? []).filter((tr) => tr.licenseNote && tr.artist).map((tr) => tr.artist as string))];
  const credit = creditWho.length ? t("re.musicCredit", { who: creditWho.join("، ") }) : "";
  const [mq, setMq] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [clientKey] = useState(() => crypto.randomUUID().replace(/-/g, "").slice(0, 32));
  const file = useRef<HTMLInputElement>(null);
  const audioFile = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);
  const musicAbort = useRef<AbortController | null>(null);
  const previewEl = useRef<HTMLAudioElement | null>(null);

  useEffect(() => () => { abort.current?.abort(); musicAbort.current?.abort(); previewEl.current?.pause(); }, []);
  useEffect(() => { api<{ config: Record<string, Record<string, unknown>> }>("/social/config").then((r) => setCfg(r.config), () => {}); }, []);
  useEffect(() => () => { if (src?.local) URL.revokeObjectURL(src.url); }, [src]);
  const ed = (cfg?.["social.reelEditor"] ?? {}) as Record<string, boolean>;
  const stk = (cfg?.["social.stickers"] ?? {}) as Record<string, boolean>;
  const mus = (cfg?.["social.music"] ?? {}) as { library?: boolean; userUpload?: boolean; maxClipSec?: number };
  const maxSec = Number((cfg?.["social.reels"] as { maxDurationSec?: number } | undefined)?.maxDurationSec ?? 180);
  const on = (k: string) => ed[k] !== false;
  const clipMax = mus.maxClipSec ?? 60;

  // ── المسودة ──
  const loadDraft = async (id: string) => {
    try {
      const { draft: d } = await api<{ draft: Draft }>(`/me/reel-drafts/${id}`);
      setDraftId(d.id); setDrafts(null);
      if (d.media) { setUp({ state: "ready", p: 1, media: d.media }); setSrc({ url: absUrl(d.media.urls.mp4 ?? d.media.urls.video) ?? "", duration: d.media.durationMs ? d.media.durationMs / 1000 : null, local: false }); }
      setBody(d.body);
      const e = d.state.edit ?? {};
      setOverlays(e.overlays ?? []); setStickers(e.stickers ?? []); setStrokes(e.drawing ?? []);
      setTrim(e.trimStart !== undefined || e.trimEnd !== undefined ? [e.trimStart ?? 0, e.trimEnd ?? (d.media?.durationMs ?? 0) / 1000] : d.media?.durationMs ? [0, d.media.durationMs / 1000] : null);
      setSpeed(e.speed ?? 1); setAspect(e.aspect ?? "9:16"); setFilter(e.filter ?? "none"); setEffect(e.effect ?? "none");
      setVideoMuted(!!e.videoMuted); setVideoVolume(e.videoVolume ?? 1); setCoverTime(e.coverTime ?? 0);
      if (e.music) setMRange({ start: e.music.start, end: e.music.end, volume: e.music.volume });
      setMusic(d.state.music ?? null);
      if (d.state.settings) setSettings(d.state.settings);
    } catch (e) { toast(errorText(e, t)); }
  };
  useEffect(() => { if (draft0) void loadDraft(draft0); }, [draft0]); // eslint-disable-line react-hooks/exhaustive-deps
  const openDrafts = async () => { try { setDrafts((await api<{ items: Draft[] }>("/me/reel-drafts")).items); } catch (e) { toast(errorText(e, t)); } };
  const delDraft = async (id: string) => { try { await api(`/me/reel-drafts/${id}`, { method: "DELETE" }); setDrafts((l) => l?.filter((d) => d.id !== id) ?? null); if (draftId === id) setDraftId(null); toast(t("re.draftDeleted")); } catch (e) { toast(errorText(e, t)); } };

  // ── الفيديو ──
  const pick = async (f?: File) => {
    if (file.current) file.current.value = "";
    if (!f) return;
    if (!f.type.startsWith("video/")) { toast(t("mobile.reelNeedsVideo")); return; }
    const bad = await checkFile(f, "reel");
    if (bad) { toast(errorText(bad, t)); return; }
    abort.current?.abort();
    const url = URL.createObjectURL(f);
    const duration = await new Promise<number | null>((res) => { const v = document.createElement("video"); v.preload = "metadata"; v.onloadedmetadata = () => res(Number.isFinite(v.duration) ? v.duration : null); v.onerror = () => res(null); v.src = url; setTimeout(() => res(null), 5000); });
    setSrc({ url, duration, local: true }); setTrim(duration ? [0, Math.round(duration * 10) / 10] : null);
    const ac = new AbortController(); abort.current = ac;
    setUp({ state: "uploading", p: 0 });
    try { const m = await uploadReady(f, { purpose: "reel" }, { signal: ac.signal, onProgress: (p) => setUp({ state: p >= 1 ? "processing" : "uploading", p }) }); setUp({ state: "ready", p: 1, media: m }); }
    catch (e) { if (!isCancelled(e)) setUp({ state: "error", p: 0, error: e }); }
  };
  const vDur = src?.duration ?? null;

  // ── الموسيقى ──
  const loadTracks = async (q = mq) => { try { setTracks((await api<{ items: Track[] }>("/music", { query: q.trim() ? { q: q.trim() } : {} })).items); } catch (e) { toast(errorText(e, t)); setTracks([]); } };
  useEffect(() => { if (tool === "music" && tracks === null) void loadTracks(""); }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps
  const togglePreview = (url: string | null) => {
    previewEl.current?.pause();
    if (!url || preview === url) { setPreview(null); return; }
    const a = new Audio(absUrl(url) ?? url); previewEl.current = a; void a.play().catch(() => {}); setPreview(url);
  };
  const useTrack = (tr: Track) => { togglePreview(null); musicAbort.current?.abort(); setMusic({ source: "library", track: tr }); setMRange({ start: 0, end: Math.min(tr.durationMs / 1000 || 30, clipMax), volume: 1 }); };
  const pickOwn = async (f?: File) => {
    if (audioFile.current) audioFile.current.value = "";
    if (!f) return;
    if (!(f.type.startsWith("audio/") || /\.(mp3|m4a|aac|ogg|oga|wav)$/i.test(f.name))) { toast(t("stories.audioOnly")); return; }
    musicAbort.current?.abort();
    const ac = new AbortController(); musicAbort.current = ac;
    const base = { source: "own" as const, name: f.name, url: URL.createObjectURL(f) };
    setMusic({ ...base, state: "uploading", p: 0 }); setMRange({ start: 0, volume: 1 });
    try {
      const m = await uploadReady(f, { purpose: "story_music" }, { signal: ac.signal, onProgress: (p) => setMusic({ ...base, state: p >= 1 ? "processing" : "uploading", p }) });
      setMusic({ ...base, state: "ready", p: 1, media: m });
      if (m.durationMs) setMRange({ start: 0, end: Math.min(m.durationMs / 1000, clipMax), volume: 1 });
    } catch (e) { if (!isCancelled(e)) { setMusic({ ...base, state: "error", p: 0, error: e }); toast(errorText(e, t)); } }
  };
  const musicUrl = music?.source === "library" ? absUrl(music.track.url) : music?.source === "own" ? (music.url ?? (music.media ? absUrl(music.media.urls.audio ?? Object.values(music.media.urls)[0]) : null)) : null;
  const musicDur = music?.source === "library" ? music.track.durationMs / 1000 : music?.source === "own" && music.media?.durationMs ? music.media.durationMs / 1000 : null;
  const musicRef: ReelMusic | undefined = music?.source === "library" ? { trackId: music.track.id, ...mRange } : music?.source === "own" && music.media ? { mediaId: music.media.id, ...mRange } : undefined;

  const fullTrim = !trim || !vDur || (trim[0] <= 0.05 && trim[1] >= vDur - 0.05);
  const edit: ReelEdit = useMemo(() => ({
    overlays: overlays.filter((o) => o.text.trim()), stickers, drawing: strokes,
    ...(fullTrim ? {} : { trimStart: trim![0], trimEnd: trim![1] }),
    speed, filter, effect, aspect, videoMuted, videoVolume, coverTime,
    ...(musicRef ? { music: musicRef } : {}),
  }), [overlays, stickers, strokes, fullTrim, trim, speed, filter, effect, aspect, videoMuted, videoVolume, coverTime, musicRef?.trackId, musicRef?.mediaId, mRange]); // eslint-disable-line react-hooks/exhaustive-deps
  const outLen = vDur ? outDuration(vDur, edit) : 0;
  const tooLong = outLen > maxSec + 0.5;

  // ── السحب والرسم داخل الإطار (نفس محرر القصص) ──
  const rel = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)] as const; };
  const dragStart = (kind: "o" | "s", i: number) => (e: React.PointerEvent<HTMLElement>) => {
    if (tool === "draw") return;
    e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); setSel({ kind, i });
    const move = (ev: PointerEvent) => { const [x, y] = rel(ev); if (kind === "o") setOverlays((l) => l.map((o, j) => (j === i ? { ...o, x, y } : o))); else setStickers((l) => l.map((o, j) => (j === i ? { ...o, x, y } : o))); };
    const end = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", end);
  };
  const drawing = useRef(false);
  const drawDown = (e: React.PointerEvent) => { if (strokes.length >= MAX_STROKES) return; e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; setStrokes((l) => [...l, { color: pen.color, width: pen.width, points: [rel(e) as [number, number]] }]); };
  const drawMove = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const p = rel(e);
    setStrokes((l) => { const last = l[l.length - 1]; if (!last || last.points.length >= MAX_POINTS) return l; const [px, py] = last.points[last.points.length - 1]; if (Math.hypot(p[0] - px, (p[1] - py) * (VB_H / VB_W)) < 0.004) return l; return [...l.slice(0, -1), { ...last, points: [...last.points, [p[0], p[1]]] }]; });
  };
  const addOverlay = (o: Partial<Overlay> & Pick<Overlay, "type" | "text">) => {
    if (overlays.length >= MAX_OVERLAYS) return;
    const n = overlays.length;
    setOverlays((l) => [...l, { x: 0.5, y: clamp(0.35 + (n % 5) * 0.08), size: o.type === "emoji" ? 0.14 : 0.07, color: "#ffffff", bg: "none", rotation: 0, font: "default", align: "center", animation: "none", ...o }]);
    setSel({ kind: "o", i: n });
  };
  const spot = STICKER_SPOTS[stickers.length % STICKER_SPOTS.length];
  const addSticker = (s: Sticker) => { if (stickers.length >= MAX_STICKERS) return; setStickers((l) => [...l, s]); setSel({ kind: "s", i: stickers.length }); setStickerForm(null); setWhstoPick(false); };
  const selO = sel?.kind === "o" ? overlays[sel.i] : null;
  const selS = sel?.kind === "s" ? stickers[sel.i] : null;
  const selT = selO ?? selS;
  const patchO = (p: Partial<Overlay>) => sel?.kind === "o" && setOverlays((l) => l.map((o, j) => (j === sel.i ? { ...o, ...p } : o)));
  const patchTiming = (p: { start?: number; end?: number }) => {
    if (!sel) return;
    const fix = <T extends { start?: number; end?: number }>(x: T): T => { const n = { ...x, ...p }; if (n.start !== undefined && n.start <= 0) delete n.start; if (n.end !== undefined && n.end >= outLen - 0.05) delete n.end; return n; };
    if (sel.kind === "o") setOverlays((l) => l.map((o, j) => (j === sel.i ? fix(o) : o))); else setStickers((l) => l.map((s, j) => (j === sel.i ? fix(s) : s)));
  };
  const delSel = () => { if (!sel) return; if (sel.kind === "o") setOverlays((l) => l.filter((_, j) => j !== sel.i)); else setStickers((l) => l.filter((_, j) => j !== sel.i)); setSel(null); };

  // ── الحفظ والنشر ──
  const media = up?.media ?? null;
  const saveDraft = async () => {
    if (busy || !media) return;
    setBusy("draft");
    try {
      const b = { kind: "reel", mediaId: media.id, body, state: { edit, settings, music: music?.source === "own" ? (music.media ? { source: "own", name: music.name, media: music.media, state: "ready", p: 1 } : null) : music } };
      const r = draftId ? await api<{ draft: { id: string } }>(`/me/reel-drafts/${draftId}`, { method: "PATCH", body: b }) : await api<{ draft: { id: string } }>("/me/reel-drafts", { body: b });
      setDraftId(r.draft.id); toast(t("re.draftSaved"));
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(null); }
  };
  const mediaReady = up?.state === "ready";
  const musicReady = !music || music.source === "library" || music.state === "ready";
  const publish = async () => {
    if (!mediaReady || !musicReady || tooLong || busy) return;
    setBusy("publish");
    try {
      const r = await api<{ post: unknown }>("/posts", { body: { type: "reel", body: body.trim(), mediaIds: [media!.id], clientKey, ...settings, ...linkBody(link), edit } });
      if (draftId) await api(`/me/reel-drafts/${draftId}`, { method: "DELETE" }).catch(() => {});
      toast(t("re.published")); onPublished(r.post); onClose();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(null); }
  };

  const upLabel = up && up.state !== "ready" ? (up.state === "error" ? errorText(up.error, t) : up.state === "uploading" ? t("upload.uploading", { p: Math.round(up.p * 100) }) : t("upload.processing")) : null;
  const editing = step === "edit";
  const TOOLS: Array<[Exclude<Tool, null>, string, boolean]> = [["text", "text", on("text")], ["emoji", "smile", on("text")], ["stickers", "poll", on("stickers")], ["music", "music", on("music")], ["edit", "scissors", true], ["filters", "spark", on("filters")], ["draw", "brush", on("drawing")], ["cover", "image", on("cover")]];
  const shown = (x: { start?: number; end?: number }) => visibleAt(x, now);

  return (
    <div className="story-viewer composer reel-editor" role="dialog" aria-modal="true" aria-label={t("re.title")} data-testid="reel-editor">
      <input ref={file} type="file" hidden accept="video/*" onChange={(e) => pick(e.target.files?.[0])} data-testid="reel-file" />
      <input ref={audioFile} type="file" hidden accept="audio/*,.mp3,.m4a,.ogg,.wav" onChange={(e) => pickOwn(e.target.files?.[0])} data-testid="reel-audio-file" />
      <div className="composer-wrap">
        <div className="story-frame composer-frame" ref={box}>
          {src ? (
            <ReelStage src={src.url} edit={edit} musicUrl={musicUrl} playing={tool !== "cover"} muted={false} hideLayers={editing} onTime={setNow}>
              {editing && overlays.map((o, i) => (
                <div key={i} className={`story-overlay editable${sel?.kind === "o" && sel.i === i ? " selected" : ""}${shown(o) ? "" : " re-dim"}`} style={{ ...overlayStyle(o), touchAction: "none" }} onPointerDown={dragStart("o", i)} dir="auto" data-testid="reel-edit-overlay">{o.text || "…"}</div>
              ))}
              {editing && stickers.map((st, i) => (
                <div key={`s${i}`} className={`story-sticker-pos editable${sel?.kind === "s" && sel.i === i ? " selected" : ""}${shown(st) ? "" : " re-dim"}`} style={{ left: `${st.x * 100}%`, top: `${st.y * 100}%`, touchAction: "none" }} onPointerDown={dragStart("s", i)} data-testid="reel-edit-sticker">
                  <StaticSticker s={st} inert />
                </div>
              ))}
              {editing && tool === "draw" && <svg className="story-draw capture" viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none" onPointerDown={drawDown} onPointerMove={drawMove} onPointerUp={() => { drawing.current = false; }} onPointerCancel={() => { drawing.current = false; }} style={{ touchAction: "none" }} data-testid="reel-draw-layer" />}
            </ReelStage>
          ) : (
            <div className="reel-center" style={{ pointerEvents: "auto" }}>
              <Icon name="video" size={44} />
              <span>{t("re.noVideo")}</span>
              <button className="btn btn-primary btn-sm" onClick={() => file.current?.click()} data-testid="reel-pick"><Icon name="video" size={16} />{t("re.pickVideo")}</button>
            </div>
          )}
          <div className="story-head" style={{ position: "absolute", top: 12, insetInline: 12, zIndex: 6 }}>
            {editing ? <button className="icon-btn story-glass" onClick={onClose} aria-label={t("common.close")} data-testid="reel-close"><Icon name="x" /></button>
              : <button className="icon-btn story-glass" onClick={() => setStep("edit")} aria-label={t("re.back")}><Icon name="arrow" size={20} /></button>}
          </div>
          {!!vDur && <span className={`re-len${tooLong ? " bad" : ""}`} data-testid="reel-length">{t("re.length", { s: outLen.toFixed(1) })}</span>}
          {upLabel && (
            <div className="composer-upload" role="status" data-testid="reel-upload">
              <span className="grow ellipsis">{upLabel}</span>
              {up?.state === "error" ? <button className="btn btn-sm" onClick={() => file.current?.click()}><Icon name="refresh" size={14} /></button> : <Spinner />}
              {up?.state !== "error" && <i style={{ width: `${up?.state === "processing" ? 100 : Math.max(4, Math.round((up?.p ?? 0) * 100))}%` }} />}
            </div>
          )}
        </div>

        <div className="composer-panel">
          {editing ? (<>
            <div className="composer-source">
              <button className="btn btn-sm" onClick={() => file.current?.click()} data-testid="reel-pick2"><Icon name="video" size={16} />{t("re.pickVideo")}</button>
              <button className="btn btn-sm btn-ghost" onClick={openDrafts} data-testid="reel-drafts"><Icon name="bookmark" size={16} />{t("re.drafts")}</button>
            </div>
            {tooLong && <div className="small" style={{ color: "var(--danger)" }}>{t("re.tooLong", { s: maxSec })}</div>}
            {src && (
              <div className="composer-tools" role="toolbar">
                {TOOLS.filter((x) => x[2]).map(([k, ic]) => (
                  <button key={k} className={`tool-btn${tool === k ? " active" : ""}`} aria-pressed={tool === k} data-testid={`reel-tool-${k}`}
                    onClick={() => { setTool(tool === k ? null : k); if (k === "text" && tool !== "text") addOverlay({ type: "text", text: t("stories.textPh") }); }}>
                    <Icon name={ic} size={20} /><span>{t(`re.tools.${k}`)}</span>
                  </button>
                ))}
              </div>
            )}
            {selO && (
              <div className="composer-box" data-testid="reel-overlay-edit">
                {selO.type === "text" && <input className="input" value={selO.text} maxLength={200} onChange={(e) => patchO({ text: e.target.value })} dir="auto" aria-label={t("stories.addText")} data-testid="reel-overlay-text" />}
                <div className="row wrap" style={{ gap: 4 }}>{COLORS.map((c) => <button key={c} className={`swatch sm${selO.color === c ? " on" : ""}`} style={{ background: c }} onClick={() => patchO({ color: c })} aria-label={c} />)}</div>
                {selO.type === "text" && (<>
                  <span className="small bold">{t("re.font")}</span>
                  <div className="re-pills">{FONTS.map((f) => <Pill key={f} label={t(`re.fonts.${f}`)} on={(selO.font ?? "default") === f} onClick={() => patchO({ font: f })} testId={`font-${f}`} />)}</div>
                  <div className="re-pills">
                    {ALIGNS.map((a) => <Pill key={a} label={t(`re.aligns.${a}`)} on={(selO.align ?? "center") === a} onClick={() => patchO({ align: a })} testId={`align-${a}`} />)}
                    {(["none", "soft", "solid"] as const).map((b) => <Pill key={b} label={`${t("stories.textBg")} ${b === "none" ? "—" : b === "soft" ? "◐" : "●"}`} on={selO.bg === b} onClick={() => patchO({ bg: b })} />)}
                  </div>
                  <span className="small bold">{t("re.animation")}</span>
                  <div className="re-pills">{ANIMS.map((a) => <Pill key={a} label={t(`re.animations.${a}`)} on={(selO.animation ?? "none") === a} onClick={() => patchO({ animation: a })} testId={`anim-${a}`} />)}</div>
                </>)}
                <label className="range-row"><span>{t("stories.size")}</span><input type="range" min={0.03} max={0.3} step={0.005} value={selO.size} onChange={(e) => patchO({ size: Number(e.target.value) })} /></label>
                <label className="range-row"><span>↻</span><input type="range" min={-45} max={45} step={1} value={selO.rotation} onChange={(e) => patchO({ rotation: Number(e.target.value) })} /></label>
              </div>
            )}
            {selS && <div className="composer-box small">{selS.type === "location" || selS.type === "whsto" ? t(`re.stickerKinds.${selS.type}`) : selS.type === "gif" ? "GIF" : t(`stories.sticker_${selS.type}`)}</div>}
            {selT && outLen > 0 && (
              <div className="composer-box" data-testid="reel-timing">
                <div className="row between small"><b>{t("re.timing")}</b><span className="faint">{selT.start === undefined && selT.end === undefined ? t("re.always") : `${fmt(selT.start ?? 0)} – ${fmt(selT.end ?? outLen)}`}</span></div>
                <label className="range-row"><span>{t("re.showFrom")} {fmt(selT.start ?? 0)}</span><input type="range" min={0} max={Math.max(0.1, outLen - 0.5)} step={0.1} value={selT.start ?? 0} onChange={(e) => patchTiming({ start: Math.min(Number(e.target.value), (selT.end ?? outLen) - 0.3) })} data-testid="timing-start" /></label>
                <label className="range-row"><span>{t("re.showTo")} {fmt(selT.end ?? outLen)}</span><input type="range" min={0.3} max={outLen} step={0.1} value={selT.end ?? outLen} onChange={(e) => patchTiming({ end: Math.max(Number(e.target.value), (selT.start ?? 0) + 0.3) })} data-testid="timing-end" /></label>
                <button className="btn btn-sm btn-ghost" style={{ color: "var(--danger)", justifySelf: "start" }} onClick={delSel}><Icon name="trash" size={14} />{t("common.delete")}</button>
              </div>
            )}

            {tool === "emoji" && <div className="composer-box emoji-grid">{EMOJIS.map((e) => <button key={e} className="emoji-btn" onClick={() => addOverlay({ type: "emoji", text: e })}>{e}</button>)}</div>}
            {tool === "draw" && (
              <div className="composer-box">
                <div className="row wrap" style={{ gap: 4 }}>{COLORS.map((c) => <button key={c} className={`swatch sm${pen.color === c ? " on" : ""}`} style={{ background: c }} onClick={() => setPen((p) => ({ ...p, color: c }))} aria-label={c} />)}</div>
                <label className="range-row"><span>{t("stories.size")}</span><input type="range" min={0.004} max={0.04} step={0.002} value={pen.width} onChange={(e) => setPen((p) => ({ ...p, width: Number(e.target.value) }))} /></label>
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn btn-sm" disabled={!strokes.length} onClick={() => setStrokes((l) => l.slice(0, -1))}><Icon name="refresh" size={14} />{t("stories.undo")}</button>
                  <button className="btn btn-sm btn-ghost" disabled={!strokes.length} onClick={() => setStrokes([])}><Icon name="trash" size={14} />{t("stories.clear")}</button>
                </div>
              </div>
            )}
            {tool === "stickers" && (
              <div className="composer-box re-pills">
                {(["poll", "question", "mention", "hashtag", "location"] as const).filter((k) => stk[k] !== false).map((k) => <Pill key={k} label={k === "location" ? t("re.stickerKinds.location") : t(`stories.sticker_${k}`)} onClick={() => stickers.length < MAX_STICKERS && setStickerForm(k)} testId={`reel-sticker-${k}`} />)}
                {stk.whsto !== false && <Pill label={t("re.stickerKinds.whsto")} onClick={() => setWhstoPick(true)} testId="reel-sticker-whsto" />}
              </div>
            )}
            {tool === "music" && (
              <div className="composer-box" data-testid="reel-music">
                {music && (
                  <div className="stack" style={{ gap: 6 }}>
                    <div className="row" style={{ gap: 6 }}><Icon name="music" size={16} /><b className="ellipsis grow" data-testid="reel-music-selected">{music.source === "library" ? [music.track.title, music.track.artist].filter(Boolean).join(" · ") : music.name}</b></div>
                    {music.source === "own" && music.state !== "ready" && <span className="small faint">{music.state === "error" ? errorText(music.error, t) : music.state === "processing" ? t("upload.processing") : t("upload.uploading", { p: Math.round(music.p * 100) })}</span>}
                    {!!musicDur && musicDur > 2 && (<>
                      <MusicWaveform trackId={musicRef?.trackId} mediaId={musicRef?.mediaId} duration={musicDur} start={mRange.start} end={mRange.end} />
                      <label className="range-row"><span>{t("re.musicStart")} {Math.floor(mRange.start)}s</span><input type="range" min={0} max={Math.max(0, Math.floor(musicDur - 1))} step={1} value={mRange.start} onChange={(e) => { const v = Number(e.target.value); setMRange((r) => ({ ...r, start: v, end: r.end !== undefined ? Math.min(musicDur, Math.max(v + 1, Math.min(r.end, v + clipMax))) : undefined })); }} data-testid="music-start" /></label>
                      <label className="range-row"><span>{t("re.musicEnd")} {Math.floor(mRange.end ?? musicDur)}s</span><input type="range" min={mRange.start + 1} max={Math.min(musicDur, mRange.start + clipMax)} step={1} value={mRange.end ?? musicDur} onChange={(e) => setMRange((r) => ({ ...r, end: Number(e.target.value) }))} data-testid="music-end" /></label>
                    </>)}
                    <label className="range-row"><span>{t("re.musicVolume")}</span><input type="range" min={0} max={1} step={0.05} value={mRange.volume} onChange={(e) => setMRange((r) => ({ ...r, volume: Number(e.target.value) }))} /></label>
                    <Toggle label={t("re.muteOriginal")} value={videoMuted} onChange={setVideoMuted} testId="mute-original" />
                    <button className="btn btn-sm btn-ghost" style={{ justifySelf: "start" }} onClick={() => { musicAbort.current?.abort(); setMusic(null); }}><Icon name="trash" size={14} />{t("re.removeMusic")}</button>
                  </div>
                )}
                {mus.library !== false && (<>
                  <b className="small">{t("re.library")}</b>
                  <input className="input" value={mq} onChange={(e) => setMq(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void loadTracks(); }} placeholder={t("re.searchMusic")} dir="auto" data-testid="music-search" />
                  {!!tracks && tracks.length > 0 && (() => {
                    const gs = GENRE_ORDER.filter((g) => tracks.some((tr) => tr.genre === g));
                    return gs.length > 1 && <div className="re-pills" data-testid="music-genres">{["all", ...gs].map((g) => <Pill key={g} label={t(`re.genres.${g}`)} on={mg === g} onClick={() => setMg(g)} testId={`genre-${g}`} />)}</div>;
                  })()}
                  {tracks === null ? <Spinner /> : !tracks.length ? <span className="small faint">{t("re.noTracks")}</span> : tracks.filter((tr) => mg === "all" || tr.genre === mg).map((tr) => {
                    const chosen = music?.source === "library" && music.track.id === tr.id;
                    return (
                      <div key={tr.id} className={`re-track${chosen ? " on" : ""}`} data-testid="music-track">
                        <button className="icon-btn" style={{ flexShrink: 0 }} onClick={() => togglePreview(tr.url)} aria-label={t("re.preview")}><Icon name={preview === tr.url ? "pause" : "play"} size={16} fill /></button>
                        <div className="grow ellipsis" dir="auto" style={{ minWidth: 0 }} title={tr.title}>{tr.title}</div>
                        <button className={`btn btn-sm${chosen ? " btn-gold" : ""}`} style={{ flexShrink: 0 }} onClick={() => useTrack(tr)} data-testid="music-use">{chosen ? t("re.selected") : t("re.use")}</button>
                      </div>
                    );
                  })}
                  {!!credit && <div className="xs faint" style={{ fontSize: 10.5 }} data-testid="music-credit">{credit}</div>}
                </>)}
                {mus.userUpload !== false && <button className="btn btn-sm" style={{ justifySelf: "start" }} onClick={() => audioFile.current?.click()}><Icon name="upload" size={16} />{t("re.ownAudio")}</button>}
              </div>
            )}
            {tool === "edit" && (
              <div className="composer-box" data-testid="reel-edit-panel">
                {vDur && trim && on("trim") ? (<>
                  <b className="small">{t("re.trim")}</b>
                  <label className="range-row"><span>{t("re.trimStart")} {fmt(trim[0])}</span><input type="range" min={0} max={vDur} step={0.1} value={trim[0]} onChange={(e) => setTrim([Math.max(0, Math.min(Number(e.target.value), trim[1] - 1)), trim[1]])} data-testid="reel-trim-start" /></label>
                  <label className="range-row"><span>{t("re.trimEnd")} {fmt(trim[1])}</span><input type="range" min={0} max={vDur} step={0.1} value={trim[1]} onChange={(e) => setTrim([trim[0], Math.min(vDur, Math.max(Number(e.target.value), trim[0] + 1))])} data-testid="reel-trim-end" /></label>
                </>) : null}
                {on("speed") && (<><b className="small">{t("re.speed")}</b><div className="re-pills">{SPEEDS.map((s) => <Pill key={s} label={`${s}×`} on={speed === s} onClick={() => setSpeed(s)} testId={`speed-${s}`} />)}</div></>)}
                <b className="small">{t("re.aspect")}</b>
                <div className="re-pills">{ASPECTS.map((a) => <Pill key={a} label={a} on={aspect === a} onClick={() => setAspect(a)} testId={`aspect-${a}`} />)}</div>
                <Toggle label={t("re.muteOriginal")} value={videoMuted} onChange={setVideoMuted} />
                {!videoMuted && <label className="range-row"><span>{t("re.videoVolume")}</span><input type="range" min={0} max={1} step={0.05} value={videoVolume} onChange={(e) => setVideoVolume(Number(e.target.value))} /></label>}
              </div>
            )}
            {tool === "filters" && (
              <div className="composer-box">
                <div className="re-pills">{FILTERS.map((f) => <Pill key={f} label={t(`re.filters.${f}`)} color={FILTER_SWATCH[f]} on={filter === f} onClick={() => setFilter(f)} testId={`filter-${f}`} />)}</div>
                <b className="small">{t("re.effect")}</b>
                <div className="re-pills">{EFFECTS.map((f) => <Pill key={f} label={t(`re.effects.${f}`)} on={effect === f} onClick={() => setEffect(f)} testId={`effect-${f}`} />)}</div>
              </div>
            )}
            {tool === "cover" && vDur && (
              <div className="composer-box">
                <span className="small faint">{t("re.coverHint")}</span>
                <label className="range-row"><span>{t("re.coverAt", { s: coverTime.toFixed(1) })}</span><input type="range" min={trim?.[0] ?? 0} max={Math.max(0.1, (trim?.[1] ?? vDur) - 0.1)} step={0.1} value={coverTime} onChange={(e) => setCoverTime(Number(e.target.value))} data-testid="reel-cover" /></label>
              </div>
            )}
            <div className="row" style={{ gap: 8 }}>
              <button className="btn grow" disabled={!media || !!busy} onClick={saveDraft} data-testid="reel-save-draft">{busy === "draft" ? <Spinner /> : <Icon name="bookmark" size={16} />}{t("re.saveDraft")}</button>
              <button className="btn btn-primary grow" disabled={!src || tooLong} onClick={() => { setSel(null); setTool(null); setStep("publish"); }} data-testid="reel-next">{t("re.next")}</button>
            </div>
          </>) : (<>
            <div className="composer-box">
              <b className="small">{t("re.caption")}</b>
              <MentionInput value={body} onChange={setBody} placeholder={t("re.captionPh")} maxLength={5000} testId="reel-caption" />
              <span className="small faint">{t("feed.visibility")}</span>
              <div className="re-pills">{VIS.map((v) => <Pill key={v} label={t(`feed.${v}`)} on={settings.visibility === v} onClick={() => setSettings((s) => ({ ...s, visibility: v }))} testId={`vis-${v}`} />)}</div>
              <Toggle label={t("postMenu.allowComments")} value={settings.allowComments} onChange={(v) => setSettings((s) => ({ ...s, allowComments: v }))} />
              <Toggle label={t("postMenu.allowDownload")} value={settings.allowDownload} onChange={(v) => setSettings((s) => ({ ...s, allowDownload: v }))} />
              <Toggle label={t("re.allowRemix")} value={settings.allowDuet} onChange={(v) => setSettings((s) => ({ ...s, allowDuet: v }))} />
              <PostLinkFields value={link} onChange={setLink} />
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn grow" disabled={!media || !!busy} onClick={saveDraft}>{t("re.saveDraft")}</button>
              <button className="btn btn-primary grow" disabled={!mediaReady || !musicReady || tooLong || !!busy} onClick={publish} data-testid="reel-publish">
                {busy === "publish" || !mediaReady || !musicReady ? <Spinner /> : <Icon name="send" size={18} />}{!mediaReady ? upLabel ?? t("re.processing") : t("re.publish")}
              </button>
            </div>
          </>)}
        </div>
      </div>
      {stickerForm && <StickerForm kind={stickerForm} pos={spot} onAdd={addSticker} onClose={() => setStickerForm(null)} />}
      {whstoPick && (
        <Sheet title={t("re.whstoPick")} onClose={() => setWhstoPick(false)}>
          <div className="re-pills" style={{ justifyContent: "center" }}>
            {WHSTO_STICKERS.map((w) => <button key={w.key} className="btn btn-ghost" onClick={() => addSticker({ type: "whsto", key: w.key, ...spot })} aria-label={w.label ?? "WHSTO"} data-testid="whsto-option"><StaticSticker s={{ type: "whsto", key: w.key, x: 0, y: 0, scale: 0.8 }} inert /></button>)}
          </div>
        </Sheet>
      )}
      {drafts && (
        <Sheet title={t("re.drafts")} onClose={() => setDrafts(null)}>
          {!drafts.length ? <p className="faint">{t("re.draftsEmpty")}</p> : (
            <div className="stack">
              {drafts.map((d) => (
                <div key={d.id} className="re-track" data-testid="reel-draft">
                  {d.media?.urls.poster ? <img src={absUrl(d.media.urls.poster) ?? undefined} alt="" width={40} height={70} style={{ objectFit: "cover", borderRadius: 6 }} /> : <Icon name="video" size={22} />}
                  <button className="btn btn-ghost grow" style={{ justifyContent: "flex-start" }} onClick={() => loadDraft(d.id)} data-testid="reel-draft-open"><span className="ellipsis" dir="auto">{d.body || t("re.title")}</span></button>
                  <button className="icon-btn" onClick={() => delDraft(d.id)} aria-label={t("re.deleteDraft")}><Icon name="trash" size={16} /></button>
                </div>
              ))}
            </div>
          )}
        </Sheet>
      )}
    </div>
  );
}
