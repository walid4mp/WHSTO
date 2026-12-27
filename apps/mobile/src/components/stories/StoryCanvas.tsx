import { useEffect, useRef, useState, type ReactNode } from "react";
import { Linking, Platform, Pressable, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { router } from "expo-router";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useVideoPlayer, VideoView } from "expo-video";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import Svg, { Path } from "react-native-svg";
import { C, FONT } from "../../lib/theme";
import { Icon } from "../Icon";
import { RATIO, VB_H, VB_W, WHSTO_STICKERS, audioSrc, linkHost, mediaSrc, parseBackground, strokePath, type MediaLite, type Overlay, type Sticker, type StoryData } from "./model";
import { registerPlayer } from "../../lib/playback";

/** خطوط النص (نفس الأسماء في الموقع) */
export function fontStyle(o: Overlay, fs: number): TextStyle {
  switch (o.font) {
    case "serif": return { fontFamily: Platform.select({ ios: "Georgia", android: "serif", default: "Georgia, serif" }), fontWeight: "700" };
    case "mono": return { fontFamily: Platform.select({ ios: "Courier", android: "monospace", default: "ui-monospace, monospace" }), fontWeight: "700" };
    case "hand": return { fontFamily: FONT.semibold, fontStyle: "italic" };
    case "neon": return { fontFamily: FONT.bold, textShadowColor: o.color, textShadowRadius: fs * 0.35, textShadowOffset: { width: 0, height: 0 } };
    case "bold": return { fontFamily: FONT.bold, fontWeight: "900" };
    default: return { fontFamily: FONT.bold };
  }
}

/** موضع عنصر بمركزه عند (x, y) داخل الإطار دون قياسه: صندوق ثابت يتوسّط النقطة */
export function centeredBox(x: number, y: number, w: number, h: number, boxW = 0.9, boxH = 0.5): ViewStyle {
  return { position: "absolute", left: x * w - (boxW * w) / 2, top: y * h - (boxH * h) / 2, width: boxW * w, height: boxH * h, alignItems: "center", justifyContent: "center" };
}

export function OverlayText({ o, w, selected, text }: { o: Overlay; w: number; selected?: boolean; text?: string }) {
  const bg = o.bg === "solid" ? (o.color.toLowerCase() === "#ffffff" ? "#000000cc" : "#ffffffee") : o.bg === "soft" ? "rgba(0,0,0,0.45)" : "transparent";
  const fs = o.size * w;
  return (
    <View style={{ transform: [{ rotate: `${o.rotation || 0}deg` }], maxWidth: "100%", borderRadius: fs * 0.3, backgroundColor: bg, paddingHorizontal: o.bg === "none" ? 0 : fs * 0.4, paddingVertical: o.bg === "none" ? 0 : fs * 0.15, borderWidth: selected ? 2 : 0, borderColor: C.gold, borderStyle: "dashed" }}>
      <Text style={[{ color: o.color, fontSize: fs, lineHeight: fs * 1.25, fontFamily: o.type === "emoji" ? undefined : FONT.bold, textAlign: o.align ?? "center", textShadowColor: o.bg === "none" && o.type === "text" ? "rgba(0,0,0,0.6)" : undefined, textShadowRadius: o.bg === "none" && o.type === "text" ? 4 : 0 }, o.type === "text" && o.font && o.font !== "default" ? fontStyle(o, fs) : null]}>
        {text ?? o.text ?? "…"}
      </Text>
    </View>
  );
}

