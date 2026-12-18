import { useEffect } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, { Easing, cancelAnimation, interpolate, useAnimatedStyle, useSharedValue, withRepeat, withTiming, type SharedValue } from "react-native-reanimated";
import { LinearGradient } from "expo-linear-gradient";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { abs } from "../lib/api";
import { useMotion } from "../lib/motion";

/** خلفية الملف الشخصي كما يعيدها الخادم (الخادم يحذفها إذا لم تعد الصلاحية فعّالة) */
export type ProfileBg = { kind: "gradient" | "light" | "seasonal" | "tier" | "video" | "animated_image"; preset?: string; mediaId?: string; url?: string; poster?: string };

/** نفس ألوان الموقع لكل إعداد جاهز */
const PRESET_COLORS: Record<string, string[]> = {
  aurora: ["#1b0b3a", "#5b21b6", "#0ea5a4", "#7c3aed"], sunset: ["#3b0a2a", "#be185d", "#f97316", "#facc15"], royal: ["#0c0718", "#4c1d95", "#d4a72c", "#2e1065"],
  ocean: ["#031a2e", "#0e7490", "#38bdf8", "#1e3a8a"], neon: ["#0a0014", "#c026d3", "#22d3ee", "#7c3aed"],
  sparkles: ["#120a24", "#3b1d7a", "#120a24"], glow: ["#0d0820", "#6d28d9", "#0d0820"], stars: ["#02010a", "#1e1b4b", "#02010a"],
  ramadan: ["#06122b", "#1e3a8a", "#0f766e"], eid: ["#12052b", "#7c3aed", "#d4a72c"], winter: ["#0b1a2e", "#3b82f6", "#e0f2fe"], summer: ["#3a1500", "#f59e0b", "#fb7185"], newyear: ["#05010f", "#312e81", "#be185d"],
  vip_gold: ["#1a1203", "#b8860b", "#f5d061", "#7a5a00"], verified_royal: ["#0f0726", "#5b21b6", "#d4a72c", "#1e1b4b"], creator_neon: ["#05000f", "#db2777", "#8b5cf6", "#06b6d4"],
};
const PRESET_GLYPHS: Record<string, string[]> = {
  ramadan: ["🌙", "✨", "🏮"], eid: ["🎉", "✨", "🌙"], winter: ["❄️", "❄", "✦"], summer: ["☀️", "🌴", "✦"], newyear: ["🎆", "✨", "🎇"],
  sparkles: ["✦", "✧", "✦"], stars: ["✦", "·", "✧"], vip_gold: ["✦", "♛"], creator_neon: ["✦"],
};
function setProps<T extends object>(o: T, p: Partial<T>) { Object.assign(o, p); }
const rand = (i: number, s: number) => { const x = Math.sin(i * 12.9898 + s * 78.233) * 43758.5453; return x - Math.floor(x); };
export const presetColors = (preset?: string) => { const c = PRESET_COLORS[preset ?? ""] ?? PRESET_COLORS.aurora; return [...c, c[0]] as unknown as readonly [string, string, ...string[]]; };

/** رمز يومض أو يهبط (موسمي) بمرحلة خاصة به، والحركة كلها من قيمة واحدة مشتركة */
function Glyph({ ch, i, t, falling }: { ch: string; i: number; t: SharedValue<number>; falling: boolean }) {
  const phase = rand(i, 5), size = 8 + rand(i, 3) * 14;
  const st = useAnimatedStyle(() => {
    const v = (t.value + phase) % 1;
    return falling
      ? { opacity: interpolate(v, [0, 0.2, 0.8, 1], [0, 0.9, 0.9, 0]), transform: [{ translateY: interpolate(v, [0, 1], [-12, 40]) }] }
      : { opacity: interpolate(v, [0, 0.5, 1], [0.15, 1, 0.15]), transform: [{ scale: interpolate(v, [0, 0.5, 1], [0.7, 1.1, 0.7]) }] };
  });
  return <Animated.Text style={[{ position: "absolute", start: `${rand(i, 1) * 94}%`, top: `${rand(i, 2) * 85}%`, fontSize: size, color: "rgba(255,255,255,0.9)" }, st]}>{ch}</Animated.Text>;
}

