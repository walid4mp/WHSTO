import { lazy, Suspense, type ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/auth";
import { I18nProvider, useI18n } from "./lib/i18n";
import { Loading, ToastProvider } from "./components/ui";
import Layout from "./components/Layout";
import { CmsPage, Landing, NotFound } from "./pages/Site";
import { Forgot, Login, Register, Verify } from "./pages/Auth";
import { ROUTE_BASE, pub } from "./lib/base";

// تقسيم الحزمة: كل قسم يُحمَّل عند الحاجة فقط
const Home = lazy(() => import("./pages/Home"));
const Explore = lazy(() => import("./pages/Explore"));
const TagPage = lazy(() => import("./pages/Explore").then((m) => ({ default: m.TagPage })));
const Reels = lazy(() => import("./pages/Reels"));
const Saved = lazy(() => import("./pages/Saved"));
const StoriesPage = lazy(() => import("./pages/StoriesPage"));
const PostPage = lazy(() => import("./pages/PostPage"));
const Profile = lazy(() => import("./pages/Profile"));
const Notifications = lazy(() => import("./pages/Notifications"));
const Messages = lazy(() => import("./pages/Messages"));
const Wallet = lazy(() => import("./pages/Wallet"));
const Subscriptions = lazy(() => import("./pages/Subscriptions"));
const LiveList = lazy(() => import("./pages/Live"));
const LiveWatch = lazy(() => import("./pages/Live").then((m) => ({ default: m.LiveWatch })));
const RoomsList = lazy(() => import("./pages/Rooms"));
const RoomView = lazy(() => import("./pages/Rooms").then((m) => ({ default: m.RoomView })));
const Communities = lazy(() => import("./pages/Communities"));
const CommunityView = lazy(() => import("./pages/Communities").then((m) => ({ default: m.CommunityView })));
const InviteAccept = lazy(() => import("./pages/Communities").then((m) => ({ default: m.InviteAccept })));
const Games = lazy(() => import("./pages/Games"));
const GameSession = lazy(() => import("./pages/Games").then((m) => ({ default: m.GameSession })));
const ReflexGame = lazy(() => import("./pages/Games").then((m) => ({ default: m.ReflexGame })));
const GameRoom = lazy(() => import("./pages/GameRoom"));
const Love = lazy(() => import("./pages/Love"));
const Ai = lazy(() => import("./pages/Ai"));
const Creator = lazy(() => import("./pages/Creator"));
const Ads = lazy(() => import("./pages/Ads"));
const Settings = lazy(() => import("./pages/Settings"));
const AccountStatus = lazy(() => import("./pages/AccountStatus"));
const Admin = lazy(() => import("./pages/admin/Admin"));
const Status = lazy(() => import("./pages/Status"));
const AccountDeletion = lazy(() => import("./pages/AccountDeletion"));

const Fallback = () => <main className="page"><Loading lines={2} /></main>;

/** انتظار الجلسة: هيكل تحميل، وإن تعذّر الوصول إلى الخادم رسالة واضحة مع إعادة محاولة تلقائية (الحساب يبقى مسجلاً) */
function SessionPending() {
  const { connectError, connecting, retry } = useAuth();
  const { t } = useI18n();
  if (!connectError) return <Fallback />;
  return (
    <main className="page">
      <div className="state" role="alert" aria-live="polite">
        {/* الشعار «يتنفس» ما دامت إعادة المحاولة جارية، ويهدأ حين تتوقف */}
        <div className={`brand-loader${connecting ? "" : " idle"}`} aria-hidden="true"><img src={pub("/brand/whsto-icon-192.png")} alt="" width={72} height={72} /></div>
        <div className="state-title">{t("mobile.connectFailed")}</div>
        <div className="small">{t("mobile.connectFailedHint")}</div>
        <button className="btn btn-primary" onClick={retry} disabled={connecting}>{connecting ? t("common.loading") : t("common.retry")}</button>
      </div>
    </main>
  );
}

/** يتطلب تسجيل الدخول ووسيلة اتصال مؤكدة */
function RequireAuth({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <SessionPending />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (!user.emailVerified && !user.phoneVerified) return <Navigate to="/verify" replace />;
  return <>{children}</>;
}
/** ينتظر معرفة الجلسة (مع رسالة الاتصال عند التعذر) ثم يعرض الصفحة */
function AuthReady({ children }: { children: ReactNode }) {
  const { ready } = useAuth();
  return ready ? <>{children}</> : <SessionPending />;
}
function GuestOnly({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  if (!ready) return <SessionPending />;
  return user && (user.emailVerified || user.phoneVerified) ? <Navigate to="/home" replace /> : <>{children}</>;
}

export default function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <ToastProvider>
          <BrowserRouter basename={ROUTE_BASE}>
            <Suspense fallback={<Fallback />}>
              <Routes>
                <Route path="/" element={<Landing />} />
                <Route path="/p/:slug" element={<CmsPage />} />
                <Route path="/status" element={<Status />} />
                <Route path="/account-deletion" element={<AccountDeletion />} />
                <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
                <Route path="/register" element={<GuestOnly><Register /></GuestOnly>} />
                <Route path="/forgot" element={<GuestOnly><Forgot /></GuestOnly>} />
                <Route path="/verify" element={<AuthReady><Verify /></AuthReady>} />
                <Route path="/admin/*" element={<RequireAuth><Admin /></RequireAuth>} />
                <Route element={<RequireAuth><Layout /></RequireAuth>}>
                  <Route path="/home" element={<Home />} />
                  <Route path="/explore" element={<Explore />} />
                  <Route path="/reels" element={<Reels />} />
                  <Route path="/saved" element={<Saved />} />
                  <Route path="/stories/:tab" element={<StoriesPage />} />
                  <Route path="/tag/:tag" element={<TagPage />} />
                  <Route path="/post/:id" element={<PostPage />} />
                  <Route path="/u/:username" element={<Profile />} />
                  <Route path="/notifications" element={<Notifications />} />
                  <Route path="/messages" element={<Messages />} />
                  <Route path="/messages/:id" element={<Messages />} />
                  <Route path="/wallet" element={<Wallet />} />
                  <Route path="/subscriptions" element={<Subscriptions />} />
                  <Route path="/live" element={<LiveList />} />
                  <Route path="/live/:id" element={<LiveWatch />} />
                  <Route path="/rooms" element={<RoomsList />} />
                  <Route path="/rooms/:id" element={<RoomView />} />
                  <Route path="/communities" element={<Communities />} />
                  <Route path="/c/:id" element={<CommunityView />} />
                  <Route path="/c/:id/:channelId" element={<CommunityView />} />
                  <Route path="/invite/:code" element={<InviteAccept />} />
                  <Route path="/games" element={<Games />} />
                  <Route path="/games/session/:id" element={<GameSession />} />
                  <Route path="/games/play/reflex" element={<ReflexGame />} />
                  <Route path="/games/rooms/:id" element={<GameRoom />} />
                  <Route path="/love" element={<Love />} />
                  <Route path="/ai" element={<Ai />} />
                  <Route path="/creator" element={<Creator />} />
                  <Route path="/ads" element={<Ads />} />
                  <Route path="/settings" element={<Settings />} />
                  <Route path="/settings/:tab" element={<Settings />} />
                  <Route path="/account-status" element={<AccountStatus />} />
                </Route>
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </I18nProvider>
  );
}
