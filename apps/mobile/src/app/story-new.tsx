import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions, type GestureResponderEvent } from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, isCancelled, uploadUri, waitReady, type MediaRef } from "../lib/api";
import { useUploads, type UpItem } from "../lib/useUploads";
import { uuid } from "../lib/uuid";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { C, FONT, R, S } from "../lib/theme";
import { Button, Chip, Field, Row, Sheet, SwitchRow, Txt, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { fetchStories } from "../components/Stories";
import { OverlayText, StaticSticker, StoryCanvas, centeredBox } from "../components/stories/StoryCanvas";
import { Slider } from "../components/stories/Slider";
import { PeoplePicker, PrivacyFields, type Privacy } from "../components/stories/Privacy";
import { BACKGROUNDS, COLORS, EMOJIS, LIMITS, RATIO, STICKER_SPOTS, VB_H, VB_W, clamp, parseBackground, type Overlay, type Sticker, type StoryData, type Stroke } from "../components/stories/model";

type Tool = null | "text" | "emoji" | "draw" | "music" | "stickers" | "video";
type Up = { state: "uploading" | "processing" | "ready" | "error"; p: number; media?: MediaRef; error?: unknown };
type Music = { uri: string; name: string; title: string; start: number; volume: number };

/** عنصر يُسحب داخل الإطار (نص أو رمز أو ملصق) ويُختار بلمسة */
function Draggable({ x, y, w, h, boxW, boxH, onMove, onSelect, children, testID }: { x: number; y: number; w: number; h: number; boxW: number; boxH: number; onMove: (x: number, y: number) => void; onSelect: () => void; children: ReactNode; testID?: string }) {
  const st = useRef({ px: 0, py: 0, x: 0, y: 0 });
  return (
    <View pointerEvents="box-none" style={centeredBox(x, y, w, h, boxW, boxH)}>
      <View testID={testID}
        onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
        onResponderGrant={(e) => { st.current = { px: e.nativeEvent.pageX, py: e.nativeEvent.pageY, x, y }; onSelect(); }}
        onResponderMove={(e) => onMove(clamp(st.current.x + (e.nativeEvent.pageX - st.current.px) / w), clamp(st.current.y + (e.nativeEvent.pageY - st.current.py) / h))}>
        {children}
      </View>
    </View>
  );
}

/**
 * إنشاء قصة (نفس أدوات الموقع): التقاط أو اختيار صورة/فيديو أو قصة نصية، نصوص ورموز ورسم وملصقات وموسيقى،
 * قص الفيديو والتحكم بالصوت، ثم المدة والجمهور والخصوصية ومعاينة كاملة قبل النشر. الملف يُرفع فور اختياره.
 */
export default function NewStory() {
  const { t, rtl } = useI18n();
  const toast = useToast();
  const ins = useSafeAreaInsets();
  const win = useWindowDimensions();
  const up = useUploads("story", { max: 1 });
  const item: UpItem | undefined = up.items[0];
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
  const [privacy, setPrivacy] = useState<Privacy>({ audience: "followers", customAudience: [], hiddenFrom: [], allowReplies: true, allowShare: true });
  const [tool, setTool] = useState<Tool>(null);
  const [step, setStep] = useState<"edit" | "publish">("edit");
  const [busy, setBusy] = useState(false);
  const clientKey = useRef(uuid().replace(/-/g, "").slice(0, 32));
  useEffect(() => () => musicAbort.current?.abort(), []);

  // الإطار يأخذ أكبر مساحة ممكنة مع ترك مكان للأدوات أسفله
  const frameW = Math.min(win.width - S(2), ((win.height - ins.top - ins.bottom) * 0.56) / RATIO);
  const frameH = frameW * RATIO;

  const kind = item?.file.kind ?? null;
  const vDur = kind === "video" && item?.file.durationMs ? item.file.durationMs / 1000 : (kind === "video" && item?.media?.durationMs ? item.media.durationMs / 1000 : null);
  useEffect(() => { setTrim(vDur ? [0, Math.round(vDur * 10) / 10] : null); }, [item?.key, vDur]);

  const pick = async (source: "gallery" | "camera") => {
    let res: ImagePicker.ImagePickerResult;
    if (source === "camera") {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) { toast(t("upload.cameraDenied")); return; }
      res = await ImagePicker.launchCameraAsync({ mediaTypes: ["images", "videos"], quality: 0.9, videoMaxDuration: 60 });
    } else {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) { toast(t("mobile.photosDenied")); return; }
      res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], quality: 0.9 });
    }
    if (res.canceled || !res.assets?.length) return;
    const bad = await up.add(res.assets.slice(0, 1), true);
    if (bad) toast(errorText(bad, t));
    else setTool(null);
  };
  const clearMedia = () => { up.clear(); setTrim(null); if (tool === "video") setTool(null); };

  const pickMusic = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ["audio/*"], copyToCacheDirectory: true, multiple: false });
    if (r.canceled || !r.assets?.length) return;
    const a = r.assets[0];
    const okType = (a.mimeType ?? "").startsWith("audio/") || /\.(mp3|m4a|aac|ogg|oga|wav)$/i.test(a.name);
    if (!okType) { toast(t("stories.audioOnly")); return; }
    musicAbort.current?.abort();
    const ext = a.name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? "mp3";
    const type = a.mimeType && a.mimeType.startsWith("audio/") ? a.mimeType : ext === "m4a" ? "audio/mp4" : ext === "ogg" || ext === "oga" ? "audio/ogg" : ext === "wav" ? "audio/wav" : "audio/mpeg";
    setMusic({ uri: a.uri, name: a.name, title: a.name.replace(/\.[^.]+$/, "").slice(0, 120), start: 0, volume: 1 });
    const ac = new AbortController(); musicAbort.current = ac;
    setMusicUp({ state: "uploading", p: 0 });
    try {
      const u = await uploadUri({ uri: a.uri, name: a.name.replace(/[^\w.-]+/g, "_") || `audio.${ext}`, type }, { purpose: "story_music" }, { signal: ac.signal, onProgress: (p) => setMusicUp({ state: p >= 1 ? "processing" : "uploading", p }) });
      const m = u.media.status === "ready" ? u.media : await waitReady(u.media.id, 5 * 60_000, ac.signal);
      setMusicUp({ state: "ready", p: 1, media: m });
    } catch (e) { if (!isCancelled(e)) { setMusicUp({ state: "error", p: 0, error: e }); toast(errorText(e, t)); } }
  };
  const removeMusic = () => { musicAbort.current?.abort(); setMusic(null); setMusicUp(null); };
  const musicDur = musicUp?.media?.durationMs ? musicUp.media.durationMs / 1000 : null;

  const type = (kind ?? "text") as StoryData["type"];
  const draft: StoryData = useMemo(() => ({
    id: "draft", type, text: type === "text" ? text : null, background: type === "text" ? bg : null,
    media: item ? { id: `local-${item.key}`, kind: item.file.kind, urls: (item.file.kind === "video" ? { mp4: item.file.uri } : { lg: item.file.uri }) as Record<string, string> } : null,
    overlays, drawing: strokes, stickers, durationSec, videoMuted, videoVolume, trimStart: trim?.[0] ?? null, trimEnd: trim?.[1] ?? null,
    music: music ? { id: `local-${music.uri}`, kind: "audio", urls: { audio: music.uri } } : null, musicTitle: music?.title ?? null, musicStart: music?.start ?? 0, musicVolume: music?.volume ?? 1,
  }), [type, text, bg, item, overlays, strokes, stickers, durationSec, videoMuted, videoVolume, trim, music]);

  // ── الرسم ──
  const origin = useRef({ x: 0, y: 0 });
  const relPt = (e: GestureResponderEvent): [number, number] => [clamp((e.nativeEvent.pageX - origin.current.x) / frameW), clamp((e.nativeEvent.pageY - origin.current.y) / frameH)];
  const drawStart = (e: GestureResponderEvent) => {
    if (strokes.length >= LIMITS.strokes) { toast(`${LIMITS.strokes}`); return; }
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
    setOverlays((l) => [...l, { x: 0.5, y: clamp(0.35 + (n % 5) * 0.08), size: o.type === "emoji" ? 0.14 : 0.07, color: "#ffffff", bg: "none", rotation: 0, ...o }]);
    setSel({ kind: "o", i: n });
  };
  const addSticker = (s: Sticker) => {
    if (stickers.length >= LIMITS.stickers) return;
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

  const hasContent = type === "text" ? !!text.trim() : !!item;
  const mediaReady = type === "text" || item?.state === "ready";
  const musicReady = !music || musicUp?.state === "ready";
  const privacyOk = privacy.audience !== "private" || privacy.customAudience.length > 0;
  const publish = async () => {
    if (!hasContent || !mediaReady || !musicReady || !privacyOk || busy) return;
    setBusy(true);
    try {
      const vid = type === "video";
      const fullTrim = !trim || !vDur || (trim[0] <= 0.05 && trim[1] >= vDur - 0.05);
      await api("/stories", {
        body: {
          type, clientKey: clientKey.current, mediaId: item?.media?.id, text: type === "text" ? text.trim() : undefined, background: type === "text" ? bg : undefined,
          overlays: overlays.filter((o) => o.text.trim()), drawing: strokes, stickers,
          durationSec, videoMuted: vid ? videoMuted : false, videoVolume: vid ? videoVolume : 1,
          ...(vid && !fullTrim ? { trimStart: trim![0], trimEnd: trim![1] } : {}),
          ...(music && musicUp?.media ? { musicMediaId: musicUp.media.id, musicTitle: music.title.trim() || undefined, musicStart: music.start, musicVolume: music.volume } : {}),
          audience: privacy.audience, customAudience: privacy.audience === "private" ? privacy.customAudience : undefined, hiddenFrom: privacy.hiddenFrom,
          allowReplies: privacy.allowReplies, allowShare: privacy.allowShare,
        },
      });
      up.reset();
      await fetchStories().catch(() => {});
      toast(t("stories.published"));
      router.back();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };

  const upLabel = item && item.state !== "ready" ? (item.state === "error" ? errorText(item.error, t) : item.state === "uploading" ? t("upload.uploading", { p: Math.round(item.progress * 100) }) : item.state === "preparing" ? t("upload.preparing") : t("upload.processing")) : null;
  const editing = step === "edit";
  const swatch = (c: string, on: boolean, onPress: () => void, size = 30) => {
    const b = parseBackground(c);
    return (
      <Pressable key={c} onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={c}
        style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", borderWidth: on ? 3 : 1, borderColor: on ? C.gold : C.border, backgroundColor: "solid" in b ? b.solid : undefined }}>
        {"colors" in b && <LinearGradient colors={b.colors} locations={b.locations} style={{ flex: 1 }} />}
      </Pressable>
    );
  };
  const TOOLS: Array<[Exclude<Tool, null>, string, string]> = [["text", "text", t("stories.text")], ["emoji", "smile", t("stories.emoji")], ["draw", "brush", t("stories.draw")], ["stickers", "poll", t("stories.stickers")], ["music", "music", t("stories.music")], ...(kind === "video" ? [["video", "scissors", t("stories.trim")] as [Exclude<Tool, null>, string, string]] : [])];

  return (
    <View style={{ flex: 1, backgroundColor: "#000", paddingTop: ins.top, direction: rtl ? "rtl" : "ltr" }} testID="story-composer">
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        {/* الإطار كما سيظهر للمشاهدين */}
        {/* userSelect: على الويب يمنع تحديدُ نصٍّ بعد السحب بدءَ سحبِ HTML يقطع الرسم */}
        <View style={{ alignItems: "center", paddingTop: S(1), ...(Platform.OS === "web" ? ({ userSelect: "none" } as object) : {}) }}>
          <StoryCanvas story={editing ? { ...draft, text: null } : draft} width={frameW} playing muted={editing && tool !== "video" && tool !== "music"} inert={editing} hideLayers={editing} loopTrim={editing}
            onVideoEnd={() => {}} style={{ borderRadius: R.lg }}>
            {editing && type === "text" && (
              <View style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, justifyContent: "center", padding: 0.08 * frameW }} pointerEvents="box-none">
                <TextInput value={text} onChangeText={setText} maxLength={500} multiline placeholder={t("stories.write")} placeholderTextColor="rgba(255,255,255,0.7)" accessibilityLabel={t("stories.write")} testID="story-text"
                  style={{ color: "#fff", fontSize: 0.075 * frameW, lineHeight: 0.075 * frameW * 1.25, fontFamily: FONT.bold, textAlign: "center" }} />
              </View>
            )}
            {editing && overlays.map((o, i) => (
              <Draggable key={`o${i}`} x={o.x} y={o.y} w={frameW} h={frameH} boxW={0.9} boxH={0.5} testID="story-overlay"
                onSelect={() => { if (tool !== "draw") setSel({ kind: "o", i }); }} onMove={(x, y) => tool !== "draw" && setOverlays((l) => l.map((v, j) => (j === i ? { ...v, x, y } : v)))}>
                <OverlayText o={o} w={frameW} selected={sel?.kind === "o" && sel.i === i} />
              </Draggable>
            ))}
            {editing && stickers.map((s, i) => (
              <Draggable key={`s${i}`} x={s.x} y={s.y} w={frameW} h={frameH} boxW={0.8} boxH={0.6} testID="story-sticker"
                onSelect={() => { if (tool !== "draw") setSel({ kind: "s", i }); }} onMove={(x, y) => tool !== "draw" && setStickers((l) => l.map((v, j) => (j === i ? { ...v, x, y } : v)))}>
                <View style={{ borderWidth: sel?.kind === "s" && sel.i === i ? 2 : 0, borderColor: C.gold, borderStyle: "dashed", borderRadius: 16, padding: 2 }}><StaticSticker s={s} inert /></View>
              </Draggable>
            ))}
            {editing && tool === "draw" && (
              <View testID="story-draw-layer" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }}
                onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
                onResponderGrant={drawStart} onResponderMove={drawMove} />
            )}
            {upLabel && (
              <View style={{ position: "absolute", bottom: S(1.5), start: S(1.5), end: S(1.5), backgroundColor: C.overlay, padding: S(1), borderRadius: R.sm, gap: 6 }} testID="story-upload">
                <Txt style={{ color: item?.state === "error" ? C.danger : "#fff", textAlign: "center" }}>{upLabel}</Txt>
                {item?.state !== "error" ? <View style={{ height: 4, borderRadius: 2, backgroundColor: "#fff3", overflow: "hidden" }}><View style={{ height: 4, width: `${item?.state === "processing" ? 100 : Math.max(4, Math.round((item?.progress ?? 0) * 100))}%`, backgroundColor: item?.state === "processing" ? C.gold : C.purple }} /></View>
                  : <Button small kind="secondary" icon="refresh" title={t("upload.retry")} onPress={() => up.retry(item.key)} />}
              </View>
            )}
          </StoryCanvas>
          <Row style={{ position: "absolute", top: S(2), start: (win.width - frameW) / 2 + S(1), end: (win.width - frameW) / 2 + S(1) }}>
            <Pressable onPress={() => (editing ? router.back() : setStep("edit"))} accessibilityRole="button" accessibilityLabel={editing ? t("common.close") : t("common.back")} testID="composer-close"
              style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(0,0,0,0.4)", alignItems: "center", justifyContent: "center" }}>
              <Icon name={editing ? "x" : "arrow"} color="#fff" size={22} flip={!editing && !rtl} />
            </Pressable>
            <View style={{ flex: 1 }} />
            {editing && item && <Pressable onPress={clearMedia} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 36, paddingHorizontal: S(1.5), borderRadius: 18, backgroundColor: "rgba(0,0,0,0.4)" }}><Icon name="trash" color="#fff" size={16} /><Txt style={{ color: "#fff" }}>{t("stories.text")}</Txt></Pressable>}
          </Row>
        </View>

        <ScrollView style={{ flex: 1, marginTop: S(1), backgroundColor: C.bg, borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl }} contentContainerStyle={{ padding: S(2), paddingBottom: ins.bottom + S(2), gap: S(1.5) }} keyboardShouldPersistTaps="handled">
          {editing ? (<>
            <Row gap={1} style={{ flexWrap: "wrap" }}>
              {Platform.OS !== "web" && <Button small kind="secondary" icon="camera" title={t("stories.camera")} onPress={() => pick("camera")} testID="story-camera" />}
              <Button small kind="secondary" icon="image" title={t("stories.pick")} onPress={() => pick("gallery")} testID="story-pick" />
            </Row>
            {!item && <Row gap={1} style={{ flexWrap: "wrap" }} accessibilityRole="radiogroup" accessibilityLabel={t("stories.background")}>{BACKGROUNDS.map((c) => swatch(c, bg === c, () => setBg(c)))}</Row>}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ direction: rtl ? "rtl" : "ltr" }} contentContainerStyle={{ gap: S(1) }}>
              {TOOLS.map(([k, ic, label]) => {
                const on = tool === k;
                return (
                  <Pressable key={k} onPress={() => { setTool(on ? null : k); if (k === "text" && !on) addOverlay({ type: "text", text: t("stories.textPh") }); }} accessibilityRole="button" accessibilityState={{ selected: on }} testID={`tool-${k}`}
                    style={{ width: 72, paddingVertical: S(1), borderRadius: R.md, alignItems: "center", gap: 4, backgroundColor: on ? C.purple : C.surface2, borderWidth: 1, borderColor: on ? C.purple : C.border }}>
                    <Icon name={ic} size={20} color={on ? "#fff" : C.text} /><Txt variant="faint" numberOfLines={1} style={{ color: on ? "#fff" : C.text }}>{label}</Txt>
                  </Pressable>
                );
              })}
            </ScrollView>

            {selO && (
              <View style={{ gap: S(1), padding: S(1.5), borderRadius: R.md, backgroundColor: C.surface }} testID="overlay-edit">
                {selO.type === "text" && <Field value={selO.text} maxLength={200} onChangeText={(v) => patchSel({ text: v })} accessibilityLabel={t("stories.addText")} testID="overlay-text" />}
                <Row gap={0.75} style={{ flexWrap: "wrap" }}>{COLORS.map((c) => swatch(c, selO.color === c, () => patchSel({ color: c }), 26))}</Row>
                {selO.type === "text" && <Row gap={0.75}>{(["none", "soft", "solid"] as const).map((b) => <Chip key={b} label={`${t("stories.textBg")} ${b === "none" ? "—" : b === "soft" ? "◐" : "●"}`} active={selO.bg === b} onPress={() => patchSel({ bg: b })} />)}</Row>}
                <Slider label={t("stories.size")} value={selO.size} min={0.03} max={0.3} step={0.005} onChange={(v) => patchSel({ size: v })} format={(v) => `${Math.round(v * 100)}`} />
                <Slider label="↻" value={selO.rotation} min={-45} max={45} step={1} onChange={(v) => patchSel({ rotation: v })} format={(v) => `${v}°`} />
                <Button small kind="danger" icon="trash" title={t("common.delete")} onPress={delSel} style={{ alignSelf: "flex-start" }} />
              </View>
            )}
            {sel?.kind === "s" && stickers[sel.i] && (
              <Row style={{ padding: S(1.5), borderRadius: R.md, backgroundColor: C.surface }}><Txt style={{ flex: 1 }}>{t(`stories.sticker_${stickers[sel.i].type}`)}</Txt><Button small kind="danger" icon="trash" title={t("common.delete")} onPress={delSel} /></Row>
            )}

            {tool === "emoji" && (
              <Row gap={0.5} style={{ flexWrap: "wrap", justifyContent: "center" }}>
                {EMOJIS.map((e) => <Pressable key={e} onPress={() => addOverlay({ type: "emoji", text: e })} accessibilityRole="button" accessibilityLabel={e} testID="emoji-pick" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 28 }}>{e}</Text></Pressable>)}
              </Row>
            )}
            {tool === "draw" && (
              <View style={{ gap: S(1) }}>
                <Row gap={0.75} style={{ flexWrap: "wrap" }}>{COLORS.map((c) => swatch(c, pen.color === c, () => setPen((p) => ({ ...p, color: c })), 26))}</Row>
                <Slider label={t("stories.size")} value={pen.width} min={0.004} max={0.04} step={0.002} onChange={(v) => setPen((p) => ({ ...p, width: v }))} format={(v) => `${Math.round(v * 1000)}`} />
                <Row gap={1}>
                  <Button small kind="secondary" icon="refresh" title={t("stories.undo")} disabled={!strokes.length} onPress={() => setStrokes((l) => l.slice(0, -1))} testID="draw-undo" />
                  <Button small kind="ghost" icon="trash" title={t("stories.clear")} disabled={!strokes.length} onPress={() => setStrokes([])} />
                </Row>
              </View>
            )}
            {tool === "stickers" && (
              <Row gap={1} style={{ flexWrap: "wrap" }}>
                {(["poll", "question", "mention", "hashtag", "link"] as const).map((k) => <Chip key={k} label={t(`stories.sticker_${k}`)} onPress={() => stickers.length < LIMITS.stickers && setStickerForm(k)} />)}
              </Row>
            )}
            {tool === "music" && (
              <View style={{ gap: S(1) }}>
                {!music ? <Button small kind="secondary" icon="music" title={t("stories.uploadAudio")} onPress={pickMusic} testID="music-pick" style={{ alignSelf: "flex-start" }} /> : (<>
                  <Field label={t("stories.musicTitle")} value={music.title} maxLength={120} onChangeText={(v) => setMusic({ ...music, title: v })} />
                  {musicDur && musicDur > 2 ? <Slider label={t("stories.musicStart")} value={music.start} min={0} max={Math.max(0, Math.floor(musicDur - 1))} step={1} onChange={(v) => setMusic({ ...music, start: v })} format={(v) => `${Math.floor(v)}s`} /> : null}
                  <Slider label={t("stories.musicVolume")} value={music.volume} min={0} max={1} step={0.05} onChange={(v) => setMusic({ ...music, volume: v })} format={(v) => `${Math.round(v * 100)}%`} />
                  <Row gap={1}>
                    <Txt variant="faint" style={{ flex: 1, color: musicUp?.state === "error" ? C.danger : C.faint }} numberOfLines={2}>
                      {musicUp?.state === "ready" ? `✓ ${music.name}` : musicUp?.state === "error" ? errorText(musicUp.error, t) : musicUp?.state === "processing" ? t("upload.processing") : t("upload.uploading", { p: Math.round((musicUp?.p ?? 0) * 100) })}
                    </Txt>
                    <Button small kind="ghost" icon="trash" title={t("stories.removeMusic")} onPress={removeMusic} />
                  </Row>
                </>)}
              </View>
            )}
            {tool === "video" && kind === "video" && (
              <View style={{ gap: S(1) }}>
                {vDur && trim ? (<>
                  <Txt variant="bold">{t("stories.trim")} · {(trim[1] - trim[0]).toFixed(1)}s</Txt>
                  <Slider label={t("stories.trimStart")} value={trim[0]} min={0} max={vDur} step={0.1} onChange={(v) => setTrim([Math.max(0, Math.min(v, trim[1] - 1)), trim[1]])} format={(v) => `${v.toFixed(1)}s`} testID="trim-start" />
                  <Slider label={t("stories.trimEnd")} value={trim[1]} min={0} max={vDur} step={0.1} onChange={(v) => setTrim([trim[0], Math.min(vDur, Math.max(v, trim[0] + 1))])} format={(v) => `${v.toFixed(1)}s`} testID="trim-end" />
                </>) : null}
                <SwitchRow label={t("stories.mute")} value={videoMuted} onChange={setVideoMuted} />
                {!videoMuted && <Slider label={t("stories.videoVolume")} value={videoVolume} min={0} max={1} step={0.05} onChange={setVideoVolume} format={(v) => `${Math.round(v * 100)}%`} />}
              </View>
            )}
            <Button full icon="eye" title={t("stories.preview")} disabled={!hasContent} onPress={() => { setSel(null); setTool(null); setStep("publish"); }} testID="composer-next" />
          </>) : (<>
            {type !== "video" && <Slider label={t("stories.duration")} value={durationSec} min={3} max={15} step={1} onChange={setDurationSec} format={(n) => t("stories.seconds", { n })} testID="story-duration" />}
            <PrivacyFields value={privacy} onChange={setPrivacy} />
            <Button full icon="send" title={!mediaReady ? upLabel ?? t("upload.processing") : !musicReady ? t("upload.processing") : t("stories.publish")} loading={busy} disabled={!mediaReady || !musicReady || !privacyOk} onPress={publish} testID="story-publish" />
          </>)}
        </ScrollView>
      </KeyboardAvoidingView>
      {stickerForm && <StickerForm kind={stickerForm} pos={STICKER_SPOTS[stickers.length % STICKER_SPOTS.length]} onAdd={addSticker} onClose={() => setStickerForm(null)} />}
    </View>
  );
}

