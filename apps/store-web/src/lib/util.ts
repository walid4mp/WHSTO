import { useCallback, useEffect, useRef, useState } from "react";
import { COUNTRIES } from "@whsto/store-api";

type Text = { ar?: string; en?: string; fr?: string };
/** نص بلغة الزائر، ثم لغة المتجر، ثم أي لغة متاحة */
export const pick = (t: Text, lang: string, fallback?: string) => t[lang as keyof Text] || t[fallback as keyof Text] || t.ar || t.en || t.fr || "";
/** الحقول الفارغة تُحذف: العقد لا يقبل نصاً فارغاً */
export const compact = (t: Text): Text => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v?.trim()]).filter(([, v]) => v));

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
/** لون كتابة مقروء فوق لون المتجر */
export const inkOn = (hex: string) => (contrast(hex, "#ffffff") >= contrast(hex, "#1b1033") ? "#ffffff" : "#1b1033");
export const ACCENTS = ["#5b34c4", "#0b6e4f", "#b3261e", "#0f5c8c", "#c2570c", "#8a1c5b", "#f0b429", "#26324a"];
/** متجر لم يختر لوناً يأخذ لوناً ثابتاً من اسمه، فلا يتشابه الشارع كله */
export const accentOf = (s: { slug: string; theme: { accent?: string } }) => s.theme.accent ?? ACCENTS[[...s.slug].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % ACCENTS.length];

export const slugify = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
export const countryName = (c: string, lang: string) => new Intl.DisplayNames([lang], { type: "region" }).of(c) ?? c;
export const countries = (lang: string) => COUNTRIES.map((c) => ({ value: c, label: countryName(c, lang) })).sort((a, b) => a.label.localeCompare(b.label, lang));
export const currencies = (lang: string) => { const n = new Intl.DisplayNames([lang], { type: "currency" }); return Intl.supportedValuesOf("currency").map((c) => ({ value: c, label: `${n.of(c)} (${c})` })).sort((a, b) => a.label.localeCompare(b.label, lang)); };
/** عناصر مفصولة بفاصلة اللغة. كل عنصر معزول الاتجاه، فلا ينقلب عنوان لاتيني داخل نص عربي */
export const join = (parts: Array<string | null | undefined | false>, lang: string) => parts.filter(Boolean).map((p) => `\u2068${p}\u2069`).join(lang === "ar" ? "، " : ", ");
export const dateTime = (iso: string, lang: string) => new Intl.DateTimeFormat(lang === "ar" ? "ar-MA" : lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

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
