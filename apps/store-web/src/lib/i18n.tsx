import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { errorText, type Key, type Lang, translate } from "@whsto/store-shared";

export { hasKey, LANGS, type Lang } from "@whsto/store-shared";
const K = "whsto.store.lang";
const initial = (): Lang => {
  let l = ""; try { l = localStorage.getItem(K) ?? ""; } catch { /* */ }
  l ||= navigator.language?.slice(0, 2) ?? "";
  return l === "en" || l === "fr" ? l : "ar";
};
type T = { lang: Lang; setLang(l: Lang): void; t(k: Key, v?: Record<string, string | number>): string; /** رسالة خطأ من رمز الخادم */ err(e: unknown): string };
const C = createContext<T>(null!);
export const useT = () => useContext(C);
export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, set] = useState(initial);
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === "ar" ? "rtl" : "ltr"; }, [lang]);
  const v = useMemo<T>(() => ({
    lang, setLang(l) { try { localStorage.setItem(K, l); } catch { /* */ } set(l); },
    t: (k, x) => translate(lang, k, x),
    err: (e) => errorText(lang, e),
  }), [lang]);
  return <C.Provider value={v}>{children}</C.Provider>;
}
