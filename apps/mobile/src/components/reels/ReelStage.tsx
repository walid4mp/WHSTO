import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView, type VideoPlayer } from "expo-video";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useEvent } from "expo";
import { abs } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { C, FONT, S } from "../../lib/theme";
import { Icon } from "../Icon";
import type { Sticker } from "../stories/model";
import { ReelLayers } from "./ReelLayers";
import { FILTER_CSS, aspectRatio, hasTiming, type ReelEdit } from "./model";
import { registerPlayer } from "../../lib/playback";

/** المتصفح يمنع التشغيل بصوت قبل أول تفاعل للمستخدم مع الصفحة: نبدأ مكتومين على الويب حتى يتفاعل (الهاتف غير معني) */
export const webLocked = () => Platform.OS === "web" && typeof navigator !== "undefined" && !(navigator as { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;

/** خصائص المشغّل الأصلي تُعدَّل خارج المكوّن (React Compiler يعدّ ما يُمرَّر للخطافات ثابتاً) */
function setProps<T extends object>(o: T, p: Partial<T>) { Object.assign(o, p); }

type Props = {
  src: string | null; poster?: string | null; edit?: ReelEdit | null; musicUrl?: string | null;
  playing: boolean; muted: boolean; active?: boolean; w: number; h: number;
  /** المحرر يرسم الطبقات بنفسه (قابلة للسحب) */
  hideLayers?: boolean; renderSticker?: (s: Sticker, i: number) => ReactNode;
  onTime?: (t: number) => void; showProgress?: boolean; contentFit?: "cover" | "contain"; children?: ReactNode;
};

/**
 * مسرح الريل: الفيديو مع القص والسرعة والصوت والفلتر والأبعاد، والموسيقى المتزامنة، والطبقات المؤقتة.
 * نفس المكوّن في المحرر (معاينة) وفي شاشة الريلز، فما يراه صاحب الريل هو ما يراه الجميع.
 */
export function ReelStage({ src, poster, edit, musicUrl: musicUrl0, playing, muted: muted0, active = true, w, h, hideLayers, renderSticker, onTime, showProgress, contentFit = "cover", children }: Props) {
  const { t } = useI18n();
  const locked = webLocked();
  const muted = muted0 || locked;
  const musicUrl = locked ? null : musicUrl0;
  const e = edit ?? {};
  const s0 = e.trimStart ?? 0, s1 = e.trimEnd ?? null, speed = e.speed ?? 1;
  const timed = hasTiming(edit);
  const player = useVideoPlayer(src, (p) => setProps(p, { loop: s1 === null && !s0, muted, timeUpdateEventInterval: timed || onTime ? 0.1 : 0.25 }));
  useEffect(() => registerPlayer(player), [player]);
  const st = useEvent(player, "statusChange", { status: player.status });
  const status = st?.status ?? player.status;
  const [now, setNow] = useState(0);
  const [dur, setDur] = useState(0);
  const music = useAudioPlayer(musicUrl ?? null);
  const mStatus = useAudioPlayerStatus(music);
  const mStart = e.music?.start ?? 0, mEnd = e.music?.end ?? null;
  const cb = useRef({ s0, s1, onTime, speed, mStart });
  useEffect(() => { cb.current = { s0, s1, onTime, speed, mStart }; });
  const last = useRef(0);

  // القص والتكرار داخل النطاق + مزامنة الموسيقى عند كل بداية جديدة
  useEffect(() => {
    const restart = () => { setProps(player, { currentTime: cb.current.s0 }); if (musicUrl) void music.seekTo(cb.current.mStart); };
    const a = player.addListener("timeUpdate", ({ currentTime }) => {
      const { s0: a0, s1: a1, onTime: ot, speed: sp } = cb.current;
      if (currentTime + 0.05 < last.current && musicUrl) void music.seekTo(cb.current.mStart); // التفاف تلقائي
      last.current = currentTime;
      if (a1 !== null && currentTime >= a1) { restart(); return; }
      const out = Math.max(0, (currentTime - a0) / sp);
      setNow(out); ot?.(out);
      if (player.duration && Number.isFinite(player.duration)) setDur(player.duration);
    });
    const b = player.addListener("playToEnd", () => { restart(); player.play(); });
    const c = player.addListener("statusChange", ({ status: s }) => { if (s === "readyToPlay" && cb.current.s0 && player.currentTime < cb.current.s0) setProps(player, { currentTime: cb.current.s0 }); });
    return () => { a.remove(); b.remove(); c.remove(); };
  }, [player, music, musicUrl]);
  useEffect(() => { setProps(player, { loop: s1 === null && !s0 }); if (player.currentTime < s0 || (s1 !== null && player.currentTime > s1)) setProps(player, { currentTime: s0 }); }, [s0, s1, player]);
  useEffect(() => { setProps(player, { playbackRate: speed, preservesPitch: true }); }, [speed, player]);
  useEffect(() => { setProps(player, { muted: muted || !!e.videoMuted, volume: Math.max(0, Math.min(1, e.videoVolume ?? 1)) }); }, [muted, e.videoMuted, e.videoVolume, player]);
  useEffect(() => { if (playing) player.play(); else player.pause(); }, [playing, player]);

  // الموسيقى: تتكرر داخل نطاقها، تتبع الكتم والإيقاف
  useEffect(() => { setProps(music, { loop: mEnd === null }); }, [music, mEnd]);
  useEffect(() => { if (mStatus.isLoaded && mStart) void music.seekTo(mStart); }, [mStatus.isLoaded, mStart, music]);
  useEffect(() => { if (mEnd !== null && mStatus.currentTime >= mEnd) void music.seekTo(mStart); }, [mStatus.currentTime, mEnd, mStart, music]);
  useEffect(() => { setProps(music, { muted, volume: Math.max(0, Math.min(1, e.music?.volume ?? 1)) }); }, [muted, e.music?.volume, music]);
  useEffect(() => { if (!musicUrl) return; if (playing && status === "readyToPlay") music.play(); else music.pause(); }, [playing, status, music, musicUrl, mStatus.isLoaded]);

  const ar = aspectRatio(e.aspect);
  const boxH = Math.min(h, w / ar), boxW = boxH * ar;
  const filter = FILTER_CSS[e.filter ?? "none"];
  const span = Math.max(0.1, ((s1 ?? dur) - s0) / speed);
  return (
    <View style={{ width: w, height: h, backgroundColor: "#000", overflow: "hidden" }} testID="reel-stage">
      <View style={{ position: "absolute", left: (w - boxW) / 2, top: (h - boxH) / 2, width: boxW, height: boxH, ...(filter ? ({ filter } as object) : {}) }} testID="reel-video-box">
        <VideoView player={player} style={StyleSheet.absoluteFill} contentFit={e.aspect && e.aspect !== "9:16" ? "cover" : contentFit} nativeControls={false} surfaceType={filter ? "textureView" : undefined} />
        {status !== "readyToPlay" && poster && <Image source={{ uri: abs(poster) }} style={StyleSheet.absoluteFill} contentFit="cover" pointerEvents="none" />}
      </View>
      {edit && <ReelLayers edit={edit} t={now} w={w} h={h} hide={hideLayers} renderSticker={renderSticker} />}
      {active && status === "loading" && <View pointerEvents="none" style={[StyleSheet.absoluteFill, st0.center]}><ActivityIndicator color="#fff" size="large" /></View>}
      {status === "error" && (
        <View style={[StyleSheet.absoluteFill, st0.center, { backgroundColor: "rgba(0,0,0,0.55)", gap: S(1.5) }]}>
          <Text style={st0.white}>{t("errors.media_failed")}</Text>
          <Pressable onPress={() => player.replace(src)} accessibilityRole="button" style={st0.retry}><Icon name="refresh" size={18} color="#fff" /><Text style={st0.white}>{t("common.retry")}</Text></Pressable>
        </View>
      )}
      {showProgress && active && <View pointerEvents="none" style={{ position: "absolute", start: 0, end: 0, bottom: 0, height: 2, backgroundColor: "rgba(255,255,255,0.25)" }}><View style={{ height: 2, width: `${Math.min(100, (now / span) * 100)}%`, backgroundColor: C.gold }} /></View>}
      {children}
    </View>
  );
}
export type { VideoPlayer };
const st0 = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center" },
  white: { color: "#fff", fontFamily: FONT.semibold, fontSize: 15 },
  retry: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.18)" },
});
