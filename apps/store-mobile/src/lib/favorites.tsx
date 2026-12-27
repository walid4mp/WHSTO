import { router, usePathname } from "expo-router";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { endpoints as E } from "@whsto/store-api";
import { useToast } from "../components/ui";
import { store } from "./api";
import { useAuth } from "./auth";
import { useT } from "./i18n";

const NONE = { of: undefined as string | undefined, ids: new Set<string>() as ReadonlySet<string> };
const C = createContext<{ has(id: string): boolean; toggle(id: string): Promise<void> }>(null!);
export const useFavorites = () => useContext(C);
export function FavoritesProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth(), { t, err } = useT(), toast = useToast(), path = usePathname(), id = me?.id, [saved, set] = useState(NONE), ids = saved.of === id ? saved.ids : NONE.ids;
  useEffect(() => {
    let on = true;
    if (id) store.call(E.favoriteIds, {}).then((r) => { if (on) set((p) => ({ of: id, ids: new Set([...(p.of === id ? p.ids : []), ...r.ids]) })); }, () => {});
    return () => { on = false; };
  }, [id]);
  const toggle = useCallback(async (p: string) => {
    if (!id) return router.push({ pathname: "/login", params: { next: path } });
    const add = !ids.has(p), put = (yes: boolean) => set((s) => { const n = new Set(s.of === id ? s.ids : []); if (yes) n.add(p); else n.delete(p); return { of: id, ids: n }; });
    put(add); // يتلوّن فوراً، ويعود إن رفض الخادم
    try { await store.call(add ? E.addFavorite : E.removeFavorite, { params: { id: p } }); if (add) toast(t("fav.added")); } catch (e) { put(!add); toast(err(e)); }
  }, [id, ids, path, t, err, toast]);
  const v = useMemo(() => ({ has: (p: string) => ids.has(p), toggle }), [ids, toggle]);
  return <C.Provider value={v}>{children}</C.Provider>;
}
