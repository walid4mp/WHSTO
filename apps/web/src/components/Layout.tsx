import { Suspense, useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { installPlayback, pauseAllMedia } from "../lib/playback";
import { tabPressed } from "../lib/tabRefresh";
import { useI18n, LOCALES, type Locale } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { getSocket, closeSocket } from "../lib/realtime";
import { Icon } from "./Icon";
import { Avatar, Loading } from "./ui";
import { CallProvider } from "./Calls";
import { FxProvider } from "./motion";
import { loadCustomTones, loadTonePrefs, playMessageTone, playNotificationTone, type MessageTone } from "../lib/tones";
import { TrialPrompt } from "./Plans";
import { AvatarOpenHost } from "./stories/AvatarOpenHost";
import { ShopNav } from "./Shop";
import { pub } from "../lib/base";

export function Brand() {
  return <Link to="/" className="brand"><img src={pub("/brand/whsto-icon-64.png")} alt="" width={36} height={36} /><span>WHSTO</span></Link>;
}
export function LangSelect() {
  const { locale, setLocale, t } = useI18n();
  return (
    <select className="select" aria-label={t("common.language")} value={locale} onChange={(e) => setLocale(e.target.value as Locale)} style={{ height: 36, width: "auto", padding: "0 8px" }}>
      {LOCALES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
    </select>
  );
}

export default function Layout() {
  const { t } = useI18n();
  const { user, logout } = useAuth();
  const nav = useNavigate();
  // الانتقال إلى صفحة أخرى يوقف كل الفيديوهات والأصوات (لا تشغيل في الخلفية)
  const { pathname } = useLocation();
  useEffect(() => { installPlayback(); }, []);
  useEffect(() => () => pauseAllMedia(), [pathname]);
  const [unread, setUnread] = useState({ notif: 0, msg: 0 });

  useEffect(() => {
    if (!user) return;
    let alive = true;
    const load = () => Promise.all([api<{ count: number }>("/notifications/unread-count"), api<{ items: Array<{ unread: number }> }>("/conversations")])
      .then(([n, c]) => alive && setUnread({ notif: n.count, msg: c.items.reduce((s, x) => s + (x.unread > 0 ? 1 : 0), 0) })).catch(() => {});
    load();
    const s = getSocket();
    // الرسائل والمكالمات لها نغماتها؛ بقية الإشعارات بنغمة الإشعارات المختارة
    const onNotif = (n?: { type?: string }) => {
      setUnread((u) => ({ ...u, notif: u.notif + 1 }));
      if (n?.type && n.type !== "message" && !n.type.startsWith("call")) playNotificationTone();
    };
    loadTonePrefs();
    void loadCustomTones();
    // تنبيه صوتي للرسائل الواردة: يحترم كتم المحادثة ونغمتها الخاصة (يرسلها الخادم لكل مستلم)
    const onMsg = (m: { sender?: { id: string }; alert?: { muted: boolean; tone: MessageTone | null } }) => {
      load();
      if (m.alert && !m.alert.muted && m.sender?.id !== user.id) playMessageTone(m.alert.tone);
    };
    s?.on("notification", onNotif); s?.on("message:new", onMsg);
    const iv = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(iv); s?.off("notification", onNotif); s?.off("message:new", onMsg); };
  }, [user]);

  const links: Array<[string, string, string, number?]> = [
    ["/home", "home", t("nav.home")], ["/explore", "search", t("nav.explore")], ["/reels", "reels", t("nav.reels")],
    ["/messages", "chat", t("nav.messages"), unread.msg], ["/notifications", "bell", t("nav.notifications"), unread.notif],
    ["/saved", "bookmark", t("saved.title")], ["/communities", "users", t("nav.communities")], ["/live", "live", t("nav.live")], ["/rooms", "mic", t("nav.rooms")], ["/games", "game", t("nav.games")],
    ["/wallet", "wallet", t("nav.wallet")], ["/subscriptions", "crown", t("subs.title")], ["/love", "heart", t("nav.love")], ["/ai", "spark", t("nav.ai")],
    ["/creator", "chart", t("nav.creator")], ["/ads", "megaphone", t("nav.ads")], ["/settings", "settings", t("nav.settings")],
  ];
  if (user?.adminRole) links.push(["/admin", "shield", t("nav.admin")]);
  const doLogout = async () => { setMore(false); closeSocket(); await logout(); nav("/"); };
  const [more, setMore] = useState(false);

  return (
    <CallProvider>
    <FxProvider>
    <div className="shell">
      <aside className="sidenav" aria-label="main">
        <Brand />
        <nav style={{ display: "grid", gap: 2, overflowY: "auto" }}>
          <ShopNav className="navlink" />
          {links.map(([to, icon, label, count]) => (
            <NavLink key={to} to={to} className={({ isActive }) => `navlink ${isActive ? "active" : ""}`} onClick={() => { tabPressed(to); if (to === "/notifications") setUnread((u) => ({ ...u, notif: 0 })); }}>
              <Icon name={icon} /> <span>{label}</span>{count ? <span className="count">{count > 99 ? "99+" : count}</span> : null}
            </NavLink>
          ))}
        </nav>
        <div style={{ marginTop: "auto", display: "grid", gap: 8 }}>
          {user && <Link to={`/u/${user.username}`} className="navlink" onClick={() => tabPressed("/me")}><Avatar src={user.avatarUrl} name={user.displayName} size={28} /><span className="ellipsis">{user.displayName}</span></Link>}
          <div className="row between"><LangSelect /><button className="icon-btn" onClick={doLogout} aria-label={t("nav.logout")} title={t("nav.logout")}><Icon name="logout" /></button></div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <Brand />
          <div className="row"><Link to="/notifications" className="icon-btn" aria-label={t("nav.notifications")}><Icon name="bell" />{unread.notif > 0 && <span className="dot" style={{ position: "absolute", marginTop: -14, marginInlineStart: 14 }} />}</Link><Link to="/settings" className="icon-btn" aria-label={t("nav.settings")}><Icon name="settings" /></Link></div>
        </header>
        <Suspense fallback={<main className="page"><Loading lines={2} /></main>}><Outlet /></Suspense>
        <AvatarOpenHost />
        <TrialPrompt />
        <nav className="bottomnav" aria-label="mobile">
          {[["/home", "home", t("nav.home")], ["/explore", "search", t("nav.explore")], ["/reels", "reels", t("nav.reels")], ["/messages", "chat", t("nav.messages")]].map(([to, icon, label]) => (
            <NavLink key={icon} to={to} className={({ isActive }) => (isActive ? "active" : "")} aria-label={label} data-testid={`bottomnav-${icon}`} onClick={() => { setMore(false); tabPressed(to); }}>
              <Icon name={icon} />{icon === "chat" && unread.msg > 0 && <span className="dot" style={{ position: "absolute", top: 8, marginInlineStart: 18 }} />}<span className="bn-label">{label}</span>
            </NavLink>
          ))}
          <button type="button" className={more ? "active" : ""} aria-label={t("common.more")} aria-expanded={more} onClick={() => setMore((v) => !v)} data-testid="bottomnav-more">
            <Icon name="more" />{unread.notif > 0 && <span className="dot" style={{ position: "absolute", top: 8, marginInlineStart: 18 }} />}<span className="bn-label">{t("common.more")}</span>
          </button>
        </nav>
        {more && (
          <div className="more-sheet-backdrop" onClick={() => setMore(false)}>
            <div className="more-sheet" role="dialog" aria-label={t("common.more")} onClick={(e) => e.stopPropagation()} data-testid="more-sheet">
              {user && <Link to={`/u/${user.username}`} className="more-profile" onClick={() => setMore(false)}><Avatar src={user.avatarUrl} name={user.displayName} size={40} /><span className="stack-0"><b className="ellipsis">{user.displayName}</b><span className="small faint">{t("nav.profile")}</span></span></Link>}
              <div className="more-grid">
                <ShopNav className="more-item" onOpen={() => setMore(false)} />
                {links.filter(([to]) => !["/home", "/explore", "/reels", "/messages"].includes(to)).map(([to, icon, label, count]) => (
                  <NavLink key={to} to={to} className={({ isActive }) => `more-item ${isActive ? "active" : ""}`} onClick={() => { setMore(false); if (to === "/notifications") setUnread((u) => ({ ...u, notif: 0 })); }}>
                    <Icon name={icon} /><span>{label}</span>{count ? <span className="count">{count > 99 ? "99+" : count}</span> : null}
                  </NavLink>
                ))}
              </div>
              <div className="row between"><LangSelect /><button className="btn btn-ghost btn-sm" onClick={doLogout}><Icon name="logout" size={18} /> {t("nav.logout")}</button></div>
            </div>
          </div>
        )}
      </div>
    </div>
    </FxProvider>
    </CallProvider>
  );
}
