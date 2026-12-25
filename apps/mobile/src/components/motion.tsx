import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, { Easing, css, cubicBezier, interpolate, interpolateColor, useAnimatedStyle, useSharedValue, withDelay, withSequence, withSpring, withTiming, type SharedValue } from "react-native-reanimated";
import { GestureDetector, useTapGesture } from "react-native-gesture-handler";
import { LinearGradient } from "expo-linear-gradient";
import { Image } from "expo-image";
import Svg, { Circle, Defs, LinearGradient as SvgLinear, RadialGradient, Stop } from "react-native-svg";
import { C, FONT, currentMode, hexA } from "../lib/theme";
import { DUR, EASE, SPRING, haptic, useMotion } from "../lib/motion";
import { useI18n } from "../lib/i18n";
import { Icon } from "./Icon";
import { GiftStageProvider, type GiftFx } from "./gifts/GiftStage";

/**
 * مكوّنات الحركة الموحّدة في التطبيق. كلها:
 * - تعمل على خيط الواجهة (Reanimated) فلا تُثقل JavaScript،
 * - تتوقف أو تتبسّط تلقائياً عند «تقليل الحركة» (إعداد الجهاز أو إعداد التطبيق)،
 * - والحركات المستمرة منها (الخلفية، التوهّج) تقبل running لإيقافها حين تكون الشاشة غير ظاهرة.
 */

/** معرّف صالح لتدرّجات SVG (useId يُنتج نقطتين لا تصلحان داخل url(#…) على الويب) */
function useSvgId(prefix: string) {
  return prefix + useId().replace(/[^a-zA-Z0-9_-]/g, "");
}

/* ───────────── ضغط متحرك (تصغير نابض) ───────────── */
const APressable = Animated.createAnimatedComponent(Pressable);
export type PressyProps = Omit<PressableProps, "style" | "children"> & {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  /** مقدار التصغير أثناء الضغط (1 = بلا تصغير) */
  scaleTo?: number;
  /** خلفية تظهر تدريجياً أثناء الضغط: [اللون العادي، لون الضغط] */
  pressedBg?: [string, string];
  /** اهتزاز خفيف عند الضغط — للتفاعلات المهمة فقط */
  haptics?: keyof typeof haptic;
};
/**
 * زر قابل للضغط يصغر قليلاً ثم يرتد بنابض ناعم.
 * عند تقليل الحركة يبقى تصغير ضئيل جداً دون ارتداد (استجابة لمسية لا حركة).
 */
export function Pressy({ style, children, scaleTo = 0.96, pressedBg, haptics, onPressIn, onPressOut, onPress, ...p }: PressyProps) {
  const { reduced } = useMotion();
  const v = useSharedValue(0);
  const k = reduced ? Math.max(scaleTo, 0.985) : scaleTo;
  const from = pressedBg?.[0];
  const to = pressedBg?.[1];
  const a = useAnimatedStyle(() => {
    const scale = 1 - (1 - k) * v.value;
    if (!from || !to) return { transform: [{ scale }] };
    return { transform: [{ scale }], backgroundColor: interpolateColor(Math.min(1, Math.max(0, v.value)), [0, 1], [from, to]) };
  });
  return (
    <APressable {...p}
      onPressIn={(e) => { v.value = withTiming(1, { duration: DUR.fast, easing: EASE.out }); onPressIn?.(e); }}
      onPressOut={(e) => { v.value = reduced ? withTiming(0, { duration: DUR.fast }) : withSpring(0, SPRING.press); onPressOut?.(e); }}
      onPress={(e) => { if (haptics) haptic[haptics](); onPress?.(e); }}
      style={[style, a]}>
      {children}
    </APressable>
  );
}

/* ───────────── ظهور متتابع للعناصر ───────────── */
// حركات CSS من Reanimated: تعمل بالطريقة نفسها على أندرويد والويب.
// لا نستخدم حركات الدخول (entering) هنا: على الويب تثبّت Reanimated العنصر بموضع مطلق بعد انتهاء
// الحركات المخصّصة بثوانٍ، فتتراكب عناصر الملف الشخصي والخلاصة بعد التمرير.
const appeared = new Set<string>();
const APPEAR_EASE = cubicBezier(0.22, 1, 0.36, 1); // نفس EASE.out
const appearKf = {
  up: css.keyframes({ from: { opacity: 0, transform: [{ translateY: 14 }] }, to: { opacity: 1, transform: [{ translateY: 0 }] } }),
  fade: css.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } }),
  zoom: css.keyframes({ from: { opacity: 0, transform: [{ scale: 0.86 }] }, to: { opacity: 1, transform: [{ scale: 1 }] } }),
};
/**
 * يُظهر العنصر بانزلاق خفيف للأعلى مع تلاشٍ، بتأخير متدرّج حسب ترتيبه (أول 9 عناصر فقط حتى لا تتأخر القوائم الطويلة).
 * id اختياري: العنصر الذي ظهر مرة لا يتحرك ثانية عند إعادة بناء القائمة أو العودة إليها.
 */
