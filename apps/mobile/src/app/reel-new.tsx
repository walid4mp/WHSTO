import { useEffect, useMemo, useRef, useState } from "react";
import { PostLinkFields, linkBody, type PostLinkValue } from "../components/PostLink";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View, useWindowDimensions, type GestureResponderEvent } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { useAudioPlayer } from "expo-audio";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { abs, api, isCancelled, uploadUri, waitReady, type MediaRef } from "../lib/api";
import { useUploads, type UpItem } from "../lib/useUploads";
import { uuid } from "../lib/uuid";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { C, FONT, R, S } from "../lib/theme";
import { Button, Field, Row, Sheet, SwitchRow, Txt, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { OverlayText, StaticSticker } from "../components/stories/StoryCanvas";
import { Draggable, StickerForm, type StickerKind } from "../components/stories/EditorParts";
import { Slider } from "../components/stories/Slider";
import { COLORS, EMOJIS, LIMITS, STICKER_SPOTS, VB_H, VB_W, WHSTO_STICKERS, clamp, type Overlay, type Sticker, type Stroke } from "../components/stories/model";
import { MentionComposer, type ComposerHandle } from "../components/comments/MentionComposer";
import { ReelStage } from "../components/reels/ReelStage";
import { MusicWaveform } from "../components/reels/MusicWaveform";
import { ASPECTS, EFFECTS, FILTERS, FILTER_SWATCH, SPEEDS, outDuration, type Aspect, type Effect, type Filter, type ReelEdit, type ReelMusic } from "../components/reels/model";
import { useHoldPlayback } from "../lib/playback";

const GENRE_ORDER = ["oriental", "groove", "dance", "emotional", "epic", "latin", "chill", "happy", "fun", "action", "8bit"];
type Tool = null | "text" | "emoji" | "draw" | "stickers" | "music" | "edit" | "filters" | "cover";
type Track = { id: string; title: string; artist: string | null; genre?: string | null; durationMs: number; url: string | null; licenseNote?: string | null };
type MusicSel = { source: "library"; track: Track } | { source: "own"; name: string; uri: string; media?: MediaRef; state: "uploading" | "processing" | "ready" | "error"; p: number; error?: unknown };
type Draft = { id: string; body: string; mediaId: string | null; media: MediaRef | null; state: { edit?: ReelEdit; settings?: Settings; music?: MusicSel | null } };
type Settings = { visibility: (typeof VIS)[number]; allowComments: boolean; allowDownload: boolean; allowDuet: boolean };
type SocialConfig = Record<string, Record<string, unknown>>;
const VIS = ["public", "followers", "friends", "private"] as const;
const FONTS = ["default", "bold", "serif", "mono", "hand", "neon"] as const;
const ALIGNS = ["right", "center", "left"] as const;
const ANIMS = ["none", "fade", "pop", "slide", "bounce", "typewriter"] as const;

/** شريحة اختيار صغيرة مع testID (لاختبارات الواجهة) */
function Pill({ label, on, onPress, testID, color }: { label: string; on?: boolean; onPress: () => void; testID?: string; color?: string }) {
  return (
    <Pressable onPress={onPress} testID={testID} accessibilityRole="radio" accessibilityState={{ checked: !!on }}
      style={{ height: 34, paddingHorizontal: S(1.5), borderRadius: R.pill, flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: on ? C.gold : C.border, backgroundColor: on ? C.purple : C.surface2 }}>
      {color && <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: color }} />}
      <Txt variant="small" style={{ color: on ? "#fff" : C.text }}>{label}</Txt>
    </Pressable>
  );
}

/**
 * محرر الريلز: نفس أدوات محرر القصص (نص، رموز، رسم، ملصقات) مع ما يخص الفيديو:
 * توقيت النصوص والملصقات وحركتها، موسيقى مرخّصة من مكتبة WHSTO أو صوت المستخدم، القص والسرعة والأبعاد والفلاتر والتأثيرات،
 * اختيار الغلاف (يستخرجه الخادم)، المسودات، وإعدادات النشر. ما يُعرض هنا هو نفسه ما يراه المشاهدون (ReelStage).
 */
