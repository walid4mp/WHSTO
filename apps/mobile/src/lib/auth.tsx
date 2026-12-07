import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, tokens } from "./api";
import { closeSocket } from "./realtime";
import { unregisterPush } from "./push";

export type Me = { id: string; username: string; displayName: string; email: string | null; phone: string | null; bio: string; avatarUrl: string | null; locale: string; emailVerified: boolean; phoneVerified: boolean; totpEnabled: boolean; isPrivate: boolean; verifiedType: string | null; adminRole: string | null; isVip: boolean; xp: number; level: number; followerCount: number; followingCount: number; postCount: number; website?: string | null; coverUrl?: string | null };
export type Session = { user: Me; accessToken: string; refreshToken: string };
type AuthCtx = { user: Me | null; ready: boolean; verified: boolean; connecting: boolean; connectError: boolean; retry: () => void; setSession: (r: Session) => Promise<void>; reload: () => Promise<void>; logout: () => Promise<void> };
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState(false);
  /** لا تُلغى الجلسة إلا برفض حقيقي من الخادم (401)؛ انقطاع الشبكة أو نوم الخادم ليس تسجيل خروج */
  const reload = useCallback(async () => {
    if (!tokens.hasSession) { setUser(null); return; }
    try { setUser((await api<{ user: Me }>("/auth/me")).user); }
    catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) throw e;
      setUser(null);
    }
  }, []);
  const boot = useCallback(async () => {
    setConnectError(false); setConnecting(true);
    // محاولات متتالية حتى يستيقظ الخادم (حتى ~دقيقتين)، ثم زر إعادة المحاولة
    for (let i = 0; i < 4; i++) {
      try { await reload(); setConnecting(false); setReady(true); return; }
      catch { await new Promise((r) => setTimeout(r, 2000 * (i + 1))); }
    }
    setConnecting(false); setConnectError(true);
  }, [reload]);
  useEffect(() => { tokens.load().then(boot); }, [boot]);
  const safeReload = useCallback(() => reload().catch(() => {}), [reload]);
  useEffect(() => tokens.onLogout(() => { tokens.clear(); closeSocket(); setUser(null); }), []);
  const setSession = useCallback(async (r: Session) => { await tokens.set(r.accessToken, r.refreshToken); closeSocket(); setUser(r.user); }, []);
  const logout = useCallback(async () => {
    await unregisterPush();
    try { await api("/auth/logout", { method: "POST" }); } catch { /* تُمسح الجلسة محلياً على أي حال */ }
    await tokens.clear(); closeSocket(); setUser(null);
  }, []);
  const verified = !!user && (user.emailVerified || user.phoneVerified);
  return <Ctx.Provider value={{ user, ready, verified, connecting, connectError, retry: () => { void boot(); }, setSession, reload: safeReload, logout }}>{children}</Ctx.Provider>;
}
export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("AuthProvider missing");
  return c;
}