export function Appear({ index = 0, id, kind = "up", children, style }: { index?: number; id?: string; kind?: "up" | "fade" | "zoom"; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { reduced } = useMotion();
  const [anim] = useState(() => {
    if (reduced || index > 8 || (id && appeared.has(id))) return null;
    if (id) { if (appeared.size > 4000) appeared.clear(); appeared.add(id); }
    // backwards: يبقى العنصر مخفياً أثناء التأخير فلا يومض قبل دوره، ثم يعود لأسلوبه الطبيعي بعد الحركة
    return { animationName: appearKf[kind], animationDuration: DUR.slow, animationDelay: Math.min(index, 8) * 45, animationTimingFunction: APPEAR_EASE, animationFillMode: "backwards" as const };
  });
  return <Animated.View style={[style, anim]}>{children}</Animated.View>;
}

/* ───────────── دوران (حلقة القصص، مؤشرات التحميل) ───────────── */
const spinKf = css.keyframes({ from: { transform: [{ rotate: "0deg" }] }, to: { transform: [{ rotate: "360deg" }] } });
export function Spin({ children, style, duration = 1200, iterations = 1, easing = "ease-out", running = true }: { children?: ReactNode; style?: StyleProp<ViewStyle>; duration?: number; iterations?: number | "infinite"; easing?: "ease-out" | "linear" | "ease-in-out"; running?: boolean }) {
  const { reduced } = useMotion();
  return (
    <Animated.View style={[style, !reduced && { animationName: spinKf, animationDuration: duration, animationIterationCount: iterations, animationTimingFunction: easing, animationPlayState: running ? "running" : "paused" }]}>
      {children}
    </Animated.View>
  );
}

/* ───────────── توهّج نابض خلف عنصر ───────────── */
const haloKf = css.keyframes({ from: { opacity: 0.28, transform: [{ scale: 0.92 }] }, to: { opacity: 0.8, transform: [{ scale: 1.08 }] } });
/** هالة ملوّنة خفيفة تنبض خلف العنصر (ضعها أول ابن داخل حاوية). iterations محدودة افتراضياً حفاظاً على البطارية */
export function Halo({ color = C.violet, spread = 8, radius = 999, iterations = 8, running = true }: { color?: string; spread?: number; radius?: number; iterations?: number | "infinite"; running?: boolean }) {
  const { reduced } = useMotion();
  return (
    <Animated.View pointerEvents="none"
      style={[{ position: "absolute", top: -spread, bottom: -spread, left: -spread, right: -spread, borderRadius: radius, backgroundColor: hexA(color, 0.3), opacity: 0.45 },
        !reduced && { animationName: haloKf, animationDuration: 1400, animationIterationCount: iterations, animationDirection: "alternate", animationTimingFunction: "ease-in-out", animationPlayState: running ? "running" : "paused" }]} />
  );
}

/* ───────────── نبض حلقة البث المباشر ───────────── */
const livePulseKf = css.keyframes({ from: { opacity: 0.75, transform: [{ scale: 1 }] }, to: { opacity: 0, transform: [{ scale: 1.22 }] } });
/** حلقة حمراء تتمدد وتتلاشى حول صورة من يبث الآن. عدد النبضات محدود حفاظاً على البطارية، وثابتة مع الحركة المخففة */
export function LivePulse({ color, width = 2, iterations = 10 }: { color: string; width?: number; iterations?: number | "infinite" }) {
  const { reduced } = useMotion();
  return (
    <Animated.View pointerEvents="none"
      style={[{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, borderRadius: 999, borderWidth: width, borderColor: color, opacity: reduced ? 0.35 : 0 },
        reduced ? { transform: [{ scale: 1.08 }] } : { animationName: livePulseKf, animationDuration: 1600, animationIterationCount: iterations, animationTimingFunction: "ease-out" }]} />
  );
}

/* ───────────── خلفية متحركة ناعمة (Aurora) ───────────── */
const drift = [
  css.keyframes({ from: { transform: [{ translateX: -30 }, { translateY: -10 }, { scale: 1 }] }, to: { transform: [{ translateX: 40 }, { translateY: 30 }, { scale: 1.15 }] } }),
  css.keyframes({ from: { transform: [{ translateX: 30 }, { translateY: 20 }, { scale: 1.1 }] }, to: { transform: [{ translateX: -40 }, { translateY: -20 }, { scale: 0.95 }] } }),
  css.keyframes({ from: { transform: [{ translateX: 0 }, { translateY: 30 }, { scale: 0.9 }] }, to: { transform: [{ translateX: -20 }, { translateY: -30 }, { scale: 1.1 }] } }),
];
const BLOB: ViewStyle[] = [
  { top: -120, start: -100, width: 340, height: 340 },
  { top: -60, end: -130, width: 320, height: 320 },
  { top: 120, start: 40, width: 260, height: 260 },
];
function Blob({ color, opacity, style, kf, seconds, play, paused }: { color: string; opacity: number; style: ViewStyle; kf: (typeof drift)[number]; seconds: number; play: boolean; paused: boolean }) {
  const id = useSvgId("blob");
  return (
    <Animated.View style={[{ position: "absolute" }, style, play && { animationName: kf, animationDuration: seconds * 1000, animationIterationCount: "infinite", animationDirection: "alternate", animationTimingFunction: "ease-in-out", animationPlayState: paused ? "paused" : "running" }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity={opacity} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx="50%" cy="50%" r="50%" fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
}
/**
 * بقع ضوء بنفسجية وزرقاء وذهبية تنساب ببطء شديد خلف المحتوى (خلفية الشاشات الرئيسية فقط، لا القوائم).
 * running=false يوقفها مؤقتاً (مرّر useIsFocused من الشاشة) فلا تستهلك البطارية والشاشة مخفية.
 */
export function Aurora({ running = true, intensity = 1, colors, style }: { running?: boolean; intensity?: number; colors?: readonly string[]; style?: StyleProp<ViewStyle> }) {
  const { reduced } = useMotion();
  const light = currentMode === "light";
  const cs = colors ?? [C.purple, C.blue, C.gold];
  const base = (light ? 0.32 : 0.5) * intensity;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }, style]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {cs.slice(0, 3).map((c, i) => (
        <Blob key={i} color={c} opacity={i === 2 ? base * 0.55 : base} style={BLOB[i]} kf={drift[i]} seconds={11 + i * 4} play={!reduced} paused={!running} />
      ))}
    </View>
  );
}

/* ───────────── هيكل تحميل لامع (Shimmer) ───────────── */
/** كتلة تحميل يمرّ عليها لمعان ناعم باتجاه القراءة؛ عند تقليل الحركة تبقى ثابتة */
export function Shimmer({ width = "100%", height = 16, radius = 10, style }: { width?: number | `${number}%`; height?: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  const { reduced } = useMotion();
  const { rtl } = useI18n();
  const [w, setW] = useState(0);
  const band = Math.max(60, w * 0.6);
  const from = rtl ? w : -band;
  const to = rtl ? -band : w;
  const sheen = currentMode === "light" ? "rgba(255,255,255,0.7)" : "rgba(255,255,255,0.075)";
  return (
    <View onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))} style={[{ width, height, borderRadius: radius, backgroundColor: C.surface3, overflow: "hidden" }, style]}>
      {!reduced && w > 0 && (
        <Animated.View style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: band, animationName: { from: { transform: [{ translateX: from }] }, to: { transform: [{ translateX: to }] } }, animationDuration: 1300, animationIterationCount: "infinite", animationTimingFunction: "ease-in-out" }}>
          <LinearGradient colors={["transparent", sheen, "transparent"]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ flex: 1 }} />
        </Animated.View>
      )}
    </View>
  );
}