function StickerForm({ kind, pos, onAdd, onClose }: { kind: "poll" | "question" | "mention" | "hashtag" | "link"; pos: { x: number; y: number }; onAdd: (s: Sticker) => void; onClose: () => void }) {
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
    else onAdd({ type: "link", url: v, ...pos });
  };
  const label = kind === "poll" ? t("stories.pollQuestion") : kind === "question" ? t("stories.questionPrompt") : kind === "hashtag" ? t("stories.hashtag") : t("stories.link");
  return (
    <Sheet title={t(`stories.sticker_${kind}`)} onClose={onClose}>
      <Field autoFocus placeholder={label} accessibilityLabel={label} value={q} onChangeText={setQ} maxLength={kind === "link" ? 300 : 100} autoCapitalize={kind === "link" ? "none" : "sentences"} keyboardType={kind === "link" ? "url" : "default"} testID="sticker-q" />
      {kind === "poll" && opts.map((o, i) => (
        <Field key={i} placeholder={t("stories.pollOption", { n: i + 1 })} value={o} maxLength={40} testID="sticker-opt"
          onChangeText={(v) => setOpts((l) => { const n = l.map((x, j) => (j === i ? v : x)); return n.length < 4 && n.every((x) => x.trim()) ? [...n, ""] : n; })} />
      ))}
      <Button full icon="plus" title={t("stories.addSticker")} disabled={!valid} onPress={add} testID="sticker-add" />
    </Sheet>
  );
}
