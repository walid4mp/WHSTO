/**
 * خلفيات المحادثة لكل عضو (conversation_members.background) — القيم نفسها المستخدمة في الموقع (apps/web/src/lib/chatBg.ts):
 * preset:<name> | color:#rrggbb | gradient:#a,#b | anim:<name> | media:<uuid>
 * الهاتف لا يدعم تدرجات CSS، فنرسمها بـ LinearGradient وطبقات بنفس الألوان.
 */
import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useMotion } from "./motion";

type Layer = { colors: [string, string, ...string[]]; start?: { x: number; y: number }; end?: { x: number; y: number } };
/** كل خلفية جاهزة: تدرج أساسي + بقع ضوء (موضع، لون) تحاكي التدرجات الشعاعية في الموقع */
export const BG_PRESETS: Record<string, { base: Layer; glows: Array<{ x: number; y: number; c: string }> }> = {
  whsto: { base: { colors: ["#120b22", "#120b22"] }, glows: [{ x: 0.2, y: 0.15, c: "rgba(140,92,255,0.35)" }, { x: 0.85, y: 0.8, c: "rgba(245,184,61,0.22)" }] },
  night: { base: { colors: ["#0b1024", "#070812"] }, glows: [{ x: 0.7, y: 0.2, c: "rgba(80,110,255,0.28)" }] },
  dunes: { base: { colors: ["#3a1d0f", "#6b3a1c", "#2a1408"], start: { x: 0.4, y: 0 }, end: { x: 0.6, y: 1 } }, glows: [] },
  forest: { base: { colors: ["#0d2018", "#07120d"], start: { x: 0.2, y: 0 }, end: { x: 0.8, y: 1 } }, glows: [{ x: 0.3, y: 0.3, c: "rgba(60,170,110,0.25)" }] },
  rose: { base: { colors: ["#2a0f1f", "#12060d"], start: { x: 0.8, y: 0 }, end: { x: 0.2, y: 1 } }, glows: [{ x: 0.8, y: 0.1, c: "rgba(255,120,170,0.3)" }] },
};
export const BG_COLORS = ["#120b22", "#0f1b2d", "#1d1d1f", "#13261c", "#2b1220", "#2a2410", "#f4efe6", "#e8eef7"];
export const BG_GRADIENTS: Array<[string, string]> = [["#3b1d7a", "#0d0a1f"], ["#0f3b5c", "#07121f"], ["#5c1f3b", "#16060d"], ["#1f5c44", "#061610"], ["#7a4d12", "#1f1205"], ["#2e2e3a", "#0b0b10"]];
export const BG_ANIMS = ["aurora", "waves", "stars"] as const;
const LIGHT = new Set(["#f4efe6", "#e8eef7"]);
const HEX = /^#[0-9a-f]{6}$/i;

export function parseBg(value: string | null | undefined): { kind: string; rest: string } | null {
  if (!value || !value.includes(":")) return null;
  const i = value.indexOf(":");
  return { kind: value.slice(0, i), rest: value.slice(i + 1) };
}
/** هل الخلفية فاتحة (فتصبح النصوص الثانوية فوقها داكنة) */
export const isLightBg = (value: string | null | undefined) => { const p = parseBg(value); return p?.kind === "color" && LIGHT.has(p.rest.toLowerCase()); };

function Glow({ x, y, c, size }: { x: number; y: number; c: string; size: number }) {
  return <View pointerEvents="none" style={{ position: "absolute", left: `${x * 100}%`, top: `${y * 100}%`, width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2, borderRadius: size / 2, backgroundColor: c, opacity: 0.9, transform: [{ scale: 1 }], shadowColor: c, shadowRadius: size / 3, shadowOpacity: 1 }} />;
}

function Anim({ name }: { name: (typeof BG_ANIMS)[number] }) {
  const { reduced } = useMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const a = Animated.loop(Animated.timing(v, { toValue: 1, duration: name === "stars" ? 3000 : 12000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }));
    a.start();
    return () => a.stop();
  }, [name, reduced, v]);
  const back = v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 0] });
  if (name === "stars") {
    const stars = Array.from({ length: 28 }, (_, i) => ({ x: (i * 37) % 100, y: (i * 61) % 100, s: 1 + (i % 3), d: i % 2 }));
    return (
      <>
        <LinearGradient colors={["#05060f", "#0d0b24"]} style={StyleSheet.absoluteFill} />
        {stars.map((s, i) => <Animated.View key={i} style={{ position: "absolute", left: `${s.x}%`, top: `${s.y}%`, width: s.s, height: s.s, borderRadius: 2, backgroundColor: "#fff", opacity: s.d ? back : back.interpolate({ inputRange: [0, 1], outputRange: [1, 0.2] }) }} />)}
      </>
    );
  }
  const colors: [string, string] = name === "aurora" ? ["#0b0820", "#071a1f"] : ["#061627", "#0a0d24"];
  const blob = (c: string, x: number, y: number, dx: number) => (
    <Animated.View style={{ position: "absolute", left: `${x}%`, top: `${y}%`, width: 280, height: 280, borderRadius: 140, backgroundColor: c, opacity: 0.55, transform: [{ translateX: back.interpolate({ inputRange: [0, 1], outputRange: [0, dx] }) }, { translateY: back.interpolate({ inputRange: [0, 1], outputRange: [0, -dx / 2] }) }, { scale: back.interpolate({ inputRange: [0, 1], outputRange: [1, 1.2] }) }] }} />
  );
  return (
    <>
      <LinearGradient colors={colors} style={StyleSheet.absoluteFill} />
      {name === "aurora" ? <>{blob("rgba(118,82,214,0.45)", -20, 5, 80)}{blob("rgba(40,200,160,0.3)", 45, 45, -70)}</> : <>{blob("rgba(40,120,220,0.35)", -10, 55, 90)}{blob("rgba(80,60,200,0.3)", 40, 10, -60)}</>}
    </>
  );
}

/** طبقة الخلفية خلف رسائل المحادثة (تملأ الحاوية) */
export function ChatBackground({ value, mediaUrl }: { value: string | null | undefined; mediaUrl?: string | null }) {
  const p = parseBg(value);
  if (!p) return null;
  let inner: React.ReactNode = null;
  if (p.kind === "preset" && BG_PRESETS[p.rest]) {
    const b = BG_PRESETS[p.rest];
    inner = <><LinearGradient colors={b.base.colors} start={b.base.start} end={b.base.end} style={StyleSheet.absoluteFill} />{b.glows.map((g, i) => <Glow key={i} {...g} size={320} />)}</>;
  } else if (p.kind === "color" && HEX.test(p.rest)) inner = <View style={[StyleSheet.absoluteFill, { backgroundColor: p.rest }]} />;
  else if (p.kind === "gradient") {
    const [a, b] = p.rest.split(",");
    if (HEX.test(a ?? "") && HEX.test(b ?? "")) inner = <LinearGradient colors={[a, b]} start={{ x: 0.3, y: 0 }} end={{ x: 0.7, y: 1 }} style={StyleSheet.absoluteFill} />;
  } else if (p.kind === "anim" && (BG_ANIMS as readonly string[]).includes(p.rest)) inner = <Anim name={p.rest as (typeof BG_ANIMS)[number]} />;
  else if (p.kind === "media" && mediaUrl) inner = <><Image source={{ uri: mediaUrl }} style={StyleSheet.absoluteFill} contentFit="cover" /><View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.35)" }]} /></>;
  if (!inner) return null;
  return <View testID="chat-bg" pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}>{inner}</View>;
}
