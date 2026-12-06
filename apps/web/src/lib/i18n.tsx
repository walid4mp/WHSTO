import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import ar, { type Dict } from "../i18n/ar";
import en from "../i18n/en";
import fr from "../i18n/fr";

export type Locale = "ar" | "en" | "fr";
const DICTS: Record<Locale, Dict> = { ar, en, fr };
export const LOCALES: Array<{ code: Locale; label: string }> = [{ code: "ar", label: "العربية" }, { code: "en", label: "English" }, { code: "fr", label: "Français" }];

function initialLocale(): Locale {
  const saved = localStorage.getItem("whsto.locale") as Locale | null;
  if (saved && saved in DICTS) return saved;
  const nav = navigator.language.slice(0, 2);
  return nav === "fr" ? "fr" : nav === "en" ? "en" : "ar";
}

type Ctx = { locale: Locale; dir: "rtl" | "ltr"; t: (key: string, vars?: Record<string, string | number>) => string; setLocale: (l: Locale) => void };
const I18nCtx = createContext<Ctx | null>(null);

function lookup(d: Dict, key: string): string | undefined {
  let cur: unknown = d;
  for (const k of key.split(".")) { if (cur && typeof cur === "object" && k in cur) cur = (cur as Record<string, unknown>)[k]; else return undefined; }
  return typeof cur === "string" ? cur : undefined;
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const dir = locale === "ar" ? "rtl" : "ltr";
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);
  const setLocale = useCallback((l: Locale) => { localStorage.setItem("whsto.locale", l); setLocaleState(l); }, []);
  const t = useCallback((key: string, vars?: Record<string, string | number>) => {
    let s = lookup(DICTS[locale], key) ?? lookup(en, key) ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  }, [locale]);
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