export default function NewReel() {
  useHoldPlayback("camera");
  const { t, rtl } = useI18n();
  const toast = useToast();
  const ins = useSafeAreaInsets();
  const win = useWindowDimensions();
  const params = useLocalSearchParams<{ draft?: string }>();
  const up = useUploads("reel", { max: 1 });
  const item: UpItem | undefined = up.items[0];
  const [remote, setRemote] = useState<MediaRef | null>(null);
  const [draftId, setDraftId] = useState<string | null>(params.draft ?? null);
  const [cfg, setCfg] = useState<SocialConfig | null>(null);
  const [overlays, setOverlays] = useState<Overlay[]>([]);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [pen, setPen] = useState({ color: "#ffffff", width: 0.012 });
  const [sel, setSel] = useState<{ kind: "o" | "s"; i: number } | null>(null);
  const [stickerForm, setStickerForm] = useState<StickerKind | null>(null);
  const [whstoPick, setWhstoPick] = useState(false);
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
  const previewPlayer = useAudioPlayer(preview ? abs(preview) ?? null : null);
  const caption = useRef<ComposerHandle>(null);
  const musicAbort = useRef<AbortController | null>(null);
  const clientKey = useRef(uuid().replace(/-/g, "").slice(0, 32));
  useEffect(() => () => musicAbort.current?.abort(), []);
  useEffect(() => { api<{ config: SocialConfig }>("/social/config").then((r) => setCfg(r.config), () => {}); }, []);
  useEffect(() => { if (preview) previewPlayer.play(); }, [preview, previewPlayer]);
  const ed = (cfg?.["social.reelEditor"] ?? {}) as Record<string, boolean>;
  const stk = (cfg?.["social.stickers"] ?? {}) as Record<string, boolean>;
  const mus = (cfg?.["social.music"] ?? {}) as { library?: boolean; userUpload?: boolean; maxClipSec?: number };
  const maxSec = Number((cfg?.["social.reels"] as { maxDurationSec?: number } | undefined)?.maxDurationSec ?? 180);
  const on = (k: string) => ed[k] !== false;

  // تحميل مسودة: الفيديو مرفوع مسبقاً على الخادم، والحالة كما حُفظت
  useEffect(() => {
    if (!params.draft) return;
    api<{ draft: Draft }>(`/me/reel-drafts/${params.draft}`).then(({ draft: d }) => {
      setRemote(d.media); setBody(d.body); caption.current?.set(d.body);
      const e = d.state.edit ?? {};
      setOverlays(e.overlays ?? []); setStickers(e.stickers ?? []); setStrokes(e.drawing ?? []);
      if (e.trimStart !== undefined || e.trimEnd !== undefined) setTrim([e.trimStart ?? 0, e.trimEnd ?? 0]);
      setSpeed(e.speed ?? 1); setAspect(e.aspect ?? "9:16"); setFilter(e.filter ?? "none"); setEffect(e.effect ?? "none");
      setVideoMuted(!!e.videoMuted); setVideoVolume(e.videoVolume ?? 1); setCoverTime(e.coverTime ?? 0);
      if (e.music) setMRange({ start: e.music.start, end: e.music.end, volume: e.music.volume });
      if (d.state.music) setMusic(d.state.music);
      if (d.state.settings) setSettings(d.state.settings);
    }, (e) => toast(errorText(e, t)));
  }, [params.draft]); // eslint-disable-line react-hooks/exhaustive-deps

  const frameW = Math.min(win.width - S(2), ((win.height - ins.top - ins.bottom) * 0.52) * (9 / 16));
  const frameH = frameW * (16 / 9);
  const media: MediaRef | null = item?.media ?? remote;
  const src = item ? item.file.uri : remote ? abs(remote.urls.mp4 ?? remote.urls.video) ?? null : null;
  const vDur = item?.file.durationMs ? item.file.durationMs / 1000 : media?.durationMs ? media.durationMs / 1000 : null;
  useEffect(() => { if (item) setTrim(vDur ? [0, Math.round(vDur * 10) / 10] : null); }, [item?.key, vDur]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (vDur && trim && trim[1] === 0) setTrim([trim[0], Math.round(vDur * 10) / 10]); }, [vDur, trim]);

  const pick = async (source: "gallery" | "camera") => {
    let res: ImagePicker.ImagePickerResult;
    if (source === "camera") {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) { toast(t("upload.cameraDenied")); return; }
      res = await ImagePicker.launchCameraAsync({ mediaTypes: ["videos"], quality: 0.9, videoExportPreset: ImagePicker.VideoExportPreset.H264_1920x1080, videoMaxDuration: maxSec });
    } else {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) { toast(t("mobile.photosDenied")); return; }
      res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["videos"], quality: 0.9, videoExportPreset: ImagePicker.VideoExportPreset.H264_1920x1080 });
    }
    if (res.canceled || !res.assets?.length) return;
    setRemote(null);
    const bad = await up.add(res.assets.slice(0, 1), true);
    if (bad) toast(errorText(bad, t));
  };

  // ── الموسيقى ──
  const loadTracks = async (q = mq) => { try { const r = await api<{ items: Track[] }>(`/music${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`); setTracks(r.items); } catch (e) { toast(errorText(e, t)); setTracks([]); } };
  useEffect(() => { if (tool === "music" && tracks === null) void loadTracks(""); }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps
  const useTrack = (tr: Track) => { musicAbort.current?.abort(); setPreview(null); setMusic({ source: "library", track: tr }); setMRange({ start: 0, end: Math.min(tr.durationMs / 1000 || 30, mus.maxClipSec ?? 60), volume: 1 }); };
  const pickOwn = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ["audio/*"], copyToCacheDirectory: true, multiple: false });
    if (r.canceled || !r.assets?.length) return;
    const a = r.assets[0];
    if (!((a.mimeType ?? "").startsWith("audio/") || /\.(mp3|m4a|aac|ogg|oga|wav)$/i.test(a.name))) { toast(t("stories.audioOnly")); return; }
    musicAbort.current?.abort();
    const ext = a.name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? "mp3";
    const type = a.mimeType?.startsWith("audio/") ? a.mimeType : ext === "m4a" ? "audio/mp4" : ext === "ogg" || ext === "oga" ? "audio/ogg" : ext === "wav" ? "audio/wav" : "audio/mpeg";
    const ac = new AbortController(); musicAbort.current = ac;
    const base = { source: "own" as const, name: a.name, uri: a.uri };
    setMusic({ ...base, state: "uploading", p: 0 }); setMRange({ start: 0, volume: 1 });
    try {
      const u = await uploadUri({ uri: a.uri, name: a.name.replace(/[^\w.-]+/g, "_") || `audio.${ext}`, type }, { purpose: "story_music" }, { signal: ac.signal, onProgress: (p) => setMusic({ ...base, state: p >= 1 ? "processing" : "uploading", p }) });
      const m = u.media.status === "ready" ? u.media : await waitReady(u.media.id, 5 * 60_000, ac.signal);
      setMusic({ ...base, state: "ready", p: 1, media: m });
      const d = m.durationMs ? m.durationMs / 1000 : 0;
      if (d) setMRange({ start: 0, end: Math.min(d, mus.maxClipSec ?? 60), volume: 1 });
    } catch (e) { if (!isCancelled(e)) { setMusic({ ...base, state: "error", p: 0, error: e }); toast(errorText(e, t)); } }
  };
  const musicUrl = music?.source === "library" ? music.track.url : music?.source === "own" ? (music.media ? abs(music.media.urls.audio ?? Object.values(music.media.urls)[0]) : music.uri) : null;
  const musicDur = music?.source === "library" ? music.track.durationMs / 1000 : music?.source === "own" && music.media?.durationMs ? music.media.durationMs / 1000 : null;
  const musicRef: ReelMusic | undefined = music?.source === "library" ? { trackId: music.track.id, ...mRange } : music?.source === "own" && music.media ? { mediaId: music.media.id, ...mRange } : undefined;

  // ── التحرير الكامل كما يُرسل للخادم ──
  const fullTrim = !trim || !vDur || (trim[0] <= 0.05 && trim[1] >= vDur - 0.05);
  const edit: ReelEdit = useMemo(() => ({
    overlays: overlays.filter((o) => o.text.trim()), stickers, drawing: strokes,
    ...(fullTrim ? {} : { trimStart: trim![0], trimEnd: trim![1] }),
    speed, filter, effect, aspect, videoMuted, videoVolume, coverTime,
    ...(musicRef ? { music: musicRef } : {}),
  }), [overlays, stickers, strokes, fullTrim, trim, speed, filter, effect, aspect, videoMuted, videoVolume, coverTime, musicRef?.trackId, musicRef?.mediaId, mRange]); // eslint-disable-line react-hooks/exhaustive-deps
  const outLen = vDur ? outDuration(vDur, edit) : 0;

  // ── الرسم ──
  const origin = useRef({ x: 0, y: 0 });
  const relPt = (e: GestureResponderEvent): [number, number] => [clamp((e.nativeEvent.pageX - origin.current.x) / frameW), clamp((e.nativeEvent.pageY - origin.current.y) / frameH)];
  const drawStart = (e: GestureResponderEvent) => {
    if (strokes.length >= LIMITS.strokes) return;
    origin.current = { x: e.nativeEvent.pageX - e.nativeEvent.locationX, y: e.nativeEvent.pageY - e.nativeEvent.locationY };
    setStrokes((l) => [...l, { color: pen.color, width: pen.width, points: [relPt(e)] }]);
  };
  const drawMove = (e: GestureResponderEvent) => {
    const p = relPt(e);
    setStrokes((l) => {
      const last = l[l.length - 1];
      if (!last || last.points.length >= LIMITS.points) return l;
      const [px, py] = last.points[last.points.length - 1];
      if (Math.hypot(p[0] - px, (p[1] - py) * (VB_H / VB_W)) < 0.004) return l;
      return [...l.slice(0, -1), { ...last, points: [...last.points, p] }];
    });
  };

  const addOverlay = (o: Partial<Overlay> & Pick<Overlay, "type" | "text">) => {
    if (overlays.length >= LIMITS.overlays) return;
    const n = overlays.length;
    setOverlays((l) => [...l, { x: 0.5, y: clamp(0.35 + (n % 5) * 0.08), size: o.type === "emoji" ? 0.14 : 0.07, color: "#ffffff", bg: "none", rotation: 0, font: "default", align: "center", animation: "none", ...o }]);
    setSel({ kind: "o", i: n });
  };
  const addSticker = (s: Sticker) => {
    if (stickers.length >= LIMITS.stickers) return;
    setStickers((l) => [...l, s]); setSel({ kind: "s", i: stickers.length }); setStickerForm(null); setWhstoPick(false);
  };
  const spot = STICKER_SPOTS[stickers.length % STICKER_SPOTS.length];
  const selO = sel?.kind === "o" ? overlays[sel.i] : null;
  const selS = sel?.kind === "s" ? stickers[sel.i] : null;
  const patchO = (p: Partial<Overlay>) => sel?.kind === "o" && setOverlays((l) => l.map((o, j) => (j === sel.i ? { ...o, ...p } : o)));
  const patchTiming = (p: { start?: number; end?: number }) => {
    if (!sel) return;
    const fix = <T extends { start?: number; end?: number }>(x: T): T => { const n = { ...x, ...p }; if (n.start !== undefined && n.start <= 0) delete n.start; if (n.end !== undefined && n.end >= outLen - 0.05) delete n.end; return n; };
    if (sel.kind === "o") setOverlays((l) => l.map((o, j) => (j === sel.i ? fix(o) : o))); else setStickers((l) => l.map((s, j) => (j === sel.i ? fix(s) : s)));
  };
  const delSel = () => { if (!sel) return; if (sel.kind === "o") setOverlays((l) => l.filter((_, j) => j !== sel.i)); else setStickers((l) => l.filter((_, j) => j !== sel.i)); setSel(null); };
  const selTiming = selO ?? selS;

  // ── المسودة والنشر ──
  const state = () => ({ edit, settings, music: music?.source === "own" && music.state !== "ready" ? null : music });
  const saveDraft = async () => {
    if (busy) return;
    setBusy("draft");
    try {
      const b = { kind: "reel", mediaId: media?.id ?? null, body: caption.current?.get() ?? body, state: state() };
      const r = draftId ? await api<{ draft: { id: string } }>(`/me/reel-drafts/${draftId}`, { method: "PATCH", body: b }) : await api<{ draft: { id: string } }>("/me/reel-drafts", { body: b });
      setDraftId(r.draft.id); toast(t("re.draftSaved"));
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(null); }
  };
  const mediaReady = !!media && media.status === "ready";
  const musicReady = !music || music.source === "library" || music.state === "ready";
  const tooLong = outLen > maxSec + 0.5;
  const publish = async () => {
    if (!mediaReady || !musicReady || tooLong || busy) return;
    setBusy("publish");
    try {
      await api("/posts", { body: { type: "reel", body: (caption.current?.get() ?? body).trim(), mediaIds: [media!.id], clientKey: clientKey.current, ...settings, ...linkBody(link), edit } });
      if (draftId) await api(`/me/reel-drafts/${draftId}`, { method: "DELETE" }).catch(() => {});
      up.reset(); toast(t("re.published")); router.replace("/(tabs)/reels");
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(null); }
  };

  const upLabel = item && item.state !== "ready" ? (item.state === "error" ? errorText(item.error, t) : item.state === "uploading" ? t("upload.uploading", { p: Math.round(item.progress * 100) }) : item.state === "preparing" ? t("upload.preparing") : t("upload.processing")) : null;
  const editing = step === "edit";
  const swatch = (c: string, active: boolean, onPress: () => void) => <Pressable key={c} onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: active }} accessibilityLabel={c} style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: c, borderWidth: active ? 3 : 1, borderColor: active ? C.gold : C.border }} />;
  const TOOLS: Array<[Exclude<Tool, null>, string, string, boolean]> = [
    ["text", "text", t("re.tools.text"), on("text")], ["emoji", "smile", t("re.tools.emoji"), on("text")], ["stickers", "poll", t("re.tools.stickers"), on("stickers")],
    ["music", "music", t("re.tools.music"), on("music")], ["edit", "scissors", t("re.tools.edit"), true], ["filters", "spark", t("re.tools.filters"), on("filters")],
    ["draw", "brush", t("re.tools.draw"), on("drawing")], ["cover", "image", t("re.tools.cover"), on("cover")],
  ];
  const fmt = (v: number) => `${v.toFixed(1)}s`;

  return (
    <View style={{ flex: 1, backgroundColor: "#000", paddingTop: ins.top, direction: rtl ? "rtl" : "ltr" }} testID="reel-editor">
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={{ alignItems: "center", paddingTop: S(1), ...(Platform.OS === "web" ? ({ userSelect: "none" } as object) : {}) }}>
          <View style={{ width: frameW, height: frameH, borderRadius: R.lg, overflow: "hidden", backgroundColor: "#111" }}>
            {src ? (
              <ReelStage src={src} edit={edit} musicUrl={musicUrl} playing={tool !== "cover"} muted={false} w={frameW} h={frameH} hideLayers={editing} onTime={setNow}>
                {editing && overlays.map((o, i) => (
                  <Draggable key={`o${i}`} x={o.x} y={o.y} w={frameW} h={frameH} boxW={0.9} boxH={0.5} testID="reel-edit-overlay"
                    onSelect={() => tool !== "draw" && setSel({ kind: "o", i })} onMove={(x, y) => tool !== "draw" && setOverlays((l) => l.map((v, j) => (j === i ? { ...v, x, y } : v)))}>
                    <View style={{ opacity: (o.start ?? 0) <= now && (o.end === undefined || now < o.end) ? 1 : 0.35 }}><OverlayText o={o} w={frameW} selected={sel?.kind === "o" && sel.i === i} /></View>
                  </Draggable>
                ))}
                {editing && stickers.map((s, i) => (
                  <Draggable key={`s${i}`} x={s.x} y={s.y} w={frameW} h={frameH} boxW={0.8} boxH={0.6} testID="reel-edit-sticker"
                    onSelect={() => tool !== "draw" && setSel({ kind: "s", i })} onMove={(x, y) => tool !== "draw" && setStickers((l) => l.map((v, j) => (j === i ? { ...v, x, y } : v)))}>
                    <View style={{ borderWidth: sel?.kind === "s" && sel.i === i ? 2 : 0, borderColor: C.gold, borderStyle: "dashed", borderRadius: 16, padding: 2, opacity: (s.start ?? 0) <= now && (s.end === undefined || now < s.end) ? 1 : 0.35 }}><StaticSticker s={s} inert /></View>
                  </Draggable>
                ))}
                {editing && tool === "draw" && <View testID="reel-draw-layer" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true} onResponderTerminationRequest={() => false} onResponderGrant={drawStart} onResponderMove={drawMove} />}
              </ReelStage>
            ) : (
              <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: S(1.5), padding: S(2) }}>
                <Icon name="video" size={44} color={C.gold} />
                <Txt style={{ color: "#fff", textAlign: "center" }}>{t("re.noVideo")}</Txt>
              </View>
            )}
            {upLabel && (
              <View style={{ position: "absolute", bottom: S(1.5), start: S(1.5), end: S(1.5), backgroundColor: C.overlay, padding: S(1), borderRadius: R.sm, gap: 6 }} testID="reel-upload">
                <Txt style={{ color: item?.state === "error" ? C.danger : "#fff", textAlign: "center" }}>{upLabel}</Txt>
                {item?.state === "error" && <Button small kind="secondary" icon="refresh" title={t("upload.retry")} onPress={() => up.retry(item.key)} />}
              </View>
            )}
            <Row style={{ position: "absolute", top: S(1), start: S(1), end: S(1) }}>
              <Pressable onPress={() => (editing ? router.back() : setStep("edit"))} accessibilityRole="button" accessibilityLabel={editing ? t("common.close") : t("re.back")} testID="reel-close"
                style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" }}>
                <Icon name={editing ? "x" : "arrow"} color="#fff" size={22} flip={!editing && !rtl} />
              </Pressable>
              <View style={{ flex: 1 }} />
              {!!vDur && <View style={{ paddingHorizontal: 10, height: 28, borderRadius: 14, backgroundColor: tooLong ? C.danger : "rgba(0,0,0,0.45)", justifyContent: "center" }}><Text style={{ color: "#fff", fontFamily: FONT.semibold, fontSize: 12 }} testID="reel-length">{t("re.length", { s: outLen.toFixed(1) })}</Text></View>}
            </Row>
          </View>
        </View>

        <ScrollView style={{ flex: 1, marginTop: S(1), backgroundColor: C.bg, borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl }} contentContainerStyle={{ padding: S(2), paddingBottom: ins.bottom + S(2), gap: S(1.5) }} keyboardShouldPersistTaps="handled">
          {editing ? (<>
            <Row gap={1} style={{ flexWrap: "wrap" }}>
              {Platform.OS !== "web" && <Button small kind="secondary" icon="camera" title={t("re.camera")} onPress={() => pick("camera")} />}
              <Button small kind="secondary" icon="video" title={t("re.pickVideo")} onPress={() => pick("gallery")} testID="reel-pick" />
              <Button small kind="ghost" icon="bookmark" title={t("re.drafts")} onPress={() => router.push("/reel-drafts")} testID="reel-drafts" />
            </Row>
            {tooLong && <Txt style={{ color: C.danger }}>{t("re.tooLong", { s: maxSec })}</Txt>}
            {!!src && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ direction: rtl ? "rtl" : "ltr" }} contentContainerStyle={{ gap: S(1) }}>
                {TOOLS.filter((x) => x[3]).map(([k, ic, label]) => {
                  const active = tool === k;
                  return (
                    <Pressable key={k} onPress={() => { setTool(active ? null : k); if (k === "text" && !active) addOverlay({ type: "text", text: t("stories.textPh") }); }} accessibilityRole="button" accessibilityState={{ selected: active }} testID={`reel-tool-${k}`}
                      style={{ width: 70, paddingVertical: S(1), borderRadius: R.md, alignItems: "center", gap: 4, backgroundColor: active ? C.purple : C.surface2, borderWidth: 1, borderColor: active ? C.gold : C.border }}>
                      <Icon name={ic} size={20} color={active ? "#fff" : C.text} /><Txt variant="faint" numberOfLines={1} style={{ color: active ? "#fff" : C.text }}>{label}</Txt>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}

            {selO && (
              <View style={{ gap: S(1), padding: S(1.5), borderRadius: R.md, backgroundColor: C.surface }} testID="reel-overlay-edit">
                {selO.type === "text" && <Field value={selO.text} maxLength={200} onChangeText={(v) => patchO({ text: v })} accessibilityLabel={t("stories.addText")} testID="reel-overlay-text" />}
                <Row gap={0.75} style={{ flexWrap: "wrap" }}>{COLORS.map((c) => swatch(c, selO.color === c, () => patchO({ color: c })))}</Row>
                {selO.type === "text" && (<>
                  <Txt variant="small">{t("re.font")}</Txt>
                  <Row gap={0.75} style={{ flexWrap: "wrap" }}>{FONTS.map((f) => <Pill key={f} label={t(`re.fonts.${f}`)} on={(selO.font ?? "default") === f} onPress={() => patchO({ font: f })} testID={`font-${f}`} />)}</Row>
                  <Row gap={0.75} style={{ flexWrap: "wrap" }}>
                    {ALIGNS.map((a) => <Pill key={a} label={t(`re.aligns.${a}`)} on={(selO.align ?? "center") === a} onPress={() => patchO({ align: a })} testID={`align-${a}`} />)}
                    {(["none", "soft", "solid"] as const).map((b) => <Pill key={b} label={`${t("stories.textBg")} ${b === "none" ? "—" : b === "soft" ? "◐" : "●"}`} on={selO.bg === b} onPress={() => patchO({ bg: b })} />)}
                  </Row>
                  <Txt variant="small">{t("re.animation")}</Txt>
                  <Row gap={0.75} style={{ flexWrap: "wrap" }}>{ANIMS.map((a) => <Pill key={a} label={t(`re.animations.${a}`)} on={(selO.animation ?? "none") === a} onPress={() => patchO({ animation: a })} testID={`anim-${a}`} />)}</Row>
                </>)}
                <Slider label={t("stories.size")} value={selO.size} min={0.03} max={0.3} step={0.005} onChange={(v) => patchO({ size: v })} format={(v) => `${Math.round(v * 100)}`} />
                <Slider label="↻" value={selO.rotation} min={-45} max={45} step={1} onChange={(v) => patchO({ rotation: v })} format={(v) => `${v}°`} />
              </View>
            )}
            {selS && <Row style={{ padding: S(1.5), borderRadius: R.md, backgroundColor: C.surface }}><Txt style={{ flex: 1 }}>{selS.type === "location" || selS.type === "whsto" ? t(`re.stickerKinds.${selS.type}`) : selS.type === "gif" ? "GIF" : t(`stories.sticker_${selS.type}`)}</Txt></Row>}
            {selTiming && outLen > 0 && (
              <View style={{ gap: S(0.5), padding: S(1.5), borderRadius: R.md, backgroundColor: C.surface }} testID="reel-timing">
                <Row style={{ justifyContent: "space-between" }}><Txt variant="bold">{t("re.timing")}</Txt><Txt variant="faint">{selTiming.start === undefined && selTiming.end === undefined ? t("re.always") : `${fmt(selTiming.start ?? 0)} – ${fmt(selTiming.end ?? outLen)}`}</Txt></Row>
                <Slider label={t("re.showFrom")} value={selTiming.start ?? 0} min={0} max={Math.max(0.1, outLen - 0.5)} step={0.1} onChange={(v) => patchTiming({ start: Math.min(v, (selTiming.end ?? outLen) - 0.3) })} format={fmt} testID="timing-start" />
                <Slider label={t("re.showTo")} value={selTiming.end ?? outLen} min={0.3} max={outLen} step={0.1} onChange={(v) => patchTiming({ end: Math.max(v, (selTiming.start ?? 0) + 0.3) })} format={fmt} testID="timing-end" />
                <Button small kind="danger" icon="trash" title={t("common.delete")} onPress={delSel} style={{ alignSelf: "flex-start" }} />
              </View>
            )}

            {tool === "emoji" && <Row gap={0.5} style={{ flexWrap: "wrap", justifyContent: "center" }}>{EMOJIS.map((e) => <Pressable key={e} onPress={() => addOverlay({ type: "emoji", text: e })} accessibilityRole="button" accessibilityLabel={e} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 28 }}>{e}</Text></Pressable>)}</Row>}
            {tool === "draw" && (
              <View style={{ gap: S(1) }}>
                <Row gap={0.75} style={{ flexWrap: "wrap" }}>{COLORS.map((c) => swatch(c, pen.color === c, () => setPen((p) => ({ ...p, color: c }))))}</Row>
                <Slider label={t("stories.size")} value={pen.width} min={0.004} max={0.04} step={0.002} onChange={(v) => setPen((p) => ({ ...p, width: v }))} format={(v) => `${Math.round(v * 1000)}`} />
                <Row gap={1}><Button small kind="secondary" icon="refresh" title={t("stories.undo")} disabled={!strokes.length} onPress={() => setStrokes((l) => l.slice(0, -1))} /><Button small kind="ghost" icon="trash" title={t("stories.clear")} disabled={!strokes.length} onPress={() => setStrokes([])} /></Row>
              </View>
            )}
            {tool === "stickers" && (
              <Row gap={1} style={{ flexWrap: "wrap" }}>
                {(["poll", "question", "mention", "hashtag", "location"] as const).filter((k) => stk[k] !== false).map((k) => <Pill key={k} label={k === "location" ? t("re.stickerKinds.location") : t(`stories.sticker_${k}`)} onPress={() => stickers.length < LIMITS.stickers && setStickerForm(k)} testID={`reel-sticker-${k}`} />)}
                {stk.whsto !== false && <Pill label={t("re.stickerKinds.whsto")} onPress={() => setWhstoPick(true)} testID="reel-sticker-whsto" />}
              </Row>
            )}
            {tool === "music" && (
              <View style={{ gap: S(1) }} testID="reel-music">
                {music && (
                  <View style={{ gap: S(0.75), padding: S(1.5), borderRadius: R.md, backgroundColor: C.surface, borderWidth: 1, borderColor: C.gold }}>
                    <Row><Icon name="music" size={18} color={C.gold} /><Txt variant="bold" style={{ flex: 1 }} numberOfLines={1} testID="reel-music-selected">{music.source === "library" ? [music.track.title, music.track.artist].filter(Boolean).join(" · ") : music.name}</Txt></Row>
                    {music.source === "own" && music.state !== "ready" && <Txt variant="faint" style={{ color: music.state === "error" ? C.danger : C.faint }}>{music.state === "error" ? errorText(music.error, t) : music.state === "processing" ? t("upload.processing") : t("upload.uploading", { p: Math.round(music.p * 100) })}</Txt>}
                    {!!musicDur && musicDur > 2 && (<>
                      <MusicWaveform trackId={musicRef?.trackId} mediaId={musicRef?.mediaId} duration={musicDur} start={mRange.start} end={mRange.end} />
                      <Slider label={t("re.musicStart")} value={mRange.start} min={0} max={Math.max(0, Math.floor(musicDur - 1))} step={1} onChange={(v) => setMRange((r) => ({ ...r, start: v, end: r.end !== undefined ? Math.min(musicDur, Math.max(v + 1, Math.min(r.end, v + (mus.maxClipSec ?? 60)))) : undefined }))} format={(v) => `${Math.floor(v)}s`} testID="music-start" />
                      <Slider label={t("re.musicEnd")} value={mRange.end ?? musicDur} min={mRange.start + 1} max={Math.min(musicDur, mRange.start + (mus.maxClipSec ?? 60))} step={1} onChange={(v) => setMRange((r) => ({ ...r, end: v }))} format={(v) => `${Math.floor(v)}s`} testID="music-end" />
                    </>)}
                    <Slider label={t("re.musicVolume")} value={mRange.volume} min={0} max={1} step={0.05} onChange={(v) => setMRange((r) => ({ ...r, volume: v }))} format={(v) => `${Math.round(v * 100)}%`} />
                    <SwitchRow label={t("re.muteOriginal")} value={videoMuted} onChange={setVideoMuted} />
                    <Button small kind="ghost" icon="trash" title={t("re.removeMusic")} onPress={() => { musicAbort.current?.abort(); setMusic(null); }} style={{ alignSelf: "flex-start" }} />
                  </View>
                )}
                {mus.library !== false && (<>
                  <Txt variant="bold">{t("re.library")}</Txt>
                  <Field value={mq} onChangeText={setMq} placeholder={t("re.searchMusic")} icon="search" returnKeyType="search" onSubmitEditing={() => loadTracks()} testID="music-search" />
                  {!!tracks && tracks.length > 0 && (() => {
                    const gs = GENRE_ORDER.filter((g) => tracks.some((tr) => tr.genre === g));
                    return gs.length > 1 && <Row gap={0.75} style={{ flexWrap: "wrap" }} testID="music-genres">{["all", ...gs].map((g) => <Pill key={g} label={t(`re.genres.${g}`)} on={mg === g} onPress={() => setMg(g)} testID={`genre-${g}`} />)}</Row>;
                  })()}
                  {tracks === null ? <Txt variant="faint">{t("common.loading")}</Txt> : !tracks.length ? <Txt variant="faint">{t("re.noTracks")}</Txt> : tracks.filter((tr) => mg === "all" || tr.genre === mg).map((tr) => {
                    const chosen = music?.source === "library" && music.track.id === tr.id;
                    return (
                      <Row key={tr.id} style={{ padding: S(1), borderRadius: R.md, backgroundColor: chosen ? C.purple + "33" : C.surface2 }} testID="music-track">
                        <Pressable onPress={() => setPreview(preview === tr.url ? null : tr.url)} accessibilityRole="button" accessibilityLabel={t("re.preview")} style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: C.purple, alignItems: "center", justifyContent: "center" }}>
                          <Icon name={preview === tr.url ? "pause" : "play"} size={16} color="#fff" fill />
                        </Pressable>
                        <Txt numberOfLines={1} style={{ flex: 1 }}>{tr.title}</Txt>
                        <Button small kind={chosen ? "gold" : "secondary"} title={chosen ? t("re.selected") : t("re.use")} onPress={() => useTrack(tr)} testID="music-use" />
                      </Row>
                    );
                  })}
                  {!!credit && <Txt variant="faint" style={{ fontSize: 10.5 }} testID="music-credit">{credit}</Txt>}
                </>)}
                {mus.userUpload !== false && <Button small kind="secondary" icon="upload" title={t("re.ownAudio")} onPress={pickOwn} style={{ alignSelf: "flex-start" }} />}
              </View>
            )}
            {tool === "edit" && (
              <View style={{ gap: S(1) }} testID="reel-edit-panel">
                {vDur && trim && on("trim") ? (<>
                  <Txt variant="bold">{t("re.trim")}</Txt>
                  <Slider label={t("re.trimStart")} value={trim[0]} min={0} max={vDur} step={0.1} onChange={(v) => setTrim([Math.max(0, Math.min(v, trim[1] - 1)), trim[1]])} format={fmt} testID="reel-trim-start" />
                  <Slider label={t("re.trimEnd")} value={trim[1]} min={0} max={vDur} step={0.1} onChange={(v) => setTrim([trim[0], Math.min(vDur, Math.max(v, trim[0] + 1))])} format={fmt} testID="reel-trim-end" />
                </>) : null}
                {on("speed") && (<><Txt variant="bold">{t("re.speed")}</Txt><Row gap={0.75} style={{ flexWrap: "wrap" }}>{SPEEDS.map((s) => <Pill key={s} label={`${s}×`} on={speed === s} onPress={() => setSpeed(s)} testID={`speed-${s}`} />)}</Row></>)}
                <Txt variant="bold">{t("re.aspect")}</Txt>
                <Row gap={0.75} style={{ flexWrap: "wrap" }}>{ASPECTS.map((a) => <Pill key={a} label={a} on={aspect === a} onPress={() => setAspect(a)} testID={`aspect-${a}`} />)}</Row>
                <SwitchRow label={t("re.muteOriginal")} value={videoMuted} onChange={setVideoMuted} />
                {!videoMuted && <Slider label={t("re.videoVolume")} value={videoVolume} min={0} max={1} step={0.05} onChange={setVideoVolume} format={(v) => `${Math.round(v * 100)}%`} />}
              </View>
            )}
            {tool === "filters" && (
              <View style={{ gap: S(1) }}>
                <Row gap={0.75} style={{ flexWrap: "wrap" }}>{FILTERS.map((f) => <Pill key={f} label={t(`re.filters.${f}`)} color={FILTER_SWATCH[f]} on={filter === f} onPress={() => setFilter(f)} testID={`filter-${f}`} />)}</Row>
                <Txt variant="bold">{t("re.effect")}</Txt>
                <Row gap={0.75} style={{ flexWrap: "wrap" }}>{EFFECTS.map((f) => <Pill key={f} label={t(`re.effects.${f}`)} on={effect === f} onPress={() => setEffect(f)} testID={`effect-${f}`} />)}</Row>
              </View>
            )}
            {tool === "cover" && vDur && (
              <View style={{ gap: S(0.5) }}>
                <Txt variant="faint">{t("re.coverHint")}</Txt>
                <Slider label={t("re.cover")} value={coverTime} min={trim?.[0] ?? 0} max={Math.max(0.1, (trim?.[1] ?? vDur) - 0.1)} step={0.1} onChange={setCoverTime} format={(v) => t("re.coverAt", { s: v.toFixed(1) })} testID="reel-cover" />
              </View>
            )}
            <Row gap={1}>
              <Button kind="secondary" icon="bookmark" title={t("re.saveDraft")} loading={busy === "draft"} disabled={!media || !!busy} onPress={saveDraft} testID="reel-save-draft" style={{ flex: 1 }} />
              <Button icon="arrow" title={t("re.next")} disabled={!src || tooLong} onPress={() => { setSel(null); setTool(null); setStep("publish"); }} testID="reel-next" style={{ flex: 1 }} />
            </Row>
          </>) : (<>
            <Txt variant="bold">{t("re.caption")}</Txt>
            <MentionComposer ref={caption} onChange={setBody} placeholder={t("re.captionPh")} maxLength={5000} testID="reel-caption" />
            <Txt variant="muted">{t("feed.visibility")}</Txt>
            <Row gap={0.75} style={{ flexWrap: "wrap" }}>{VIS.map((v) => <Pill key={v} label={t(`feed.${v}`)} on={settings.visibility === v} onPress={() => setSettings((s) => ({ ...s, visibility: v }))} testID={`vis-${v}`} />)}</Row>
            <SwitchRow label={t("postMenu.allowComments")} value={settings.allowComments} onChange={(v) => setSettings((s) => ({ ...s, allowComments: v }))} />
            <SwitchRow label={t("postMenu.allowDownload")} hint={t("postMenu.allowDownloadHint")} value={settings.allowDownload} onChange={(v) => setSettings((s) => ({ ...s, allowDownload: v }))} />
            <SwitchRow label={t("re.allowRemix")} value={settings.allowDuet} onChange={(v) => setSettings((s) => ({ ...s, allowDuet: v }))} />
            <PostLinkFields value={link} onChange={setLink} />
            <Row gap={1}>
              <Button kind="secondary" icon="bookmark" title={t("re.saveDraft")} loading={busy === "draft"} disabled={!media || !!busy} onPress={saveDraft} style={{ flex: 1 }} />
              <Button icon="send" title={!mediaReady ? upLabel ?? t("re.processing") : !musicReady ? t("upload.processing") : t("re.publish")} loading={busy === "publish"} disabled={!mediaReady || !musicReady || tooLong || !!busy} onPress={publish} testID="reel-publish" style={{ flex: 1 }} />
            </Row>
          </>)}
        </ScrollView>
      </KeyboardAvoidingView>
      {stickerForm && <StickerForm kind={stickerForm} pos={spot} onAdd={addSticker} onClose={() => setStickerForm(null)} />}
      {whstoPick && (
        <Sheet title={t("re.whstoPick")} onClose={() => setWhstoPick(false)}>
          <Row gap={1} style={{ flexWrap: "wrap", justifyContent: "center" }}>
            {WHSTO_STICKERS.map((w) => <Pressable key={w.key} onPress={() => addSticker({ type: "whsto", key: w.key, ...spot })} accessibilityRole="button" accessibilityLabel={w.label ?? "WHSTO"} testID="whsto-option" style={{ padding: 4 }}><StaticSticker s={{ type: "whsto", key: w.key, x: 0, y: 0, scale: 0.8 }} inert /></Pressable>)}
          </Row>
        </Sheet>
      )}
    </View>
  );
}
