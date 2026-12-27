/**
 * التحديث بالضغط مرتين على زر القسم في شريط التنقل.
 * الضغطة الأولى تفتح القسم كالعادة؛ ضغطة ثانية على الزر نفسه خلال 400ms تطلب تحديث محتواه.
 * لا يُقبل طلب تحديث جديد للقسم ما دام السابق جارياً (لا ضغط متكرر على الخادم).
 */
import { useEffect, useRef } from "react";

export const DOUBLE_TAP_MS = 400;
/** أقل مدة بين تحديثين للقسم نفسه: الضغط المتكرر السريع لا يرسل طلبات متتالية إلى الخادم */
export const REFRESH_COOLDOWN_MS = 2000;
type Fn = () => Promise<unknown> | void;
const handlers = new Map<string, Set<Fn>>();
const running = new Set<string>();
const lastPress = new Map<string, number>();
const lastRefresh = new Map<string, number>();

/** يُستدعى عند كل ضغطة على زر القسم؛ يعيد true إن كانت ضغطة مزدوجة طُلب معها التحديث */
export function tabPressed(route: string, now = Date.now()): boolean {
  const prev = lastPress.get(route) ?? 0;
  if (now - prev > DOUBLE_TAP_MS) { lastPress.set(route, now); return false; }
  lastPress.delete(route); // الضغطة الثالثة تبدأ عدّاً جديداً، فلا تحديث مزدوج من ثلاث ضغطات
  void refreshTab(route);
  return true;
}

export function isTabRefreshing(route: string) { return running.has(route); }

export async function refreshTab(route: string) {
  const hs = handlers.get(route);
  if (!hs?.size || running.has(route)) return;
  const now = Date.now();
  if (now - (lastRefresh.get(route) ?? 0) < REFRESH_COOLDOWN_MS) return;
  lastRefresh.set(route, now);
  running.add(route);
  try { await Promise.all([...hs].map(async (h) => { try { await h(); } catch { /* الشاشة تعرض خطأها بنفسها */ } })); }
  finally { running.delete(route); }
}

/** تسجيل دالة تحديث لقسم ما (تُستعمل أحدث نسخة من الدالة دون إعادة التسجيل) */
export function useTabRefresh(route: string | undefined | null, fn: Fn) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!route) return;
    const h = () => ref.current();
    const set = handlers.get(route) ?? new Set<Fn>();
    set.add(h); handlers.set(route, set);
    return () => { set.delete(h); };
  }, [route]);
}
