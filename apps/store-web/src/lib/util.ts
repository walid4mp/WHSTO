import { useCallback, useEffect, useRef, useState } from "react";
import { COUNTRIES } from "@whsto/store-api";

export const countryName = (c: string, lang: string) => new Intl.DisplayNames([lang], { type: "region" }).of(c) ?? c;
export const countries = (lang: string) => COUNTRIES.map((c) => ({ value: c, label: countryName(c, lang) })).sort((a, b) => a.label.localeCompare(b.label, lang));
export const currencies = (lang: string) => { const n = new Intl.DisplayNames([lang], { type: "currency" }); return Intl.supportedValuesOf("currency").map((c) => ({ value: c, label: `${n.of(c)} (${c})` })).sort((a, b) => a.label.localeCompare(b.label, lang)); };

/** تحميل بيانات صفحة. يتجاهل رداً قديماً إن تغيّر المفتاح قبل وصوله */
export function useLoad<T>(key: string, fn: () => Promise<T>) {
  const [s, set] = useState<{ key: string; data?: T; error?: unknown }>({ key }), f = useRef(fn), seq = useRef(0);
  f.current = fn;
  const reload = useCallback(() => {
    const n = ++seq.current;
    return f.current().then((data) => { if (n === seq.current) set({ key, data }); }, (error) => { if (n === seq.current) set({ key, error }); });
  }, [key]);
  useEffect(() => { void reload(); return () => { seq.current++; }; }, [reload]);
  const cur = s.key === key ? s : { key };
  return { data: cur.data as T | undefined, error: cur.error, reload, set: (data: T) => { seq.current++; set({ key, data }); } };
}
/** قائمة بمؤشر مع «عرض المزيد» */
export function usePages<T extends { id: string }, R extends { items: T[]; nextCursor: string | null }>(key: string, fn: (cursor?: string) => Promise<R>) {
  const l = useLoad(key, () => fn()), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(), live = useRef(key);
  live.current = key;
  useEffect(() => { setError(undefined); setBusy(false); }, [key]);
  const more = async () => {
    const d = l.data; if (!d?.nextCursor || busy) return;
    setBusy(true); setError(undefined);
    try { const n = await fn(d.nextCursor); if (live.current === key) l.set({ ...n, items: [...d.items, ...n.items.filter((x) => !d.items.some((y) => y.id === x.id))] }); }
    catch (e) { if (live.current === key) setError(e); } finally { if (live.current === key) setBusy(false); }
  };
  return { ...l, error: l.error, moreError: error, more, busy };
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
