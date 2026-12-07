import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { router, usePathname } from "expo-router";
import { useColorScheme } from "react-native";
import { applyPalette, currentMode, type ThemeMode } from "./theme";
import { store } from "./storage";

/** تفضيل المظهر: داكن (الافتراضي، هوية WHSTO) أو فاتح أو يتبع الجهاز — يُحفظ على الجهاز */
export type AppearancePref = "system" | ThemeMode;
const KEY = "whsto.appearance";
type Ctx = { pref: AppearancePref; mode: ThemeMode; setPref: (p: AppearancePref) => void };
const AppearanceCtx = createContext<Ctx>({ pref: "system", mode: "dark", setPref: () => {} });

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [pref, setPrefState] = useState<AppearancePref | null>(null);
  useEffect(() => {
    store.get(KEY).then((v) => setPrefState(v === "dark" || v === "light" || v === "system" ? v : "dark")).catch(() => setPrefState("dark"));
  }, []);
  const pathname = usePathname();
  const returnTo = useRef<string | null>(null);
  // الوضع الافتراضي للهوية داكن؛ "النظام" يتبع إعداد الجهاز
  const mode: ThemeMode = (pref ?? "dark") === "system" ? (system === "light" ? "light" : "dark") : ((pref ?? "dark") as ThemeMode);
  const setPref = useCallback((p: AppearancePref) => {
    // تبديل الوضع يعيد بناء الواجهة؛ نحفظ الشاشة الحالية لنعود إليها بدل الرجوع للرئيسية
    const next: ThemeMode = p === "system" ? (system === "light" ? "light" : "dark") : p;
    returnTo.current = next !== mode ? pathname : null;
    setPrefState(p); store.set(KEY, p).catch(() => {});
  }, [pathname, system, mode]);
  useEffect(() => {
    const to = returnTo.current; returnTo.current = null;
    if (to && to !== "/") setTimeout(() => router.push(to as never), 0);
  }, [mode]);
  if (!pref) return null; // شاشة البداية ما زالت ظاهرة
  if (mode !== currentMode) applyPalette(mode);
  // إعادة تركيب الواجهة عند تغيّر الوضع حتى تُقرأ الألوان الجديدة في كل المكونات
  return <AppearanceCtx.Provider value={{ pref, mode, setPref }}><Fragment key={mode}>{children}</Fragment></AppearanceCtx.Provider>;
}
export const useAppearance = () => useContext(AppearanceCtx);