/** الملصق كما يظهر دون تفاعل (المحرر، صاحب القصة، الإحصاءات) */
export function StaticSticker({ s, inert, results }: { s: Sticker; inert?: boolean; results?: Record<string, number> | null }) {
  if (s.type === "poll") {
    const total = results ? Object.values(results).reduce((a, b) => a + b, 0) : 0;
    return (
      <View style={st.card}>
        <Text style={st.q}>{s.question}</Text>
        {s.options.map((o) => {
          const pct = results && total ? Math.round(((results[o] ?? 0) / total) * 100) : 0;
          return (
            <View key={o} style={st.opt}>
              {results && <View style={{ position: "absolute", top: 0, bottom: 0, start: 0, width: `${pct}%`, backgroundColor: "#A06BFF55" }} />}
              <Text style={st.optT}>{o}</Text>{results && <Text style={st.optP}>{pct}%</Text>}
            </View>
          );
        })}
      </View>
    );
  }
  if (s.type === "whsto") {
    const d = WHSTO_STICKERS.find((x) => x.key === s.key) ?? WHSTO_STICKERS[0];
    const k = s.scale ?? 1;
    return (
      <LinearGradient colors={d.colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flexDirection: "row", alignItems: "center", gap: 6 * k, paddingVertical: 6 * k, paddingHorizontal: 12 * k, borderRadius: 16 * k, borderWidth: 1.5, borderColor: "#E9A317" }}>
        {d.key === "logo" ? <Image source={require("../../../assets/logo.png")} style={{ width: 28 * k, height: 28 * k, borderRadius: 8 * k }} /> : <Text style={{ fontSize: 20 * k }}>{d.emoji}</Text>}
        <Text style={{ color: "#fff", fontFamily: FONT.bold, fontSize: 16 * k, letterSpacing: 1 }}>{d.label ?? "WHSTO"}</Text>
      </LinearGradient>
    );
  }
  if (s.type === "gif") return <Image source={{ uri: s.url }} style={{ width: 140 * (s.scale ?? 1), height: 140 * (s.scale ?? 1) }} contentFit="contain" accessibilityLabel="GIF" />;
  if (s.type === "location") return <View style={st.tag}><Icon name="location" size={14} color={C.purple} /><Text style={st.tagT} numberOfLines={1}>{s.name}</Text></View>;
  if (s.type === "question") return <View style={st.card}><Text style={st.q}>{s.prompt}</Text><View style={st.ph}><Text style={{ color: "#6b6480", fontSize: 13, textAlign: "center" }}>…</Text></View></View>;
  const label = s.type === "mention" ? `@${s.username ?? "…"}` : s.type === "hashtag" ? `#${s.tag}` : linkHost(s.url);
  const go = inert ? undefined : s.type === "mention" ? (s.username ? () => router.push(`/u/${s.username}`) : undefined) : s.type === "hashtag" ? () => router.push(`/tag/${encodeURIComponent(s.tag)}`) : () => { void Linking.openURL(s.url); };
  const body = <View style={st.tag}>{s.type === "link" && <Icon name="link" size={14} color={C.purple} />}<Text style={st.tagT} numberOfLines={1}>{label}</Text></View>;
  return go ? <Pressable onPress={go} accessibilityRole="link" hitSlop={6}>{body}</Pressable> : body;
}
const st = {
  card: { minWidth: 160, maxWidth: 260, gap: 6, padding: 12, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.95)", shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 10, elevation: 4 } as ViewStyle,
  q: { color: "#16131F", fontFamily: FONT.bold, fontSize: 15, textAlign: "center" as const },
  opt: { overflow: "hidden", flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, backgroundColor: "#f0ecfa" } as ViewStyle,
  optT: { color: "#16131F", fontFamily: FONT.bold, fontSize: 14, flexShrink: 1 },
  optP: { color: "#16131F", fontFamily: FONT.semibold, fontSize: 12 },
  ph: { backgroundColor: "#eee8fb", borderRadius: 10, padding: 8 } as ViewStyle,
  tag: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.92)", maxWidth: 240 } as ViewStyle,
  tagT: { color: C.purple, fontFamily: FONT.bold, fontSize: 14 },
};

/** تعديل خصائص مشغّل الفيديو/الصوت (كائنات أصلية خارج React، لذا تُعدَّل عبر دالة خارج المكوّن) */
function setProps<T extends object>(o: T, p: Partial<T>) { Object.assign(o, p); }