/* ───────────── مؤشر تحميل بحلقة متدرّجة ───────────── */
export function Spinner({ size = 40, color = C.violet, stroke = 3.5 }: { size?: number; color?: string; stroke?: number }) {
  const { reduced } = useMotion();
  const id = useSvgId("spin");
  if (reduced) return <ActivityIndicator color={color} size={size >= 36 ? "large" : "small"} />;
  const r = (size - stroke) / 2;
  const len = 2 * Math.PI * r;
  return (
    <Spin duration={900} iterations="infinite" easing="linear" style={{ width: size, height: size }}>
      <Svg width={size} height={size}>
        <Defs>
          <SvgLinear id={id} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={color} stopOpacity={0.15} />
            <Stop offset="1" stopColor={color} stopOpacity={1} />
          </SvgLinear>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={hexA(color, 0.14)} strokeWidth={stroke} fill="none" />
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={`url(#${id})`} strokeWidth={stroke} fill="none" strokeDasharray={`${len * 0.7} ${len}`} strokeLinecap="round" />
      </Svg>
    </Spin>
  );
}

/** شعار WHSTO الرسمي (دون تعديل) داخل حلقة تحميل وهالة — لشاشات الانتظار الكاملة */
export function BrandLoader({ size = 104, busy = true }: { size?: number; busy?: boolean }) {
  const ring = size + 26;
  return (
    <View style={{ width: ring, height: ring, alignItems: "center", justifyContent: "center" }} accessibilityRole="progressbar" accessibilityState={{ busy }}>
      <Halo color={C.purple} spread={6} radius={size * 0.32} iterations="infinite" running={busy} />
      {busy && <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}><Spinner size={ring} stroke={3} /></View>}
      <Image source={require("../../assets/logo.png")} style={{ width: size, height: size, borderRadius: size * 0.22 }} accessibilityLabel="WHSTO" />
    </View>
  );
}

