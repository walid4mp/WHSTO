import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { endpoints as E } from "@whsto/store-api";
import { session, store, whsto } from "./api";

export type Me = { id: string; username: string; displayName: string; email: string | null; emailVerified: boolean; phoneVerified: boolean };
export type Signed = { user: Me; accessToken: string; refreshToken: string };
type A = { me: Me | null; /** قُرئت الجلسة من الجهاز */ ready: boolean; /** توجد جلسة ولم يصل الحساب بعد (الخادم بعيد أو نائم) */ waiting: boolean; signIn(s: Signed): Promise<void>; signOut(): Promise<void>; reload(): Promise<void>; count: number; setCount(n: number): void };
const C = createContext<A>(null!);
export const useAuth = () => useContext(C);
/** الحساب وعدد أصناف السلة. السلة في الخادم، فهي نفسها في الموقع */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null), [ready, setReady] = useState(false), [waiting, setWaiting] = useState(false), [count, setCount] = useState(0);
  const reload = useCallback(async () => { const r = await whsto<{ user: Me }>("/auth/me"); setMe(r.user); setWaiting(false); }, []);
  useEffect(() => {
    session.onEnd(() => { setMe(null); setWaiting(false); });
    session.load().catch(() => false).then((has) => { setWaiting(has); setReady(true); if (has) reload().catch(() => {}); });
  }, [reload]);
  const id = me?.id;
  useEffect(() => { let on = true; if (id) store.call(E.cart, {}).then((r) => { if (on) setCount(r.cart.count); }, () => {}); return () => { on = false; }; }, [id]);
  return <C.Provider value={useMemo(() => ({
    me, ready, waiting, reload, count, setCount,
    async signIn(s) { await session.set(s.accessToken, s.refreshToken); setMe(s.user); setWaiting(false); },
    async signOut() { const out = whsto("/auth/logout", { method: "POST", body: {} }).catch(() => {}); await Promise.race([out, new Promise((r) => setTimeout(r, 3000))]); await session.clear(); setMe(null); setWaiting(false); setCount(0); },
  }), [me, ready, waiting, reload, count])}>{children}</C.Provider>;
}
