import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Image } from "expo-image";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { accentOf, inkOn } from "@whsto/store-shared";
import { FONT, NIGHT, useC } from "../lib/theme";
import { Txt } from "./ui";

export type Front = { slug: string; name: string; theme: { template: "classic" | "minimal" | "bold"; accent?: string }; logoUrl: string | null; coverUrl: string | null };
/** المظلة المخططة: شرائح بلون التاجر والأبيض، وحافتها أنصاف دوائر */
export function Awning({ accent, h = 44 }: { accent: string; h?: number }) {
  const [w, setW] = useState(0), n = Math.max(3, Math.round(w / 26) | 1), s = w / n, r = s / 2, y = h - r;
  return <View aria-hidden onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: h }}>{w > 0 && <Svg width={w} height={h}>{Array.from({ length: n }, (_, i) => <Path key={i} fill={i % 2 ? "#ffffff" : accent} d={`M${i * s} 0H${(i + 1) * s}V${y}A${r} ${r} 0 0 1 ${i * s} ${y}Z`} />)}</Svg>}</View>;
}
/** واجهة المتجر كما يراها المتسوق في الموقع: لافتة، مظلة، ثم نافذة العرض */
export function Shopfront({ store: s, place, onPress, width, night }: { /** في الشارع الليلي: النافذة مضاءة */ night?: boolean; store: Front; place?: string; onPress?(): void; width?: number }) {
  const c = useC(), a = accentOf(s), k = s.theme.template, frame = k === "minimal" ? 1.5 : k === "bold" ? 12 : 6;
  return <Pressable disabled={!onPress} onPress={onPress} accessibilityRole={onPress ? "link" : undefined} accessibilityLabel={place ? `${s.name}، ${place}` : s.name} style={({ pressed }) => ({ width, opacity: pressed ? 0.85 : 1 })}>
    <View style={{ minHeight: k === "bold" ? 84 : 56, backgroundColor: k === "minimal" ? "transparent" : a, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 }}>
      <Text numberOfLines={2} style={{ fontFamily: k === "minimal" ? FONT[700] : FONT.sign, fontSize: k === "bold" ? 32 : k === "minimal" ? 19 : 25, lineHeight: k === "bold" ? 40 : 32, color: k === "minimal" ? (night ? NIGHT.ink : c.ink) : inkOn(a), textAlign: "center" }}>{s.name}</Text></View>
    {k === "classic" ? <View style={{ marginHorizontal: -8, zIndex: 1 }}><Awning accent={a} /></View> : <View style={{ height: k === "bold" ? 14 : 8, backgroundColor: a }}>{k === "bold" && <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,.3)" }} />}</View>}
    <View style={{ height: 150, marginTop: k === "classic" ? -14 : 0, borderWidth: frame, borderTopWidth: 0, borderColor: a, backgroundColor: night ? NIGHT.lamp : c.paper, boxShadow: night ? `0 0 28px ${a}99, 0 0 12px #ffe2a366` : undefined, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
      {s.coverUrl && <Image source={s.coverUrl} contentFit="cover" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} />}
      {s.logoUrl ? <Image source={s.logoUrl} contentFit="cover" style={{ width: 72, height: 72, borderRadius: 36, borderWidth: 3, borderColor: c.paper }} /> : !s.coverUrl && <Text style={{ fontFamily: FONT.sign, fontSize: 80, lineHeight: 100, color: a }}>{[...s.name.trim()][0] ?? ""}</Text>}</View>
    {place && <Txt size={14} color={night ? NIGHT.dim : c.dim} center style={{ paddingTop: 6 }}>{place}</Txt>}</Pressable>;
}
/** خلفية الشارع: غسق ينزل إلى الرصيف */
export const Dusk = ({ from = NIGHT.bg, to = NIGHT.low, id = "dusk", alpha }: { from?: string; to?: string; id?: string; /** يبدأ شفافاً فوق صورة */ alpha?: boolean }) => <Svg aria-hidden width="100%" height="100%" style={{ position: "absolute", top: 0, left: 0 }}><Defs><LinearGradient id={id} x1="0" y1="0" x2="0" y2="1"><Stop offset={alpha ? "0.3" : "0"} stopColor={from} stopOpacity={alpha ? 0.15 : 1} /><Stop offset="1" stopColor={to} stopOpacity={alpha ? 0.95 : 1} /></LinearGradient></Defs><Rect width="100%" height="100%" fill={`url(#${id})`} /></Svg>;