/* ───────────── نبضة عند تغيّر الحالة (إعجاب، حفظ، تبويب) ───────────── */
/** يكبُر العنصر ثم يرتد بنابض حين تصبح active صحيحة (وحين تُلغى ينكمش قليلاً إن كان on="change") */
export function Pop({ active, on = "change", children, style }: { active: boolean; on?: "change" | "activate"; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { reduced } = useMotion();
  const s = useSharedValue(1);
  const prev = useRef(active);
  useEffect(() => {
    if (prev.current === active) return;
    prev.current = active;
    if (reduced || (on === "activate" && !active)) return;
    s.value = withSequence(withTiming(active ? 1.3 : 0.86, { duration: 110, easing: EASE.out }), withSpring(1, SPRING.pop));
  }, [active, on, reduced, s]);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return <Animated.View style={[style, a]}>{children}</Animated.View>;
}

/* ───────────── جزيئات متطايرة (الإعجاب، الهدايا) ───────────── */
function Particle({ p, angle, color, size, radius }: { p: SharedValue<number>; angle: number; color: string; size: number; radius: number }) {
  const a = useAnimatedStyle(() => {
    const d = interpolate(p.value, [0, 1], [radius * 0.35, radius]);
    return {
      opacity: p.value <= 0 || p.value >= 1 ? 0 : interpolate(p.value, [0, 0.15, 1], [0, 1, 0]),
      transform: [{ translateX: Math.cos(angle) * d }, { translateY: Math.sin(angle) * d }, { scale: interpolate(p.value, [0, 1], [1.1, 0.3]) }],
    };
  });
  return <Animated.View style={[{ position: "absolute", left: "50%", top: "50%", width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2, borderRadius: size / 2, backgroundColor: color }, a]} />;
}
/** تنفجر الجزيئات في كل مرة يتغيّر فيها trigger (رقم يزيد). لا شيء عند تقليل الحركة */
export function Burst({ trigger, color = C.pink, count = 8, size = 6, radius = 26 }: { trigger: number; color?: string; count?: number; size?: number; radius?: number }) {
  const { reduced } = useMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    if (!trigger || reduced) return;
    p.value = 0;
    p.value = withTiming(1, { duration: 560, easing: EASE.out });
  }, [trigger, reduced, p]);
  if (reduced) return null;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "visible" }]}>
      {Array.from({ length: count }, (_, i) => <Particle key={i} p={p} angle={(i / count) * Math.PI * 2 - Math.PI / 2} color={i % 2 ? color : hexA(color, 0.7)} size={i % 3 === 0 ? size + 2 : size} radius={radius} />)}
    </View>
  );
}

/* ───────────── عنصر يطفو للأعلى (قلوب البث، تفاعلات الغرف) ───────────── */
/**
 * يطفو للأعلى بتمايل خفيف ثم يتلاشى. عند تقليل الحركة لا يُعرض (المعلومة نفسها ظاهرة في العدّادات وسجل الهدايا).
 * onDone يُستدعى بعد انتهاء الحركة (أو فوراً عند تقليلها) ليُزال العنصر من القائمة.
 */
export function FloatUp({ children, distance = 220, duration = 2200, sway = 10, style, onDone, testID }: { children: ReactNode; distance?: number; duration?: number; sway?: number; style?: StyleProp<ViewStyle>; onDone?: () => void; testID?: string }) {
  const { reduced } = useMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    if (reduced) { const t = setTimeout(() => onDone?.(), 0); return () => clearTimeout(t); }
    p.value = withTiming(1, { duration, easing: Easing.out(Easing.quad) });
    const t = setTimeout(() => onDone?.(), duration + 40);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const a = useAnimatedStyle(() => ({
    opacity: interpolate(p.value, [0, 0.72, 1], [1, 1, 0]),
    transform: [{ translateY: -distance * p.value }, { translateX: sway * Math.sin(p.value * Math.PI * 2) }, { scale: interpolate(p.value, [0, 0.15, 1], [0.55, 1.2, 1]) }],
  }));
  if (reduced) return null;
  return <Animated.View pointerEvents="none" testID={testID} style={[{ position: "absolute", alignItems: "center" }, style, a]}>{children}</Animated.View>;
}

