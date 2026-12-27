import { useColorScheme } from "react-native";
/** ألوان موقع المتجر نفسها. لون كل متجر يأتي من التاجر */
const light = { ink: "#1b1033", dim: "#5d5475", paper: "#ffffff", street: "#e9e4f5", line: "#d5cde6", main: "#5b34c4", onMain: "#ffffff", gold: "#f5b83d", good: "#14694a", onGood: "#ffffff", bad: "#a8203c", badBg: "#fdeaee", note: "#fdf3dc", soft: "#f3effb", page: "#f4f1fa", card: "#ffffff" };
const dark: typeof light = { ink: "#f3effc", dim: "#b3a9cc", paper: "#171026", street: "#251a3d", line: "#41345f", main: "#a98bf5", onMain: "#1b1033", gold: "#f5b83d", good: "#66cfa2", onGood: "#0c2b1e", bad: "#ff91a6", badBg: "#3f1826", note: "#3a2c10", soft: "#21183a", page: "#100a1c", card: "#1e1532" };
export type Colors = typeof light;
export const useC = (): Colors => (useColorScheme() === "dark" ? dark : light);
export const FONT = { 400: "IBMPlexSansArabic_400Regular", 500: "IBMPlexSansArabic_500Medium", 700: "IBMPlexSansArabic_700Bold", sign: "Lalezar_400Regular" } as const;
export const PAD = 16;
/** الشارع الليلي: ثابت في الوضعين الفاتح والداكن */
export const NIGHT = { bg: "#140b29", mid: "#2a1a4d", low: "#3a2560", ink: "#f3effc", dim: "#d9cff0", lamp: "#ffe2a3" } as const;
