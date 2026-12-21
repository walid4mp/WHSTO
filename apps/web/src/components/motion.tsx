import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useMotion } from "../lib/motion";

/**
 * عناصر الحركة المشتركة للموقع — مقابل apps/mobile/src/components/motion.tsx.
 * الحركة نفسها في styles/motion.css؛ هنا ما يحتاج منطقاً: التوقيت، والطوابير، والإيقاف خارج الشاشة.
 */

/** تأخير الظهور المتتابع لعنصر في قائمة: أول 9 عناصر فقط، والباقي يظهر مباشرة */
export const stagger = (i: number): CSSProperties => ({ ["--i" as string]: Math.min(Math.max(i, 0), 8) });

/** عناصر ظهرت من قبل في هذه الجلسة: لا تُعاد حركة ظهورها عند الرجوع إلى الصفحة (كما في التطبيق) */
const appeared = new Set<string>();
/** هل يتحرك هذا العنصر عند ظهوره؟ القرار يُتخذ مرة واحدة، ويُسجَّل بعد العرض فعلاً (آمن مع StrictMode) */
export function useAppearOnce(id: string | undefined, index: number | undefined) {
  const [animate] = useState(() => index !== undefined && index <= 8 && !(id && appeared.has(id)));
  useEffect(() => { if (id) { if (appeared.size > 4000) appeared.clear(); appeared.add(id); } }, [id]);
  return animate;
}

/** خلفية أورورا: تعمل فقط وهي ظاهرة على الشاشة، وتتوقف عند الحركة المخففة (القاعدة في CSS) */
export function Aurora({ style }: { style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { el?.setAttribute("data-run", ""); return; }
    const ob = new IntersectionObserver(([e]) => { if (e.isIntersecting) el.setAttribute("data-run", ""); else el.removeAttribute("data-run"); });
    ob.observe(el);
    return () => ob.disconnect();
  }, []);
  return <div ref={ref} className="aurora" aria-hidden="true" style={style}><i /><i /><i /></div>;
}

/** انفجار جزيئات يتكرر مع كل تغيّر لـ trigger (رقم يزيد). لا يُعرض عند الحركة المخففة */
export function Burst({ trigger, color, count = 8, size = 6, radius = 26 }: { trigger: number; color?: string; count?: number; size?: number; radius?: number }) {
  const { reduced } = useMotion();
  if (!trigger || reduced) return null;
  return (
    <span key={trigger} className="burst" aria-hidden="true" style={{ ["--r" as string]: `${radius}px`, ["--sz" as string]: `${size}px`, ...(color ? { ["--c" as string]: color } : {}) }}>
      {Array.from({ length: count }, (_, i) => <i key={i} style={{ ["--a" as string]: `${(360 / count) * i}deg`, ...(i % 3 === 0 ? { ["--sz" as string]: `${size + 2}px` } : {}) }} />)}
    </span>
  );
}

/**
 * نقرتان متتاليتان (فأرة أو لمس) على نفس الموضع خلال 300ms. نستعمل pointerup بدل dblclick
 * لأن المتصفحات على الجوال لا ترسل dblclick دائماً، ولنتجنب التكبير بالنقر المزدوج (touch-action في CSS).
 */
export function useDoubleTap(onDouble: (e: React.PointerEvent) => void, enabled = true) {
  const last = useRef<{ t: number; x: number; y: number } | null>(null);
  return useCallback((e: React.PointerEvent) => {
    if (!enabled || (e.pointerType === "mouse" && e.button !== 0)) return;
    const now = e.timeStamp, l = last.current;
    if (l && now - l.t < 300 && Math.abs(e.clientX - l.x) < 24 && Math.abs(e.clientY - l.y) < 24) { last.current = null; onDouble(e); return; }
    last.current = { t: now, x: e.clientX, y: e.clientY };
  }, [onDouble, enabled]);
}

/* ───────────── تأثير الهدايا: المسرح المركزي في components/gifts/GiftStage ───────────── */
export { FxProvider, useFx, type GiftFx, type GiftEvent, type GiftInfo } from "./gifts/GiftStage";

/**
 * Parallax للغلاف في المتصفحات التي لا تدعم animation-timeline (مثل Firefox):
 * نفس المعادلة (0.45 من التمرير حتى 70px) عبر مستمع تمرير خفيف و requestAnimationFrame.
 */
export function useParallaxFallback(ref: React.RefObject<HTMLElement | null>) {
  const { reduced } = useMotion();
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced || (typeof CSS !== "undefined" && CSS.supports?.("animation-timeline: scroll()"))) return;
    let raf = 0;
    const apply = () => { raf = 0; el.style.transform = `translateY(${Math.min(70, Math.max(0, window.scrollY * 0.45)).toFixed(1)}px)`; };
    const on = () => { if (!raf) raf = requestAnimationFrame(apply); };
    apply();
    window.addEventListener("scroll", on, { passive: true });
    return () => { window.removeEventListener("scroll", on); if (raf) cancelAnimationFrame(raf); el.style.transform = ""; };
  }, [ref, reduced]);
}