/** الفيديو مع القص والصوت: يبدأ من بداية القص ويتوقف عند نهايته */
function StoryVideo({ media, playing, muted, volume, start, end, loopTrim, onProgress, onEnd, onReady }: {
  media: MediaLite; playing: boolean; muted: boolean; volume: number; start: number; end: number | null; loopTrim?: boolean;
  onProgress?: (f: number) => void; onEnd?: () => void; onReady?: () => void;
}) {
  const src = mediaSrc(media) ?? null;
  const player = useVideoPlayer(src, (p) => setProps(p, { loop: false, timeUpdateEventInterval: 0.1 }));
  useEffect(() => registerPlayer(player), [player]);
  const cb = useRef({ onProgress, onEnd, onReady, start, end, loopTrim, playing });
  useEffect(() => { cb.current = { onProgress, onEnd, onReady, start, end, loopTrim, playing }; });
  const ended = useRef(false);
  useEffect(() => {
    const finish = () => {
      if (cb.current.loopTrim) { setProps(player, { currentTime: cb.current.start }); if (cb.current.playing) player.play(); return; }
      if (ended.current) return;
      ended.current = true; player.pause(); cb.current.onEnd?.();
    };
    // على الهاتف يصل sourceLoad؛ على الويب لا يُطلق، فنعتمد أيضاً على readyToPlay (مرة واحدة لكل تحميل)
    let loaded = false;
    const onLoaded = () => { if (loaded) return; loaded = true; if (cb.current.start) setProps(player, { currentTime: cb.current.start }); cb.current.onReady?.(); };
    const a = player.addListener("sourceLoad", onLoaded);
    const d = player.addListener("statusChange", ({ status }) => { if (status === "readyToPlay") onLoaded(); });
    if (player.status === "readyToPlay") onLoaded();
    const b = player.addListener("timeUpdate", ({ currentTime }) => {
      const { start: s0, end: e0 } = cb.current;
      const stop = e0 ?? player.duration;
      if (Number.isFinite(stop) && stop > s0) cb.current.onProgress?.(Math.min(1, Math.max(0, (currentTime - s0) / (stop - s0))));
      if (e0 !== null && currentTime >= e0) finish();
    });
    const c = player.addListener("playToEnd", finish);
    return () => { a.remove(); b.remove(); c.remove(); d.remove(); };
  }, [player]);
  useEffect(() => { ended.current = false; setProps(player, { currentTime: start }); }, [start, player]);
  useEffect(() => { if (playing) player.play(); else player.pause(); }, [playing, player]);
  useEffect(() => { setProps(player, { muted, volume: Math.max(0, Math.min(1, volume)) }); }, [muted, volume, player]);
  return <VideoView player={player} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} contentFit="contain" nativeControls={false} />;
}

/** الموسيقى: تبدأ من الثانية المختارة وتتكرر مع القصة */
function StoryMusic({ media, playing, muted, volume, start }: { media: MediaLite; playing: boolean; muted: boolean; volume: number; start: number }) {
  const player = useAudioPlayer(audioSrc(media) ?? null);
  const status = useAudioPlayerStatus(player);
  const seeked = useRef(false);
  useEffect(() => { setProps(player, { loop: true }); }, [player]);
  useEffect(() => { if (status.isLoaded && !seeked.current) { seeked.current = true; if (start) void player.seekTo(start); } }, [status.isLoaded, start, player]);
  useEffect(() => { if (seeked.current) void player.seekTo(start); }, [start, player]);
  useEffect(() => { if (playing) player.play(); else player.pause(); }, [playing, player, status.isLoaded]);
  useEffect(() => { setProps(player, { muted, volume: Math.max(0, Math.min(1, volume)) }); }, [muted, volume, player]);
  return null;
}

type Props = {
  story: StoryData;
  width: number;
  playing?: boolean;
  muted?: boolean;
  onVideoProgress?: (f: number) => void;
  onVideoEnd?: () => void;
  onReady?: () => void;
  /** في المحرر: الفيديو يعيد التشغيل داخل نطاق القص */
  loopTrim?: boolean;
  renderSticker?: (s: Sticker, i: number) => ReactNode;
  inert?: boolean;
  /** إخفاء طبقات يرسمها المحرر بنفسه (قابلة للسحب) */
  hideLayers?: boolean;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
};

