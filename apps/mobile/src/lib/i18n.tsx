import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getLocales } from "expo-localization";
import { DICTS, LOCALES, translate, isRtl, type Locale } from "@whsto/i18n";
import { store } from "./storage";

export { LOCALES };
export type { Locale };
type Ctx = { locale: Locale; rtl: boolean; t: (key: string, vars?: Record<string, string | number>) => string; setLocale: (l: Locale) => void };
const I18nCtx = createContext<Ctx | null>(null);

function deviceLocale(): Locale {
  const code = getLocales()[0]?.languageCode ?? "ar";
  return code === "fr" ? "fr" : code === "en" ? "en" : "ar";
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(deviceLocale);
  useEffect(() => { store.get("whsto.locale").then((v) => { if (v && v in DICTS) setLocaleState(v as Locale); }); }, []);
  const setLocale = useCallback((l: Locale) => { setLocaleState(l); store.set("whsto.locale", l).catch(() => {}); }, []);
  const t = useCallback((key: string, vars?: Record<string, string | number>) => translate(locale, key, vars), [locale]);
  const value = useMemo(() => ({ locale, rtl: isRtl(locale), t, setLocale }), [locale, t, setLocale]);
  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}
export function useI18n() {
  const c = useContext(I18nCtx);
  if (!c) throw new Error("I18nProvider missing");
  return c;
}