/* ───────────── إعجاب بالنقر المزدوج على الصورة ───────────── */
/** نقرتان على الصورة = إعجاب، مع قلب كبير يظهر وسطها ويتلاشى */
export function DoubleTapLike({ onDoubleTap, children, style, enabled = true, label }: { onDoubleTap: () => void; children: ReactNode; style?: StyleProp<ViewStyle>; enabled?: boolean; label?: string }) {
  const { reduced } = useMotion();
  const o = useSharedValue(0);
  const s = useSharedValue(0.4);
  const tap = useTapGesture({
    numberOfTaps: 2, maxDelay: 280, enabled, runOnJS: true,
    onActivate: () => {
      haptic.light();
      onDoubleTap();
      o.value = withSequence(withTiming(1, { duration: 120 }), withDelay(reduced ? 420 : 520, withTiming(0, { duration: 260 })));
      if (!reduced) { s.value = 0.4; s.value = withSpring(1, SPRING.pop); }
    },
  });
  const heart = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ scale: reduced ? 1 : s.value }] }));
  return (
    <GestureDetector gesture={tap}>
      <View style={style} accessibilityHint={label}>
        {children}
        <Animated.View pointerEvents="none" testID="dt-heart" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }, heart]}>
          <Icon name="heart" size={96} color="#FFFFFF" fill />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

/* ───────────── تأثير إرسال/استقبال هدية (طبقة عامة فوق كل الشاشات) ───────────── */
export type { GiftFx } from "./gifts/GiftStage";
function GiftSplash({ fx, onDone }: { fx: GiftFx; onDone: () => void }) {
  const { reduced } = useMotion();
  const glowId = useSvgId("gift");
  const o = useSharedValue(0);
  const s = useSharedValue(reduced ? 1 : 0.35);
  const y = useSharedValue(0);
  useEffect(() => {
    o.value = withTiming(1, { duration: 180 });
    if (!reduced) s.value = withSpring(1, SPRING.pop);
    const t1 = setTimeout(() => {
      o.value = withTiming(0, { duration: 320 });
      if (!reduced) y.value = withTiming(-70, { duration: 380, easing: EASE.out });
    }, reduced ? 1500 : 1750);
    const t2 = setTimeout(onDone, reduced ? 1850 : 2150);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const wrap = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateY: y.value }, { scale: s.value }] }));
  return (
    <View pointerEvents="none" testID="gift-splash" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Animated.View style={[{ alignItems: "center" }, wrap]}>
        <View style={{ width: 240, height: 240, alignItems: "center", justifyContent: "center" }}>
          <Svg width={240} height={240} style={StyleSheet.absoluteFill}>
            <Defs>
              <RadialGradient id={glowId} cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor={C.gold} stopOpacity={0.55} />
                <Stop offset="0.55" stopColor={C.purple} stopOpacity={0.18} />
                <Stop offset="1" stopColor={C.purple} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle cx={120} cy={120} r={120} fill={`url(#${glowId})`} />
          </Svg>
          <Burst trigger={1} color={C.gold} count={12} size={7} radius={104} />
          {fx.icon
            ? <Image source={{ uri: fx.icon }} style={{ width: 124, height: 124 }} contentFit="contain" />
            : <Text style={{ fontSize: 88 }}>{fx.emoji ?? "🎁"}</Text>}
        </View>
        {!!fx.title && (
          <View style={{ marginTop: -14, maxWidth: 300, backgroundColor: "rgba(18,12,30,0.86)", borderColor: hexA(C.gold, 0.6), borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6 }}>
            <Text numberOfLines={1} style={{ color: "#FFE3A0", fontFamily: FONT.bold, fontSize: 14, textAlign: "center" }}>{fx.title}</Text>
          </View>
        )}
      </Animated.View>
    </View>
  );
}
/** مسرح الهدايا المركزي (SVGA + أشرطة + طابور) — التأثير البسيط أعلاه يبقى للهدايا بلا حركة ولوضع الحركة المخففة */
export function FxProvider({ children }: { children: ReactNode }) {
  return <GiftStageProvider Splash={GiftSplash}>{children}</GiftStageProvider>;
}
export { useFx, type GiftEvent, type GiftInfo } from "./gifts/GiftStage";
