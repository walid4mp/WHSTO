import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, isTransientError, tokens } from "./api";

export type Me = { id: string; username: string; displayName: string; email: string | null; phone: string | null; bio: string; avatarUrl: string | null; locale: string; emailVerified: boolean; phoneVerified: boolean; totpEnabled: boolean; isPrivate: boolean; verifiedType: string | null; adminRole: string | null; isVip: boolean; xp: number; level: number; followerCount: number; followingCount: number; postCount: number; birthDate: string | null; hasPassword: boolean };
type AuthCtx = {
  user: Me | null;
  ready: boolean;
  /** محاولة اتصال جارية مع الخادم */
  connecting: boolean;
  /** تعذّر الوصول إلى الخادم (شبكة أو استيقاظ طويل)، والجلسة باقية وإعادة المحاولة تلقائية */
  connectError: boolean;
  retry: () => void;
  setSession: (r: { user: Me; accessToken: string; refreshToken: string }) => void;
  reload: () => Promise<void>;
  logout: () => Promise<void>;
};
const Ctx = createContext<AuthCtx | null>(null);

/** انتظار متزايد بين المحاولات: 3، 6، 12، 20، ثم كل 30 ثانية */
const backoff = (n: number) => [3000, 6000, 12000, 20000][n] ?? 30000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState(false);
  const attempt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  /** أحدث نسخة من sync لإعادة المحاولة المؤجلة */
  const syncRef = useRef<() => Promise<void>>(async () => {});

  /** لا تُلغى الجلسة إلا برفض حقيقي من الخادم؛ انقطاع الشبكة أو نوم الخادم ليس تسجيل خروج */
  const load = useCallback(async () => {
    if (!tokens.access && !tokens.refresh) { setUser(null); return; }
    try { setUser((await api<{ user: Me }>("/auth/me")).user); }
    catch (e) {
      if (isTransientError(e)) throw e;
      tokens.clear(); setUser(null);
    }
  }, []);
  const sync = useCallback(async () => {
    if (busy.current) return;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    busy.current = true; setConnecting(true);
    try {
      await load();
      attempt.current = 0; setConnectError(false); setReady(true);
    } catch {
      if (attempt.current >= 1) setConnectError(true);
      timer.current = setTimeout(() => { timer.current = null; void syncRef.current(); }, backoff(attempt.current++));
    } finally { busy.current = false; setConnecting(false); }
  }, [load]);
  useEffect(() => { syncRef.current = sync; }, [sync]);
  useEffect(() => { void sync(); return () => { if (timer.current) clearTimeout(timer.current); }; }, [sync]);
  // عودة الاتصال أو العودة إلى التبويب: إعادة المحاولة فوراً إن كان الاتصال متعثراً
  useEffect(() => {
    const again = () => { if (timer.current) { attempt.current = 0; void sync(); } };
    const vis = () => { if (document.visibilityState === "visible") again(); };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", vis);
    return () => { window.removeEventListener("online", again); document.removeEventListener("visibilitychange", vis); };
  }, [sync]);
  useEffect(() => {
    const h = () => { tokens.clear(); setUser(null); setReady(true); };
    window.addEventListener("whsto:logout", h);
    return () => window.removeEventListener("whsto:logout", h);
  }, []);
  const reload = useCallback(async () => { try { await load(); } catch { /* يبقى الحساب كما هو حتى يعود الاتصال */ } }, [load]);
  const setSession = useCallback((r: { user: Me; accessToken: string; refreshToken: string }) => { tokens.set(r.accessToken, r.refreshToken); setConnectError(false); setUser(r.user); setReady(true); }, []);
  const logout = useCallback(async () => { try { await api("/auth/logout", { method: "POST" }); } catch { /* الجلسة تُمسح محلياً على أي حال */ } tokens.clear(); setUser(null); }, []);
  const retry = useCallback(() => { attempt.current = 0; void sync(); }, [sync]);
  return <Ctx.Provider value={{ user, ready, connecting, connectError, retry, setSession, reload, logout }}>{children}</Ctx.Provider>;
}
export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("AuthProvider missing");
  return c;
}
