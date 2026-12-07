import { Platform, type ViewStyle } from "react-native";

/**
 * نظام تصميم WHSTO — ألوان الهوية (#101114 #1B1C22 #24252D #7652D6 #4285E8 #FFFFFF #A7A9B4)
 * مع تدرّج بنفسجي مضيء ولمسات ذهبية للعملات وVIP، بوضعين داكن وفاتح، وشبكة 8 نقاط.
 */
const dark = {
  bg: "#0D0C12",
  bgElevated: "#101114",
  surface: "#17161F",
  surface2: "#221F2E",
  surface3: "#2C2840",
  border: "rgba(167,139,250,0.14)",
  borderStrong: "rgba(167,139,250,0.30)",
  purple: "#7652D6",
  purpleSoft: "rgba(118,82,214,0.18)",
  violet: "#A06BFF",
  blue: "#4285E8",
  gold: "#F5B83D",
  goldSoft: "rgba(245,184,61,0.16)",
  pink: "#FF4D8D",
  text: "#FFFFFF",
  onPrimary: "#FFFFFF",
  muted: "#A7A9B4",
  faint: "#6E6B80",
  danger: "#F0506E",
  dangerSoft: "rgba(240,80,110,0.14)",
  success: "#34C38F",
  overlay: "rgba(8,6,14,0.72)",
  glow: "#7652D6",
};
export type Palette = typeof dark;

const light: Palette = {
  bg: "#F6F3FD",
  bgElevated: "#FFFFFF",
  surface: "#FFFFFF",
  surface2: "#F0EBFB",
  surface3: "#E5DDF8",
  border: "rgba(118,82,214,0.14)",
  borderStrong: "rgba(118,82,214,0.32)",
  purple: "#7652D6",
  purpleSoft: "rgba(118,82,214,0.10)",
  violet: "#8B4DFF",
  blue: "#2F74DC",
  gold: "#D9971C",
  goldSoft: "rgba(217,151,28,0.14)",
  pink: "#E8336F",
  text: "#16131F",
  onPrimary: "#FFFFFF",
  muted: "#5E5A72",
  faint: "#8F8AA6",
  danger: "#D93556",
  dangerSoft: "rgba(217,53,86,0.10)",
  success: "#1E9E6E",
  overlay: "rgba(22,19,31,0.55)",
  glow: "#9B7BEA",
};

/** اللوحة الحالية — تُستبدل قيمها عند تغيير الوضع ثم يُعاد تركيب الواجهة */
export const C: Palette = { ...dark };
export type ThemeMode = "dark" | "light";
export let currentMode: ThemeMode = "dark";
export function applyPalette(mode: ThemeMode) {
  currentMode = mode;
  Object.assign(C, mode === "light" ? light : dark);
}

/** تدرجات الهوية */
export const G = {
  primary: ["#7652D6", "#A06BFF"] as const,
  brand: ["#7652D6", "#4285E8"] as const,
  gold: ["#FFD978", "#E9A317"] as const,
  live: ["#FF3D71", "#FF7A45"] as const,
  ring: ["#A06BFF", "#4285E8", "#F5B83D"] as const,
};

export const S = (n: number) => n * 8;
export const R = { xs: 6, sm: 10, md: 14, lg: 20, xl: 28, pill: 999 } as const;
export const F = { xs: 12, sm: 14, md: 16, lg: 18, xl: 22, xxl: 30 } as const;

/** خط IBM Plex Sans Arabic (نفس خط الويب) يدعم العربية واللاتينية */
export const FONT = {
  regular: "IBMPlexSansArabic_400Regular",
  medium: "IBMPlexSansArabic_500Medium",
  semibold: "IBMPlexSansArabic_600SemiBold",
  bold: "IBMPlexSansArabic_700Bold",
} as const;

/** توهّج ناعم بلون الهوية (ظل ملوّن على iOS وAndroid 9+، وbox-shadow على الويب) */
export function glow(color: string = C.glow, radius = 18, opacity = 0.45): ViewStyle {
  return Platform.select<ViewStyle>({
    web: { boxShadow: `0 8px ${radius * 1.6}px ${hexA(color, opacity)}` } as ViewStyle,
    android: { elevation: Math.round(radius / 2), shadowColor: color },
    default: { shadowColor: color, shadowOpacity: opacity, shadowRadius: radius, shadowOffset: { width: 0, height: 6 } },
  })!;
}
/** لون سداسي مع شفافية */
export function hexA(hex: string, a: number) {
  if (!hex.startsWith("#") || hex.length !== 7) return hex;
  return hex + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0");
}
