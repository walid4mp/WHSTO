import { useSyncExternalStore } from "react";

/**
 * تفضيل الحركة — نفس خيارات تطبيق الجوال: «حسب إعداد الجهاز» (افتراضي) أو «مخففة».
 * يُحفظ في المتصفح ويُطبَّق على <html data-motion="full|reduced"> قبل أول رسم (انظر index.html)،
 * فكل قواعد الحركة في motion.css تقرأ هذه السمة، والمؤثرات المرسومة بالبرمجة تسأل isReduced().
 */
export type MotionPref = "system" | "reduced";
const KEY = "whsto.motion";
const mq = typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined;
const listeners = new Set<() => void>();

function read(): MotionPref {
  try { return localStorage.getItem(KEY) === "reduced" ? "reduced" : "system"; } catch { return "system"; }
}
export const getMotionPref = read;
export const systemReduced = () => !!mq?.matches;
export const isReduced = () => read() === "reduced" || systemReduced();

export function applyMotion() {
  document.documentElement.dataset.motion = isReduced() ? "reduced" : "full";
}
export function setMotionPref(pref: MotionPref) {
  try { if (pref === "reduced") localStorage.setItem(KEY, pref); else localStorage.removeItem(KEY); } catch { /* وضع التصفح الخاص: يُطبَّق للجلسة فقط */ }
  applyMotion();
  listeners.forEach((l) => l());
}
mq?.addEventListener?.("change", () => { applyMotion(); listeners.forEach((l) => l()); });

/** لقطة ثابتة الهوية حتى لا يُعاد الرسم بلا داعٍ */
let snap = { pref: read(), system: systemReduced(), reduced: isReduced() };
function current() {
  const pref = read(), system = systemReduced(), reduced = pref === "reduced" || system;
  if (pref !== snap.pref || system !== snap.system || reduced !== snap.reduced) snap = { pref, system, reduced };
  return snap;
}
function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

/** الحالة الحالية للحركة داخل المكوّنات: pref (اختيار المستخدم)، system (إعداد الجهاز)، reduced (النتيجة) */
export function useMotion() {
  return useSyncExternalStore(subscribe, current, current);
}