/** عرض القصة بنسبة 9:16: الخلفية أو الصورة أو الفيديو، ثم الرسم، ثم النصوص والملصقات (مواضع نسبية كالموقع) */
export function StoryCanvas({ story: s, width: w, playing = false, muted = false, onVideoProgress, onVideoEnd, onReady, loopTrim, renderSticker, inert, hideLayers, children, style }: Props) {
  const h = w * RATIO;
  const [, setLoaded] = useState(false);
  useEffect(() => { if (s.type === "text") onReady?.(); }, [s.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const bg = parseBackground(s.background);
  const fill = { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 } as const;
  return (
    <View style={[{ width: w, height: h, overflow: "hidden", backgroundColor: s.type === "text" && "solid" in bg ? bg.solid : "#000" }, style]} testID="story-canvas">
      {s.type === "text" && "colors" in bg && <LinearGradient colors={bg.colors} locations={bg.locations} start={{ x: 0.3, y: 0 }} end={{ x: 0.7, y: 1 }} style={fill} />}
      {s.type === "video" && s.media ? (
        <StoryVideo key={s.media.id} media={s.media} playing={playing} muted={muted || !!s.videoMuted} volume={s.videoVolume ?? 1} start={s.trimStart ?? 0} end={s.trimEnd ?? null}
          loopTrim={loopTrim} onProgress={onVideoProgress} onEnd={onVideoEnd} onReady={onReady} />
      ) : s.type === "image" && s.media ? (
        <Image key={s.media.id} source={{ uri: mediaSrc(s.media) }} style={fill} contentFit="contain" onLoad={() => { setLoaded(true); onReady?.(); }} onError={() => onReady?.()} />
      ) : s.type === "text" && s.text ? (
        <View style={[fill, { alignItems: "center", justifyContent: "center", padding: 0.08 * w }]}>
          <Text style={{ color: "#fff", fontSize: 0.075 * w, lineHeight: 0.075 * w * 1.25, fontFamily: FONT.bold, textAlign: "center", textShadowColor: "rgba(0,0,0,0.25)", textShadowRadius: 6 }}>{s.text}</Text>
        </View>
      ) : null}
      {s.music && <StoryMusic key={s.music.id} media={s.music} playing={playing} muted={muted} volume={s.musicVolume ?? 1} start={s.musicStart ?? 0} />}
      {!!s.drawing?.length && (
        <Svg pointerEvents="none" style={fill} width={w} height={h} viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none">
          {s.drawing.map((d, i) => <Path key={i} d={strokePath(d)} stroke={d.color} strokeWidth={d.width * VB_W} fill="none" strokeLinecap="round" strokeLinejoin="round" />)}
        </Svg>
      )}
      {!hideLayers && s.overlays?.map((o, i) => <View key={`o${i}`} pointerEvents="none" style={centeredBox(o.x, o.y, w, h)}><OverlayText o={o} w={w} /></View>)}
      {!hideLayers && s.stickers?.map((x, i) => (
        <View key={`s${i}`} pointerEvents="box-none" style={centeredBox(x.x, x.y, w, h, 0.8, 0.6)}>{renderSticker ? renderSticker(x, i) : <StaticSticker s={x} inert={inert} />}</View>
      ))}
      {s.musicTitle && s.music ? (
        <View pointerEvents="none" style={{ position: "absolute", top: 84, start: 12, maxWidth: "70%", flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, backgroundColor: "rgba(0,0,0,0.45)" }}>
          <Icon name="music" size={14} color="#fff" /><Text numberOfLines={1} style={{ color: "#fff", fontSize: 12, fontFamily: FONT.semibold, flexShrink: 1 }}>{s.musicTitle}</Text>
        </View>
      ) : null}
      {children}
    </View>
  );
}
