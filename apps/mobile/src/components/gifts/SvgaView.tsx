/**
 * عرض حركة SVGA بـ Reanimated: رقم الإطار قيمة مشتركة تتقدم على خيط الواجهة حسب الزمن الفعلي (لا حسب عدد إطارات الشاشة)،
 * وكل عنصر يقرأ تحويله وشفافيته من مصفوفات محسوبة مسبقاً. الصوت المدمج يبدأ عند إطاره عبر expo-audio.
 */
import { memo, useEffect, useRef } from "react";
import { View } from "react-native";
import Animated, { runOnJS, useAnimatedStyle, useFrameCallback, useSharedValue, type SharedValue } from "react-native-reanimated";
import { Image } from "expo-image";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import type { PSprite, Prepared } from "../../lib/svga";

const SpriteView = memo(function SpriteView({ s, frame }: { s: PSprite; frame: SharedValue<number> }) {
  const st = useAnimatedStyle(() => {
    const f = frame.value;
    const on = f >= s.first && f <= s.last;
    const i = on ? f : s.first;
    return {
      opacity: on ? s.op[i] : 0,
      transform: [{ translateX: s.tx[i] }, { translateY: s.ty[i] }, { rotate: `${s.rot[i]}rad` }, { skewX: `${s.sk[i]}rad` }, { scaleX: s.sx[i] }, { scaleY: s.sy[i] }],
    };
  });
  return (
    <Animated.View pointerEvents="none" style={[{ position: "absolute", left: 0, top: 0, width: s.w, height: s.h, transformOrigin: "0 0" }, st]}>
      <Image source={{ uri: s.uri }} style={{ width: s.w, height: s.h }} contentFit="fill" cachePolicy="memory" transition={0} />
    </Animated.View>
  );
});

export function SvgaView({ movie, box, loop = false, sound = true, onEnd }: { movie: Prepared; box: { width: number; height: number }; loop?: boolean; sound?: boolean; onEnd?: () => void }) {
  const frame = useSharedValue(0);
  const start = useSharedValue(-1);
  const done = useSharedValue(false);
  const endedRef = useRef(false);
  const ended = () => { if (!endedRef.current) { endedRef.current = true; onEnd?.(); } };
  const total = movie.frames;
  const fps = movie.fps;
  useFrameCallback((info) => {
    "worklet";
    if (done.value) return;
    if (start.value < 0) start.value = info.timestamp;
    const raw = Math.floor(((info.timestamp - start.value) * fps) / 1000);
    if (raw >= total) {
      if (loop) { start.value = info.timestamp; if (frame.value !== 0) frame.value = 0; return; }
      if (frame.value !== total - 1) frame.value = total - 1;
      done.value = true; runOnJS(ended)();
      return;
    }
    if (raw !== frame.value) frame.value = raw;
  });
  // الصوت: يبدأ عند إطاره، ويتوقف عند نهاية العرض أو الخروج؛ الكتم أثناء العرض لا يعيد تشغيله من البداية
  const soundRef = useRef(sound);
  const players = useRef<AudioPlayer[]>([]);
  useEffect(() => { soundRef.current = sound; players.current.forEach((p) => { try { p.muted = !sound; } catch { /* */ } }); }, [sound]);
  useEffect(() => {
    if (loop) return;
    const timers = movie.audio.map((a) => setTimeout(() => {
      try { const p = createAudioPlayer({ uri: a.uri }); p.muted = !soundRef.current; players.current.push(p); if (a.startTime > 0) p.seekTo(a.startTime / 1000); p.play(); } catch { /* الصوت اختياري */ }
    }, (a.startFrame * 1000) / fps));
    return () => { timers.forEach(clearTimeout); players.current.forEach((p) => { try { p.pause(); p.remove(); } catch { /* */ } }); players.current = []; };
  }, [movie, loop, fps]);
  const k = Math.min(box.width / movie.width, box.height / movie.height);
  return (
    <View pointerEvents="none" style={{ width: movie.width * k, height: movie.height * k, overflow: "hidden" }}>
      <View style={{ position: "absolute", left: 0, top: 0, width: movie.width, height: movie.height, transformOrigin: "0 0", transform: [{ scale: k }] }}>
        {movie.sprites.map((s, i) => <SpriteView key={i} s={s} frame={frame} />)}
      </View>
    </View>
  );
}
