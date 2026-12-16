import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { isReduced, useMotion } from "../lib/motion";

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

/* ───────────── تأثير الهدايا (طبقة عامة فوق الصفحات) ───────────── */
export type GiftFx = { icon?: string; emoji?: string; title?: string };
function GiftSplash({ fx, onDone }: { fx: GiftFx; onDone: () => void }) {
  // نفس توقيت التطبيق: 2150ms، أو 1850ms تلاشياً بسيطاً عند الحركة المخففة
  useEffect(() => { const t = setTimeout(onDone, isReduced() ? 1850 : 2150); return () => clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="gift-splash" data-testid="gift-splash" aria-hidden="true">
      <div className="gs-body">
        <div className="gs-stage">
          <Burst trigger={1} color="var(--gold)" count={12} size={7} radius={104} />
          {fx.icon ? <img src={fx.icon} alt="" /> : <span className="gs-emoji">{fx.emoji ?? "🎁"}</span>}
        </div>
        {fx.title && <div className="gs-title" dir="auto">{fx.title}</div>}
      </div>
    </div>
  );
}
const FxCtx = createContext<{ gift: (fx: GiftFx) => void }>({ gift: () => {} });
/** طابور تأثيرات الهدايا: واحدة تلو الأخرى، وبحد أقصى 4 منتظرة حتى لا تغرق الشاشة في البث المزدحم */
export function FxProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<Array<GiftFx & { k: number }>>([]);
  const n = useRef(0);
  const gift = useCallback((fx: GiftFx) => setQueue((q) => (q.length >= 4 ? q : [...q, { ...fx, k: ++n.current }])), []);
  const value = useMemo(() => ({ gift }), [gift]);
  const cur = queue[0];
  return (
    <FxCtx.Provider value={value}>
      {children}
      {cur && <GiftSplash key={cur.k} fx={cur} onDone={() => setQueue((q) => q.slice(1))} />}
    </FxCtx.Provider>
  );
}
export const useFx = () => useContext(FxCtx);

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