function PresetBg({ bg, running }: { bg: ProfileBg; running: boolean }) {
  const { width } = useWindowDimensions();
  const flow = useSharedValue(0), tw = useSharedValue(0);
  useEffect(() => {
    if (!running) { cancelAnimation(flow); cancelAnimation(tw); return; }
    const d = bg.kind === "tier" ? 10000 : bg.kind === "gradient" ? 14000 : 20000;
    flow.value = withRepeat(withTiming(1, { duration: d / 2, easing: Easing.inOut(Easing.ease) }), -1, true);
    tw.value = withRepeat(withTiming(1, { duration: 5000, easing: Easing.linear }), -1, false);
    return () => { cancelAnimation(flow); cancelAnimation(tw); };
  }, [running, bg.kind, flow, tw]);
  // تدرج بعرض ثلاثة أضعاف يتحرك أفقياً ذهاباً وإياباً (مثل background-position في الموقع)
  const move = useAnimatedStyle(() => ({ transform: [{ translateX: -flow.value * width * 2 }] }));
  const glyphs = bg.kind === "gradient" ? [] : PRESET_GLYPHS[bg.preset ?? ""] ?? [];
  return (
    <View style={StyleSheet.absoluteFill} testID="profile-bg" accessibilityLabel={`bg-${bg.kind}-${bg.preset}`}>
      <Animated.View style={[{ position: "absolute", top: 0, bottom: 0, start: 0, width: width * 3 }, move]}>
        <LinearGradient colors={presetColors(bg.preset)} start={{ x: 0, y: 0.3 }} end={{ x: 1, y: 0.7 }} style={{ flex: 1 }} />
      </Animated.View>
      {glyphs.length > 0 && Array.from({ length: 14 }, (_, i) => <Glyph key={i} ch={glyphs[i % glyphs.length]} i={i} t={tw} falling={bg.kind === "seasonal"} />)}
    </View>
  );
}

function VideoBg({ url, poster, running }: { url: string; poster?: string; running: boolean }) {
  const player = useVideoPlayer(abs(url) ?? url, (p) => setProps(p, { loop: true, muted: true }));
  useEffect(() => { if (running) player.play(); else player.pause(); }, [running, player]);
  return (
    <View style={StyleSheet.absoluteFill} testID="profile-bg" accessibilityLabel="bg-video">
      {poster && <Image source={{ uri: abs(poster) ?? poster }} style={StyleSheet.absoluteFill} contentFit="cover" />}
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />
    </View>
  );
}

/** الخلفية المتحركة: تتوقف مع «تقليل الحركة» أو عند مغادرة الشاشة (running=false) فتظهر صورة ثابتة */
export function ProfileBackground({ bg, running = true }: { bg: ProfileBg; running?: boolean }) {
  const { reduced } = useMotion();
  const live = running && !reduced;
  if (bg.kind === "video" && bg.url) {
    return live ? <VideoBg url={bg.url} poster={bg.poster} running={live} />
      : <View style={StyleSheet.absoluteFill} testID="profile-bg" accessibilityLabel="bg-video-still"><Image source={{ uri: abs(bg.poster ?? null) ?? undefined }} style={StyleSheet.absoluteFill} contentFit="cover" /></View>;
  }
  if (bg.kind === "animated_image" && bg.url) {
    const src = live ? bg.url : bg.poster ?? bg.url;
    return <View style={StyleSheet.absoluteFill} testID="profile-bg" accessibilityLabel={live ? "bg-animated_image" : "bg-animated_image-still"}><Image source={{ uri: abs(src) ?? src }} style={StyleSheet.absoluteFill} contentFit="cover" autoplay={live} /></View>;
  }
  return <PresetBg bg={bg} running={live} />;
}

/** معاينة صغيرة ثابتة لإعداد جاهز (بلا حركة حتى لا تتحرك عشرات العناصر معاً) */
export function PresetSwatch({ preset }: { preset: string }) {
  const g = PRESET_GLYPHS[preset];
  return (
    <LinearGradient colors={presetColors(preset)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      {g && <Text style={{ fontSize: 14 }}>{g[0]}</Text>}
    </LinearGradient>
  );
}

/** الصورة الشخصية المتحركة: تتحرك في الملف الشخصي فقط، وتظهر ثابتة مع «تقليل الحركة» */
export function AnimatedAvatar({ anim, still, size, running = true }: { anim: string; still?: string | null; size: number; running?: boolean }) {
  const { reduced } = useMotion();
  const live = running && !reduced;
  const src = live ? anim : still ?? anim;
  return <Image testID="avatar-anim" accessibilityLabel={live ? "avatar-anim" : "avatar-anim-still"} source={{ uri: abs(src) ?? src }} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" autoplay={live} />;
}
