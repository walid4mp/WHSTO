import { useCallback, useEffect, useRef, useState, type DependencyList } from "react";
import { isTransientError, onReconnected } from "./api";
/** حالة طلب غير متزامن: تحميل / خطأ / بيانات، مع إعادة المحاولة (وتلقائياً عند عودة الاتصال) */
export function useAsync<T>(fn: () => Promise<T>, deps: DependencyList) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const run = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true); setError(null);
    try { const v = await fn(); if (my === seq.current) setData(v); }
    catch (e) { if (my === seq.current) setError(e); }
    finally { if (my === seq.current) setLoading(false); }
  // خطّاف عام يستقبل deps من المستدعي (كـ useEffect)، لذا لا يمكن أن تكون مصفوفة حرفية هنا
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps, react-hooks/use-memo
  useEffect(() => { run(); }, [run]);
  // تعثّر التحميل بسبب الشبكة أو استيقاظ الخادم؟ يُعاد تلقائياً حين يعود الاتصال
  useEffect(() => (isTransientError(error) ? onReconnected(() => { void run(); }) : undefined), [error, run]);
  return { data, error, loading, reload: run, setData };
}
