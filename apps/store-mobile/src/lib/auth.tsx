import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { session, whsto } from "./api";
import { dropPush } from "./push";

export type Me = { id: string; username: string; displayName: string; email: string | null; emailVerified: boolean; phoneVerified: boolean };
export type Signed = { user: Me; accessToken: string; refreshToken: string };
type A = { me: Me | null; /** قُرئت الجلسة من الجهاز */ ready: boolean; /** توجد جلسة ولم يصل الحساب بعد (الخادم بعيد أو نائم) */ waiting: boolean; signIn(s: Signed): Promise<void>; signOut(): Promise<void>; reload(): Promise<void> };
const C = createContext<A>(null!);
export const useAuth = () => useContext(C);
/** الحساب. السلة في cart.tsx */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null), [ready, setReady] = useState(false), [waiting, setWaiting] = useState(false);
  const reload = useCallback(async () => { const r = await whsto<{ user: Me }>("/auth/me"); setMe(r.user); setWaiting(false); }, []);
  useEffect(() => {
    session.onEnd(() => { setMe(null); setWaiting(false); });
    session.load().catch(() => false).then((has) => { setWaiting(has); setReady(true); if (has) reload().catch(() => {}); });
  }, [reload]);
  return <C.Provider value={useMemo(() => ({
    me, ready, waiting, reload,
    async signIn(s) { await session.set(s.accessToken, s.refreshToken); setMe(s.user); setWaiting(false); },
    async signOut() { const out = dropPush().catch(() => {}).then(() => whsto("/auth/logout", { method: "POST", body: {} })).catch(() => {}); await Promise.race([out, new Promise((r) => setTimeout(r, 3000))]); await session.clear(); setMe(null); setWaiting(false); },
  }), [me, ready, waiting, reload])}>{children}</C.Provider>;
}
