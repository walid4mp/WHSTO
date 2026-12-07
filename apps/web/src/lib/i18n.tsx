import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { DICTS, LOCALES, translate, type Locale } from "@whsto/i18n";

export { LOCALES };
export type { Locale };

function initialLocale(): Locale {
  const saved = localStorage.getItem("whsto.locale") as Locale | null;
  if (saved && saved in DICTS) return saved;
  const nav = navigator.language.slice(0, 2);
  return nav === "fr" ? "fr" : nav === "en" ? "en" : "ar";
}

type Ctx = { locale: Locale; dir: "rtl" | "ltr"; t: (key: string, vars?: Record<string, string | number>) => string; setLocale: (l: Locale) => void };
const I18nCtx = createContext<Ctx | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const dir = locale === "ar" ? "rtl" : "ltr";
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);
  const setLocale = useCallback((l: Locale) => { localStorage.setItem("whsto.locale", l); setLocaleState(l); }, []);
  const t = useCallback((key: string, vars?: Record<string, string | number>) => translate(locale, key, vars), [locale]);
  const value = useMemo(() => ({ locale, dir, t, setLocale }), [locale, dir, t, setLocale]) as Ctx;
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}
export function useI18n() {
  const c = useContext(I18nCtx);
  if (!c) throw new Error("I18nProvider missing");
  return c;
}
/** نص محلي من حقل متعدد اللغات {ar,en,fr} */
export function useLocalized() {
  const { locale } = useI18n();
  return (v: { ar?: string; en?: string; fr?: string } | null | undefined) => (v ? v[locale] || v.en || v.ar || "" : "");
}
