import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { endpoints as E } from "@whsto/store-api";
import { store } from "./lib/api";
import { useAuth } from "./lib/auth";
import { useCart } from "./lib/cart";
import { LANGS, useT, type Lang } from "./lib/i18n";
import { PlaceButton } from "./Places";
import { Handoff } from "./Social";
import { Icon, useTitle, useToast } from "./ui";
import Market from "./pages/Market";
import StorePage from "./pages/StorePage";
import ProductPage from "./pages/ProductPage";
const Login = lazy(() => import("./pages/Auth").then((m) => ({ default: m.Login })));
const Register = lazy(() => import("./pages/Auth").then((m) => ({ default: m.Register })));
const Verify = lazy(() => import("./pages/Auth").then((m) => ({ default: m.Verify })));
const Account = lazy(() => import("./pages/Account"));
const Favorites = lazy(() => import("./pages/Favorites"));
const Notifications = lazy(() => import("./pages/Notifications"));
const Chats = lazy(() => import("./pages/Chats"));
const Cart = lazy(() => import("./pages/Cart"));
const Checkout = lazy(() => import("./pages/Checkout"));
const Orders = lazy(() => import("./pages/Orders"));
const OrderPage = lazy(() => import("./pages/Orders").then((m) => ({ default: m.OrderPage })));
const MyStores = lazy(() => import("./pages/sell/MyStores"));
const NewStore = lazy(() => import("./pages/sell/NewStore"));
const Manage = lazy(() => import("./pages/sell/Manage"));

