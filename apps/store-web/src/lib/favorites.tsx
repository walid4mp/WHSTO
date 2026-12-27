import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { endpoints as E } from "@whsto/store-api";
import { Icon, useToast } from "../ui";
import { store } from "./api";
import { useAuth } from "./auth";
import { useT } from "./i18n";

const C = createContext<{ has(id: string): boolean; toggle(id: string): Promise<void> }>(null!);
export const useFavorites = () => useContext(C);
export function FavoritesProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth(), { t, err } = useT(), toast = useToast(), nav = useNavigate(), loc = useLocation(), id = me?.id, [ids, setIds] = useState<ReadonlySet<string>>(new Set()), here = loc.pathname + loc.search;
  useEffect(() => {
    let on = true; setIds(new Set());
    if (id) store.call(E.favoriteIds, {}).then((r) => { if (on) setIds((p) => new Set([...p, ...r.ids])); }, () => {});
    return () => { on = false; };
  }, [id]);
  const toggle = useCallback(async (p: string) => {
    if (!id) return nav(`/login?next=${encodeURIComponent(here)}`);
    const add = !ids.has(p), put = (yes: boolean) => setIds((s) => { const n = new Set(s); if (yes) n.add(p); else n.delete(p); return n; });
    put(add); // يتلوّن فوراً، ويعود إن رفض الخادم
    try { await store.call(add ? E.addFavorite : E.removeFavorite, { params: { id: p } }); if (add) toast(t("fav.added")); } catch (e) { put(!add); toast(err(e)); }
  }, [id, ids, nav, here, t, err, toast]);
  const v = useMemo(() => ({ has: (p: string) => ids.has(p), toggle }), [ids, toggle]);
  return <C.Provider value={v}>{children}</C.Provider>;
}
export function Heart({ id, className = "heart" }: { id: string; className?: string }) {
  const { t } = useT(), { has, toggle } = useFavorites(), on = has(id), label = t(on ? "fav.remove" : "fav.add");
  return <button type="button" className={className} aria-pressed={on} aria-label={t("fav.title")} title={label} onClick={() => void toggle(id)}><Icon name="heart" /></button>;
}
