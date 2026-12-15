import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { AccessibilityInfo, Platform } from "react-native";
import { Easing, ReduceMotion } from "react-native-reanimated";
import * as Haptics from "expo-haptics";
import { store } from "./storage";

/**
 * نظام الحركة الموحد في التطبيق: مدد ومنحنيات ونوابض واحدة لكل المكونات، وتفضيل «تقليل الحركة».
 * الحركة تُحسب على خيط الواجهة (Reanimated) فلا تُبطئ JavaScript، وتتوقف كلياً عند تقليل الحركة.
 */
export const DUR = { fast: 140, base: 220, slow: 360, ambient: 9000 } as const;
export const EASE = {
  out: Easing.bezier(0.22, 1, 0.36, 1),
  inOut: Easing.bezier(0.65, 0, 0.35, 1),
} as const;
export const SPRING = {
  press: { damping: 18, stiffness: 340, mass: 0.6 },
  pop: { damping: 7, stiffness: 240, mass: 0.6 },
  soft: { damping: 16, stiffness: 160, mass: 1 },
} as const;

/** "system": يتبع إعداد الجهاز؛ "reduced": حركة مخففة دائماً مهما كان إعداد الجهاز */
export type MotionPref = "system" | "reduced";
const KEY = "whsto.motion";
type Ctx = { pref: MotionPref; reduced: boolean; system: boolean; setPref: (p: MotionPref) => void };
const MotionCtx = createContext<Ctx>({ pref: "system", reduced: false, system: false, setPref: () => {} });

export function MotionProvider({ children }: { children: ReactNode }) {
  const [system, setSystem] = useState(false);
  const [pref, setPrefState] = useState<MotionPref>("system");
  // لا نعرض الواجهة قبل معرفة الإعداد المحفوظ وإعداد الجهاز، وإلا تحركت الشاشة الأولى رغم اختيار «مخففة»
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (v) => setSystem(!!v));
    const fallback = setTimeout(() => alive && setReady(true), 1500);
    Promise.all([
      store.get(KEY).catch(() => null),
      AccessibilityInfo.isReduceMotionEnabled().catch(() => false),
    ]).then(([v, sys]) => {
      if (!alive) return;
      if (v === "reduced") setPrefState("reduced");
      setSystem(!!sys);
      setReady(true);
    });
    return () => { alive = false; clearTimeout(fallback); sub?.remove?.(); };
  }, []);
  const setPref = useCallback((p: MotionPref) => { setPrefState(p); store.set(KEY, p).catch(() => {}); }, []);
  const value = useMemo(() => ({ pref, system, reduced: pref === "reduced" || system, setPref }), [pref, system, setPref]);
  if (!ready) return null; // شاشة البداية ما زالت ظاهرة
  return <MotionCtx.Provider value={value}>{children}</MotionCtx.Provider>;
}
export const useMotion = () => useContext(MotionCtx);

/** قيمة تُمرَّر إلى withTiming/withSpring وحركات الدخول: عند تقليل الحركة تقفز القيمة لنهايتها فوراً */
export const rm = (reduced: boolean) => (reduced ? ReduceMotion.Always : ReduceMotion.Never);

/** اهتزاز خفيف للتفاعلات المهمة فقط (الإعجاب، الإرسال، الاختيار). لا شيء على الويب */
const native = Platform.OS === "ios" || Platform.OS === "android";
export const haptic = {
  light: () => { if (native) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); },
  select: () => { if (native) Haptics.selectionAsync().catch(() => {}); },
  success: () => { if (native) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}); },
};
