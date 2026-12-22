import { useMemo, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Svg, { Path, Rect } from "react-native-svg";
import { OverlayText, StaticSticker, centeredBox } from "../stories/StoryCanvas";
import { VB_H, VB_W, clamp, strokePath, type Overlay, type Sticker } from "../stories/model";
import { visibleAt, type ReelEdit } from "./model";

/** حركة النص حسب الوقت المنقضي منذ ظهوره */
function animStyle(o: Overlay, lt: number, h: number) {
  const p = clamp(lt / 0.45);
  switch (o.animation) {
    case "fade": return { opacity: p };
    case "pop": { const k = 1.70158; const q = p - 1; return { opacity: Math.min(1, p * 3), transform: [{ scale: 0.5 + 0.5 * (1 + (k + 1) * q * q * q + k * q * q) }] }; }
    case "slide": return { opacity: p, transform: [{ translateY: (1 - p) * h * 0.05 }] };
    case "bounce": return { transform: [{ translateY: -Math.abs(Math.sin(lt * 4)) * h * 0.015 }] };
    default: return null;
  }
}

/** التأثيرات: طبقات فوق الفيديو (بدون معالجة للملف نفسه) */
function EffectLayer({ effect, t, w, h }: { effect?: string; t: number; w: number; h: number }) {
  const grain = useMemo(() => Array.from({ length: 260 }, (_, i) => ({ x: (i * 7919) % 1000 / 1000, y: (i * 104729) % 1777 / 1777, o: 0.05 + ((i * 31) % 10) / 80 })), []);
  if (!effect || effect === "none") return null;
  if (effect === "vignette") return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <LinearGradient colors={["rgba(0,0,0,0.65)", "transparent"]} style={{ position: "absolute", top: 0, left: 0, right: 0, height: h * 0.25 }} />
      <LinearGradient colors={["transparent", "rgba(0,0,0,0.65)"]} style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: h * 0.25 }} />
      <LinearGradient colors={["rgba(0,0,0,0.55)", "transparent"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: w * 0.22 }} />
      <LinearGradient colors={["transparent", "rgba(0,0,0,0.55)"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ position: "absolute", top: 0, bottom: 0, right: 0, width: w * 0.22 }} />
    </View>
  );
  if (effect === "glow") return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <LinearGradient colors={["rgba(118,82,214,0.45)", "transparent"]} style={{ position: "absolute", top: 0, left: 0, right: 0, height: h * 0.3 }} />
      <LinearGradient colors={["transparent", "rgba(233,163,23,0.35)"]} style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: h * 0.3 }} />
    </View>
  );
  if (effect === "grain") return (
    <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width={w} height={h} viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none">
      {grain.map((g, i) => <Rect key={i} x={g.x * VB_W} y={g.y * VB_H} width={3} height={3} fill={i % 2 ? "#fff" : "#000"} opacity={(g.o + ((Math.floor(t * 12) + i) % 5) / 60)} />)}
    </Svg>
  );
  // لمعان: نجوم ذهبية تومض
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {[0.15, 0.4, 0.7, 0.85, 0.3, 0.6].map((x, i) => (
        <Text key={i} style={{ position: "absolute", left: x * w, top: ((i * 0.17 + 0.08) % 0.9) * h, fontSize: 18 + (i % 3) * 6, opacity: 0.35 + 0.65 * Math.abs(Math.sin(t * 2.2 + i)) }}>✨</Text>
      ))}
    </View>
  );
}

/**
 * طبقات الريل فوق الفيديو: الرسم، النصوص بتوقيتها وحركتها، الملصقات بتوقيتها، والتأثير.
 * المواضع نسبية لإطار 9:16 كاملاً (نفس المحرر والموقع). t = الثانية في المقطع كما يُشاهَد، أو null لعرض كل شيء.
 */
export function ReelLayers({ edit, t, w, h, renderSticker, hide }: { edit: ReelEdit; t: number | null; w: number; h: number; renderSticker?: (s: Sticker, i: number) => ReactNode; hide?: boolean }) {
  const tt = t ?? 0;
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <EffectLayer effect={edit.effect} t={tt} w={w} h={h} />
      {!!edit.drawing?.length && (
        <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width={w} height={h} viewBox={`0 0 ${VB_W} ${VB_H}`} preserveAspectRatio="none">
          {edit.drawing.map((d, i) => <Path key={i} d={strokePath(d)} stroke={d.color} strokeWidth={d.width * VB_W} fill="none" strokeLinecap="round" strokeLinejoin="round" />)}
        </Svg>
      )}
      {!hide && edit.overlays?.map((o, i) => {
        if (!visibleAt(o, t)) return null;
        const lt = t === null ? 99 : tt - (o.start ?? 0);
        const text = o.animation === "typewriter" && t !== null ? o.text.slice(0, Math.max(1, Math.ceil(o.text.length * clamp(lt / Math.max(0.6, o.text.length * 0.06))))) : undefined;
        return <View key={`o${i}`} pointerEvents="none" testID="reel-overlay" style={[centeredBox(o.x, o.y, w, h), t === null ? null : animStyle(o, lt, h)]}><OverlayText o={o} w={w} text={text} /></View>;
      })}
      {!hide && edit.stickers?.map((s, i) => visibleAt(s, t) && (
        <View key={`s${i}`} pointerEvents="box-none" testID="reel-sticker" style={centeredBox(s.x, s.y, w, h, 0.8, 0.6)}>{renderSticker ? renderSticker(s, i) : <StaticSticker s={s} />}</View>
      ))}
    </View>
  );
}
