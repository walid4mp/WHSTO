import { getLocales } from "expo-localization";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { COUNTRIES } from "@whsto/store-api";
import { errorText, type Lang, translate, type Tr } from "@whsto/store-shared";
import { COUNTRY_NAMES, CURRENCY_NAMES } from "@whsto/store-shared/names";
import { kv } from "./storage";

const K = "whsto.store.lang", isLang = (l: unknown): l is Lang => l === "ar" || l === "en" || l === "fr";
type T = { lang: Lang; rtl: boolean; setLang(l: Lang): void; t: Tr; err(e: unknown): string };
const C = createContext<T>(null!);
export const useT = () => useContext(C);
export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, set] = useState<Lang>(() => { const l = getLocales()[0]?.languageCode; return isLang(l) ? l : "ar"; });
  useEffect(() => { kv.get(K).then((l) => { if (isLang(l)) set(l); }, () => {}); }, []);
  return <C.Provider value={useMemo(() => ({ lang, rtl: lang === "ar", setLang(l) { set(l); kv.set(K, l).catch(() => {}); }, t: (k, v) => translate(lang, k, v), err: (e) => errorText(lang, e) }), [lang])}>{children}</C.Provider>;
}
const at = (l: Lang) => (l === "ar" ? 0 : l === "en" ? 1 : 2);
export type Opt = { value: string; label: string };
export const countryName = (c: string, l: Lang) => COUNTRY_NAMES[c]?.[at(l)] ?? c;
const sorted = (o: Opt[], l: Lang) => o.sort((a, b) => a.label.localeCompare(b.label, l));
export const countries = (l: Lang): Opt[] => sorted(COUNTRIES.map((c) => ({ value: c, label: countryName(c, l) })), l);
export const currencies = (l: Lang): Opt[] => sorted(Object.entries(CURRENCY_NAMES).map(([c, n]) => ({ value: c, label: `${n[at(l)]} (${c})` })), l);
