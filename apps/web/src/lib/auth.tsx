import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, tokens } from "./api";

export type Me = { id: string; username: string; displayName: string; email: string | null; phone: string | null; bio: string; avatarUrl: string | null; locale: string; emailVerified: boolean; phoneVerified: boolean; totpEnabled: boolean; isPrivate: boolean; verifiedType: string | null; adminRole: string | null; isVip: boolean; xp: number; level: number; followerCount: number; followingCount: number; postCount: number; birthDate: string | null; hasPassword: boolean };
type AuthCtx = { user: Me | null; ready: boolean; setSession: (r: { user: Me; accessToken: string; refreshToken: string }) => void; reload: () => Promise<void>; logout: () => Promise<void> };
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const reload = useCallback(async () => {
    if (!tokens.access && !tokens.refresh) { setUser(null); return; }
    try { setUser((await api<{ user: Me }>("/auth/me")).user); } catch { setUser(null); }
  }, []);
  useEffect(() => { reload().finally(() => setReady(true)); }, [reload]);
  useEffect(() => {
    const h = () => { tokens.clear(); setUser(null); };
    window.addEventListener("whsto:logout", h);
    return () => window.removeEventListener("whsto:logout", h);
  }, []);
  const setSession = useCallback((r: { user: Me; accessToken: string; refreshToken: string }) => { tokens.set(r.accessToken, r.refreshToken); setUser(r.user); }, []);
  const logout = useCallback(async () => { try { await api("/auth/logout", { method: "POST" }); } catch { /* الجلسة تُمسح محلياً على أي حال */ } tokens.clear(); setUser(null); }, []);
  return <Ctx.Provider value={{ user, ready, setSession, reload, logout }}>{children}</Ctx.Provider>;
}
export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("AuthProvider missing");
  return c;
}
