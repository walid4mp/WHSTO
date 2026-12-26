import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { session, whsto } from "./api";

export type Me = { id: string; username: string; displayName: string; avatarUrl: string | null; email: string | null; emailVerified: boolean; phoneVerified: boolean };
export type Signed = { user: Me; accessToken: string; refreshToken: string };
type Auth = { me: Me | null; /** نعرف أن هناك جلسة ولم يصل الحساب بعد */ loading: boolean; signIn(s: Signed): void; signOut(): void; reload(): Promise<void> };
const C = createContext<Auth>(null!);
export const useAuth = () => useContext(C);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null), [loading, setLoading] = useState(!!session.access);
  const v = useMemo<Auth>(() => ({
    me, loading,
    signIn(s) { session.set(s.accessToken, s.refreshToken); setMe(s.user); setLoading(false); },
    signOut() { whsto("/auth/logout", { method: "POST", body: {} }).catch(() => {}); session.clear(); setMe(null); },
    async reload() { setMe((await whsto<{ user: Me }>("/auth/me")).user); },
  }), [me, loading]);
  useEffect(() => {
    const out = () => setMe(null);
    window.addEventListener("store:signed-out", out);
    if (session.access) whsto<{ user: Me }>("/auth/me").then((r) => setMe(r.user), () => {}).finally(() => setLoading(false));
    return () => window.removeEventListener("store:signed-out", out);
  }, []);
  return <C.Provider value={v}>{children}</C.Provider>;
}
/** وجهة ما بعد الدخول: مسار داخلي فقط */
export const safeNext = (n: string | null) => (n && /^\/(?![/\\])[^\u0000-\u001f\\]*$/.test(n) ? n : "/");
