import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

/** تحميل بيانات شاشة. يتجاهل رداً قديماً. fresh: يعيد التحميل كلما عاد المستخدم إلى الشاشة */
export function useLoad<T>(key: string, fn: () => Promise<T>, fresh = false) {
  const [s, set] = useState<{ key: string; data?: T; error?: unknown }>({ key }), f = useRef(fn), seq = useRef(0), first = useRef(true);
  useEffect(() => { f.current = fn; });
  const reload = useCallback(() => {
    const n = ++seq.current;
    // فشل التحديث لا يمسح ما هو معروض
    return f.current().then((data) => { if (n === seq.current) set({ key, data }); }, (error: unknown) => { if (n === seq.current) set((p) => (p.key === key && p.data !== undefined ? p : { key, error })); });
  }, [key]);
  useEffect(() => { const n = seq; void reload(); return () => { n.current++; }; }, [reload]);
  useFocusEffect(useCallback(() => { if (first.current) { first.current = false; return; } if (fresh) void reload(); }, [fresh, reload]));
  const cur = s.key === key ? s : { key };
  return { data: cur.data as T | undefined, error: cur.error, reload, set: (data: T) => { seq.current++; set({ key, data }); } };
}
export type Loaded<T> = { data: T | undefined; error: unknown; reload(): Promise<void> };
/** قائمة بمؤشر مع «عرض المزيد» */
export function usePages<R extends { items: { id: string }[]; nextCursor: string | null }>(key: string, fn: (cursor?: string) => Promise<R>, fresh = false) {
  const l = useLoad(key, () => fn(), fresh), [m, setM] = useState<{ key: string; busy: boolean; error?: unknown }>({ key, busy: false }), live = useRef(key);
  useEffect(() => { live.current = key; });
  const cur = m.key === key ? m : { key, busy: false, error: undefined };
  const more = async () => {
    const d = l.data; if (!d?.nextCursor || cur.busy) return;
    setM({ key, busy: true });
    try { const n = await fn(d.nextCursor); if (live.current === key) l.set({ ...n, items: [...d.items, ...n.items.filter((x) => !d.items.some((y) => y.id === x.id))] }); setM({ key, busy: false }); }
    catch (error) { setM({ key, busy: false, error }); }
  };
  return { ...l, more, busy: cur.busy, moreError: cur.error };
}
/** زر يحفظ: يمنع النقر المزدوج ويحتفظ بالخطأ */
export function useAction<A extends unknown[]>(fn: (...a: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(), lock = useRef(false);
  const run = async (...a: A) => {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError(undefined);
    try { await fn(...a); return true; } catch (e) { setError(e); return false; } finally { lock.current = false; setBusy(false); }
  };
  return { run, busy, error, setError };
}
