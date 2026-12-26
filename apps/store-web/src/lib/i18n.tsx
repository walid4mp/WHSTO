import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { StoreApiError } from "@whsto/store-api";
import { STRINGS, type Key } from "./strings";

export const LANGS = { ar: "العربية", en: "English", fr: "Français" } as const;
export type Lang = keyof typeof LANGS;
const K = "whsto.store.lang";
const initial = (): Lang => {
  let l = ""; try { l = localStorage.getItem(K) ?? ""; } catch { /* */ }
  l ||= navigator.language?.slice(0, 2) ?? "";
  return l === "en" || l === "fr" ? l : "ar";
};
export const translate = (lang: Lang, k: Key, v?: Record<string, string | number>) => {
  const s: string = STRINGS[k][lang === "ar" ? 0 : lang === "en" ? 1 : 2];
  return v ? s.replace(/\{(\w+)\}/g, (_, n: string) => String(v[n] ?? "")) : s;
};
export const hasKey = (k: string): k is Key => Object.hasOwn(STRINGS, k);
type T = { lang: Lang; setLang(l: Lang): void; t(k: Key, v?: Record<string, string | number>): string; /** رسالة خطأ من رمز الخادم */ err(e: unknown): string };
const C = createContext<T>(null!);
export const useT = () => useContext(C);
export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, set] = useState(initial);
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === "ar" ? "rtl" : "ltr"; }, [lang]);
  const v = useMemo<T>(() => ({
    lang, setLang(l) { try { localStorage.setItem(K, l); } catch { /* */ } set(l); },
    t: (k, x) => translate(lang, k, x),
    err(e) { const k = `err.${e instanceof StoreApiError ? e.code : typeof e === "string" ? e : "generic"}`; return translate(lang, hasKey(k) ? k : "err.generic"); },
  }), [lang]);
  return <C.Provider value={v}>{children}</C.Provider>;
}