function Language() {
  const { t, lang, setLang } = useT();
  return <select className="lang" aria-label={t("nav.language")} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>{Object.entries(LANGS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>;
}
function Header() {
  const { t } = useT(), { me, loading } = useAuth(), { count, keys } = useCart(), bag = <NavLink to="/cart" title={t("cart.title")} aria-label={count ? `${t("cart.title")} (${count})` : t("cart.title")}><Icon name="cart" />{count > 0 && <i>{count}</i>}</NavLink>, nav = useNavigate(), loc = useLocation(), [sp] = useSearchParams();
  const [q, setQ] = useState(""), [unread, setUnread] = useState(0), [chats, setChats] = useState(0), toast = useToast(), say = useRef(t); say.current = t;
  const current = loc.pathname === "/" ? sp.get("q") ?? "" : "";
  useEffect(() => setQ(current), [current]);
  useEffect(() => {
    if (!me) { setUnread(0); setChats(0); return; }
    let on = true; const count = () => void store.call(E.chatUnread, {}).then((r) => on && setChats(r.count), () => {}); count();
    let last = -1;
    const bell = () => void store.call(E.notifications, { query: { limit: 1 } }).then((r) => { if (!on) return; setUnread(r.unread); if (last >= 0 && r.unread > last) toast(say.current("notif.fresh")); last = r.unread; }, () => {}); bell();
    const poll = setInterval(() => { if (!document.hidden) { bell(); count(); } }, 60_000);
    const read = () => { last = 0; setUnread(0); }; window.addEventListener("store:read", read); window.addEventListener("store:chat-read", count);
    return () => { on = false; clearInterval(poll); window.removeEventListener("store:read", read); window.removeEventListener("store:chat-read", count); };
  }, [me?.id, toast]);
  const next = encodeURIComponent(loc.pathname + loc.search);
  return <header className="top">
    <Link to="/" className="brand" aria-label="WHSTO STORE"><img src="/brand/whsto-icon-64.png" alt="" width="32" height="32" /><b>WHSTO <span>STORE</span></b></Link>
    <form role="search" onSubmit={(e) => { e.preventDefault(); nav(q.trim() ? `/?q=${encodeURIComponent(q.trim())}` : "/"); }}>
      <input type="search" value={q} maxLength={100} aria-label={t("nav.search")} placeholder={t("nav.search")} onChange={(e) => setQ(e.target.value)} />
      <button aria-label={t("nav.search_go")}><Icon name="search" /></button>
    </form>
    <PlaceButton className="place-btn" />
    <nav>
      <Language />
      {me ? <>
        <NavLink to="/sell" title={t("nav.sell")}><Icon name="shop" /><span>{t("nav.sell")}</span></NavLink>
        {bag}
        <NavLink to="/chats" title={t("chat.title")} aria-label={chats ? `${t("chat.title")} (${chats})` : t("chat.title")}><Icon name="chat" />{chats > 0 && <i>{chats}</i>}</NavLink>
        <NavLink to="/notifications" title={t("nav.notifications")} aria-label={unread ? `${t("nav.notifications")} (${unread})` : t("nav.notifications")}><Icon name="bell" />{unread > 0 && <i>{unread > 99 ? "99+" : unread}</i>}</NavLink>
        <NavLink to="/account" title={t("nav.account")} aria-label={t("nav.account")}><Icon name="user" /></NavLink>
      </> : !loading && <>{keys.length > 0 && <NavLink to="/orders" title={t("order.mine")} aria-label={t("order.mine")}><Icon name="box" /></NavLink>}{bag}{!loc.pathname.startsWith("/login") && <Link className="btn" to={`/login?next=${next}`}>{t("nav.login")}</Link>}</>}
    </nav>
  </header>;
}
function Shell() {
  const { t } = useT(), { pathname } = useLocation(), { me } = useAuth();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return <>
    <a className="skip" href="#main">{t("nav.skip")}</a><Header /><Handoff />
    {me && !me.emailVerified && !me.phoneVerified && pathname !== "/verify" && <p className="strip">{t("auth.unverified")} <Link to="/verify">{t("auth.verify")}</Link></p>}
    <main id="main" tabIndex={-1}><Suspense fallback={<div className="loading" />}><Outlet /></Suspense></main>
    <footer><Language /><a href="https://www.whsto.com">{t("nav.whsto")}</a><a href="https://www.whsto.com/WHSTO.SOCIAL/p/terms">{t("auth.read_terms")}</a><Link to="/sell/new">{t("market.open_store")}</Link><small>{t("place.osm")}</small></footer>
  </>;
}
function Private({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth(), l = useLocation();
  if (loading) return <div className="loading" />;
  return me ? children : <Navigate to={`/login?next=${encodeURIComponent(l.pathname + l.search)}`} replace />;
}
/** للجميع، لكن بعد معرفة هل هناك حساب: السلة والطلبات تختلف */
function Public({ children }: { children: ReactNode }) { return useAuth().loading ? <div className="loading" /> : children; }
function NotFound() {
  const { t } = useT(); useTitle(t("c.not_found"));
  return <div className="empty"><h1>{t("c.not_found")}</h1><Link className="btn" to="/">{t("c.go_market")}</Link></div>;
}
export default function App() {
  return <Routes><Route element={<Shell />}>
    <Route index element={<Market />} />
    <Route path="s/:slug" element={<StorePage />} />
    <Route path="p/:id" element={<ProductPage />} />
    <Route path="login" element={<Login />} /><Route path="register" element={<Register />} />
    <Route path="verify" element={<Private><Verify /></Private>} />
    <Route path="account" element={<Private><Account /></Private>} />
    <Route path="favorites" element={<Private><Favorites /></Private>} />
    <Route path="cart" element={<Public><Cart /></Public>} />
    <Route path="checkout" element={<Public><Checkout /></Public>} />
    <Route path="orders" element={<Public><Orders /></Public>} />
    <Route path="orders/:id" element={<Public><OrderPage /></Public>} />
    <Route path="chats" element={<Private><Chats /></Private>} /><Route path="chats/:storeId" element={<Private><Chats /></Private>} />
    <Route path="notifications" element={<Private><Notifications /></Private>} />
    <Route path="sell" element={<Private><MyStores /></Private>} />
    <Route path="sell/new" element={<Private><NewStore /></Private>} />
    <Route path="sell/:storeId/*" element={<Private><Manage /></Private>} />
    <Route path="*" element={<NotFound />} />
  </Route></Routes>;
}
