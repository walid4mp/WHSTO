import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { api, isTransientError, tokens } from "./api";
import { closeSocket } from "./realtime";
import { unregisterPush } from "./push";
import { store } from "./storage";

export type Me = { id: string; username: string; displayName: string; email: string | null; phone: string | null; bio: string; avatarUrl: string | null; locale: string; emailVerified: boolean; phoneVerified: boolean; totpEnabled: boolean; isPrivate: boolean; verifiedType: string | null; adminRole: string | null; isVip: boolean; xp: number; level: number; followerCount: number; followingCount: number; postCount: number; website?: string | null; coverUrl?: string | null; location?: string | null; showProfileViews?: boolean };
export type Session = { user: Me; accessToken: string; refreshToken: string };
type AuthCtx = {
  user: Me | null;
  /** يمكن عرض التطبيق: نعرف هل توجد جلسة (والمستخدم قد يأتي من النسخة المحفوظة) */
  ready: boolean;
  verified: boolean;
  /** مزامنة مع الخادم جارية */
  connecting: boolean;
  /** آخر محاولة اتصال فشلت بسبب الشبكة أو الخادم (لا بسبب الجلسة) */
  connectError: boolean;
  retry: () => void;
  setSession: (r: Session) => Promise<void>;
  reload: () => Promise<void>;
  logout: () => Promise<void>;
};
const Ctx = createContext<AuthCtx | null>(null);

/** آخر بيانات للحساب محفوظة على الجهاز لفتح التطبيق فوراً، والسيرة في مفتاح مستقل لحدود حجم التخزين الآمن */
const K_ME = "whsto.me", K_ME_BIO = "whsto.me.bio";
async function readCachedUser(): Promise<Me | null> {
  try {
    const raw = await store.get(K_ME);
    if (!raw) return null;
    const u = JSON.parse(raw) as Me;
    if (!u?.id || !u.username) return null;
    return { ...u, bio: (await store.get(K_ME_BIO)) ?? "" };
  } catch { return null; }
}
async function writeCachedUser(u: Me | null) {
  try {
    if (!u) { await store.del(K_ME); await store.del(K_ME_BIO); return; }
    const { bio, ...rest } = u;
    await store.set(K_ME, JSON.stringify(rest));
    await store.set(K_ME_BIO, bio ?? "");
  } catch { /* التخزين المؤقت اختياري */ }
}

/** انتظار متزايد بين المحاولات: 3، 6، 12، 20، ثم كل 30 ثانية */
const backoff = (attempt: number) => [3000, 6000, 12000, 20000][attempt] ?? 30000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState(false);
  const syncing = useRef(false);
  const synced = useRef(false);
  const attempt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSync = useRef(0);
  /** أحدث نسخة من sync لإعادة المحاولة المؤجلة */
  const syncRef = useRef<() => Promise<void>>(async () => {});

  const setUser = useCallback((u: Me | null) => { setUserState(u); void writeCachedUser(u); }, []);
  const signedOut = useCallback(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    closeSocket(); setUser(null); setConnectError(false); setReady(true);
  }, [setUser]);

  /** لا تُلغى الجلسة إلا برفض حقيقي من الخادم؛ انقطاع الشبكة أو نوم الخادم ليس تسجيل خروج */
  const reload = useCallback(async () => {
    if (!tokens.hasSession) { setUser(null); return; }
    try { setUser((await api<{ user: Me }>("/auth/me")).user); }
    catch (e) {
      if (isTransientError(e)) throw e;
      await tokens.clear();
      setUser(null);
    }
  }, [setUser]);

  /** مزامنة مع إعادة محاولة تلقائية لا تتوقف ما دام التطبيق مفتوحاً */
  const sync = useCallback(async () => {
    if (syncing.current || !tokens.hasSession) return;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    syncing.current = true; setConnecting(true);
    try {
      await reload();
      synced.current = true; attempt.current = 0; lastSync.current = Date.now();
      setConnectError(false); setReady(true);
    } catch {
      // إخفاق واحد قد يكون عابراً؛ نُظهر التعذر بعد إخفاقين متتاليين
      if (attempt.current >= 1) setConnectError(true);
      const wait = backoff(attempt.current++);
      timer.current = setTimeout(() => { timer.current = null; if (AppState.currentState === "active") void syncRef.current(); }, wait);
    } finally { syncing.current = false; setConnecting(false); }
  }, [reload]);

  useEffect(() => { syncRef.current = sync; }, [sync]);

  useEffect(() => {
    (async () => {
      await tokens.load();
      if (!tokens.hasSession) { await writeCachedUser(null); setReady(true); return; }
      // نفتح التطبيق فوراً بآخر بيانات محفوظة ونتصل بالخادم في الخلفية
      const cached = await readCachedUser();
      if (cached) { setUserState(cached); setReady(true); }
      void sync();
    })();
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [sync]);

  // العودة إلى التطبيق: إعادة المحاولة فوراً إن كان الاتصال متعثراً، وتحديث الحساب إن طال الغياب
  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => {
      if (st !== "active" || !tokens.hasSession) return;
      if (!synced.current || Date.now() - lastSync.current > 5 * 60_000) { attempt.current = 0; void sync(); }
    });
    return () => sub.remove();
  }, [sync]);

  useEffect(() => tokens.onLogout(() => { void tokens.clear(); signedOut(); }), [signedOut]);

  const safeReload = useCallback(() => reload().catch(() => {}), [reload]);
  const setSession = useCallback(async (r: Session) => {
    await tokens.set(r.accessToken, r.refreshToken);
    closeSocket(); synced.current = true; lastSync.current = Date.now(); setConnectError(false); setUser(r.user); setReady(true);
  }, [setUser]);
  const logout = useCallback(async () => {
    await unregisterPush();
    try { await api("/auth/logout", { method: "POST" }); } catch { /* تُمسح الجلسة محلياً على أي حال */ }
    await tokens.clear(); synced.current = false; signedOut();
  }, [signedOut]);
  const retry = useCallback(() => { attempt.current = 0; void sync(); }, [sync]);
  const verified = !!user && (user.emailVerified || user.phoneVerified);
  return <Ctx.Provider value={{ user, ready, verified, connecting, connectError, retry, setSession, reload: safeReload, logout }}>{children}</Ctx.Provider>;
}
export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("AuthProvider missing");
  return c;
}
