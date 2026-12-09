import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Route, Routes } from "react-router-dom";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { errorText } from "../../lib/errors";
import { useI18n, useLocalized } from "../../lib/i18n";
import { fmtDate, fmtMoney, fmtNum } from "../../lib/format";
import { Async, Empty, ErrorState, Field, Loading, Modal, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { Brand } from "../../components/Layout";

type Perm = string;
type UC = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null };
const ROLES = ["super_admin", "admin", "moderator", "support", "finance_manager", "ads_manager", "verification_manager", "content_manager"];

/** نافذة تطلب سبباً إلزامياً قبل أي إجراء إداري (يُسجَّل في سجل التدقيق) */
function useReason() {
  const [st, setSt] = useState<{ title: string; resolve: (v: string | null) => void; extra?: ReactNode } | null>(null);
  const ask = (title: string) => new Promise<string | null>((resolve) => setSt({ title, resolve }));
  const el = st ? <ReasonModal title={st.title} onDone={(v) => { st.resolve(v); setSt(null); }} /> : null;
  return { ask, el };
}
function ReasonModal({ title, onDone }: { title: string; onDone: (v: string | null) => void }) {
  const { t } = useI18n();
  const [v, setV] = useState("");
  return (
    <Modal title={title} onClose={() => onDone(null)}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (v.trim().length >= 3) onDone(v.trim()); }}>
        <Field label={t("common.reason")} hint={t("admin.reasonHint")}><textarea className="textarea" autoFocus maxLength={1000} value={v} onChange={(e) => setV(e.target.value)} /></Field>
        <button className="btn btn-primary btn-block" disabled={v.trim().length < 3}>{t("common.confirm")}</button>
      </form>
    </Modal>
  );
}

const SECTIONS: Array<{ path: string; key: string; icon: string; perm: Perm }> = [
  { path: "", key: "dashboard", icon: "chart", perm: "dashboard.view" },
  { path: "users", key: "users", icon: "users", perm: "users.view" },
  { path: "reports", key: "reports", icon: "alert", perm: "reports.handle" },
  { path: "live", key: "live", icon: "live", perm: "live.monitor" },
  { path: "rtc", key: "rtc", icon: "mic", perm: "live.monitor" },
  { path: "games", key: "games", icon: "game", perm: "live.monitor" },
  { path: "gifts", key: "gifts", icon: "gift", perm: "gifts.manage" },
  { path: "finance", key: "finance", icon: "wallet", perm: "finance.view" },
  { path: "payouts", key: "payouts", icon: "diamond", perm: "payouts.manage" },
  { path: "verification", key: "verification", icon: "verified", perm: "verification.view" },
  { path: "ads", key: "ads", icon: "megaphone", perm: "ads.view" },
  { path: "competitions", key: "competitions", icon: "trophy", perm: "competitions.manage" },
  { path: "ai", key: "ai", icon: "spark", perm: "ai.view" },
  { path: "site", key: "site", icon: "globe", perm: "site.manage" },
  { path: "audit", key: "audit", icon: "shield", perm: "audit.view" },
];

export default function Admin() {
  const { t } = useI18n();
  const { user } = useAuth();
  const me = useAsync(() => api<{ role: string; permissions: Perm[] }>("/admin/me"), [user?.id]);
  if (!user?.adminRole) return <main className="page"><Empty icon="lock" title={t("admin.noAccess")} /></main>;
  if (me.loading && !me.data) return <main className="page"><Loading /></main>;
  if (me.error) return <main className="page"><ErrorState error={me.error} onRetry={me.reload} /></main>;
  const perms = new Set(me.data!.permissions);
  const can = (p: Perm) => perms.has(p);
  const visible = SECTIONS.filter((s) => can(s.perm));
  const guard = (p: Perm, el: ReactNode) => can(p) ? el : <Empty icon="lock" title={t("admin.noAccess")} />;
  return (
    <div className="admin-shell">
      <aside className="admin-nav">
        <Brand />
        <div className="xs faint" style={{ margin: "8px 0 16px" }}>{t("admin.title")} · <span className="badge badge-purple">{t(`admin.roles.${me.data!.role}`)}</span></div>
        {visible.map((s) => <NavLink key={s.key} end={s.path === ""} to={`/admin/${s.path}`} className={({ isActive }) => `navlink ${isActive ? "active" : ""}`}><Icon name={s.icon} size={18} /> {t(`admin.${s.key}`)}</NavLink>)}
        <Link to="/home" className="navlink" style={{ marginTop: "auto" }}><Icon name="home" size={18} /> {t("nav.home")}</Link>
      </aside>
      <main className="admin-main">
        <Routes>
          <Route index element={guard("dashboard.view", <Dashboard />)} />
          <Route path="users" element={guard("users.view", <Users can={can} />)} />
          <Route path="reports" element={guard("reports.handle", <Reports />)} />
          <Route path="live" element={guard("live.monitor", <LiveAdmin can={can} />)} />
          <Route path="rtc" element={guard("live.monitor", <RtcAdmin can={can} />)} />
          <Route path="games" element={guard("live.monitor", <GamesAdmin />)} />
          <Route path="gifts" element={guard("gifts.manage", <GiftsAdmin />)} />
          <Route path="finance" element={guard("finance.view", <Finance can={can} />)} />
          <Route path="payouts" element={guard("payouts.manage", <Payouts />)} />
          <Route path="verification" element={guard("verification.view", <Verifications can={can} />)} />
          <Route path="ads" element={guard("ads.view", <AdsAdmin can={can} />)} />
          <Route path="competitions" element={guard("competitions.manage", <CompetitionsAdmin />)} />
          <Route path="ai" element={guard("ai.view", <AiAdmin can={can} />)} />
          <Route path="site" element={guard("site.manage", <SiteAdmin can={can} />)} />
          <Route path="audit" element={guard("audit.view", <Audit />)} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </main>
    </div>
  );
}

function Head({ title, children }: { title: string; children?: ReactNode }) { return <div className="page-head"><h1 className="h2">{title}</h1>{children}</div>; }

function Dashboard() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ stats: Record<string, number>; revenue30d: Array<{ currency: string; payments: number; grossCents: string }> | null; ai30d: { requests: number; costMicros: string } | null; signups30d: Array<{ day: string; n: number }> }>("/admin/dashboard"), []);
  const K: Array<[string, string]> = [["totalUsers", "totalUsers"], ["newUsers24h", "newUsers"], ["activeUsers24h", "active24"], ["posts24h", "posts24"], ["openReports", "openReports"], ["liveNow", "liveNow"], ["pendingVerifications", "pendingVer"], ["pendingPayouts", "pendingPayouts"], ["pendingCampaigns", "pendingCamp"],
    ["voiceRoomsOpen", "voiceRoomsOpen"], ["callsActive", "callsActive"], ["calls24h", "calls24h"], ["gamesActive", "gamesActive"], ["games24h", "games24h"], ["gifts24h", "gifts24h"]];
  return (
    <>
      <Head title={t("admin.dashboard")}><button className="btn btn-ghost btn-sm" onClick={s.reload}>{t("common.retry")}</button></Head>
      <Async s={s}>{(d) => {
        const max = Math.max(1, ...d.signups30d.map((x) => x.n));
        return (
          <div className="stack">
            <div className="grid-3">{K.map(([k, l]) => <div key={k} className="stat"><div className="l">{t(`admin.${l}`)}</div><div className="v">{fmtNum(Number(d.stats[k] ?? 0), locale)}</div>{k === "gifts24h" && <div className="xs faint" title={t("admin.giftCoins24h")}><Icon name="coin" size={12} /> {fmtNum(Number(d.stats.giftCoins24h ?? 0), locale)}</div>}</div>)}</div>
            <div className="grid-2">
              {d.revenue30d && <div className="stat"><div className="l">{t("admin.revenue")}</div>{d.revenue30d.length === 0 ? <div className="v">—</div> : d.revenue30d.map((r) => <div key={r.currency} className="v">{fmtMoney(Number(r.grossCents), r.currency, locale)} <span className="xs faint">({r.payments})</span></div>)}</div>}
              {d.ai30d && <div className="stat"><div className="l">{t("admin.aiCost")}</div><div className="v">{fmtMoney(Math.round(Number(d.ai30d.costMicros) / 10_000), "USD", locale)}</div><div className="xs faint">{fmtNum(d.ai30d.requests, locale)} req</div></div>}
            </div>
            <div className="card stack-1"><b className="small">{t("admin.signups")}</b>{d.signups30d.length === 0 ? <p className="small faint">{t("common.empty")}</p> : <div className="bars">{d.signups30d.map((x) => <i key={x.day} title={`${x.day}: ${x.n}`} style={{ height: `${(x.n / max) * 100}%` }} />)}</div>}</div>
          </div>
        );
      }}</Async>
    </>
  );
}

type AUser = { id: string; username: string; displayName: string; email: string | null; phone: string | null; status: string; adminRole: string | null; verifiedType: string | null; isVip: boolean; followerCount: number; createdAt: string; avatarUrl?: string | null };
function Users({ can }: { can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const s = useAsync(() => api<{ items: AUser[] }>("/admin/users", { query: { q: query || undefined, status: status || undefined } }), [query, status]);
  return (
    <>
      <Head title={t("admin.users")} />
      <form className="row" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }} style={{ marginBottom: 16 }}>
        <input className="input grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("admin.searchUsers")} aria-label={t("common.search")} />
        <select className="input" style={{ width: 160 }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">{t("common.status")}</option>{["active", "suspended", "banned", "deleted"].map((x) => <option key={x} value={x}>{t(`admin.ustatus.${x}`)}</option>)}</select>
        <button className="btn btn-ghost">{t("common.search")}</button>
      </form>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="users" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("admin.users")}</th><th>{t("auth.email")}</th><th>{t("common.status")}</th><th>{t("admin.role")}</th><th>{t("common.date")}</th></tr></thead>
          <tbody>{d.items.map((u) => <tr key={u.id} onClick={() => setOpen(u.id)} style={{ cursor: "pointer" }}>
            <td><b>{u.displayName}</b> <span className="xs faint">@{u.username}</span> {u.isVip && <span className="badge badge-purple">VIP</span>}</td>
            <td className="small" dir="ltr">{u.email ?? u.phone ?? "—"}</td><td><span className={`badge ${u.status === "active" ? "badge-success" : "badge-danger"}`}>{t(`admin.ustatus.${u.status}`)}</span></td>
            <td className="small">{u.adminRole ? t(`admin.roles.${u.adminRole}`) : "—"}</td><td className="small">{fmtDate(u.createdAt, locale)}</td></tr>)}</tbody></table></div>
      )}</Async>
      {open && <UserDetail id={open} can={can} onClose={() => { setOpen(null); s.reload(); }} />}
    </>
  );
}

function UserDetail({ id, can, onClose }: { id: string; can: (p: Perm) => boolean; onClose: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const s = useAsync(() => api<{ user: AUser & { bio: string; lastSeenAt: string | null; suspendedUntil: string | null }; sessions: Array<{ id: string; ip: string | null; lastUsedAt: string }>; reports: Array<{ id: string; reason: string; status: string; createdAt: string }>; wallet: { coins: number; promoCoins: number; diamonds: number; frozen: boolean } | null }>(`/admin/users/${id}`), [id]);
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); toast(t("common.saved")); s.reload(); } catch (x) { toast(errorText(x, t)); } };
  const status = async (action: "suspend" | "ban" | "restore") => { const reason = await ask(t(`admin.${action}`)); if (!reason) return; let days: number | undefined; if (action === "suspend") { const d = Number(prompt(t("admin.days"), "7")); if (!d) return; days = d; } run(() => api(`/admin/users/${id}/status`, { body: { action, reason, days } })); };
  const freeze = async (frozen: boolean) => { const reason = await ask(frozen ? t("admin.freeze") : t("admin.unfreeze")); if (reason) run(() => api(`/admin/finance/wallets/${id}/freeze`, { body: { frozen, reason } })); };
  const adjust = async () => {
    const amount = Number(prompt(t("admin.adjustAmount"), "0")); if (!amount || !Number.isInteger(amount)) return;
    const reason = await ask(t("admin.adjust")); if (!reason || reason.length < 5) return;
    run(() => api(`/admin/finance/wallets/${id}/adjust`, { body: { currency: "coins", amount, reason, idempotencyKey: crypto.randomUUID() } }));
  };
  return (
    <Modal title={t("admin.users")} onClose={onClose}>
      <Async s={s}>{(d) => (
        <div className="stack">
          <UserLine u={{ ...d.user, avatarUrl: d.user.avatarUrl ?? null }} sub={<span dir="ltr">{d.user.email ?? d.user.phone ?? ""}</span>} />
          <div className="row" style={{ flexWrap: "wrap" }}>
            <span className="badge">{t(`admin.ustatus.${d.user.status}`)}</span>
            {d.user.suspendedUntil && <span className="badge badge-warning">→ {fmtDate(d.user.suspendedUntil, locale)}</span>}
            <span className="xs faint">{fmtNum(d.user.followerCount, locale)} {t("profile.followers")}</span>
          </div>
          {can("users.ban") && d.user.adminRole !== "super_admin" && <div className="row" style={{ flexWrap: "wrap" }}>
            {d.user.status === "active" ? <><button className="btn btn-ghost btn-sm" onClick={() => status("suspend")}>{t("admin.suspend")}</button><button className="btn btn-danger btn-sm" onClick={() => status("ban")}>{t("admin.ban")}</button></>
              : <button className="btn btn-primary btn-sm" onClick={() => status("restore")}>{t("admin.restore")}</button>}
            {can("users.manage") && <button className="btn btn-ghost btn-sm" onClick={() => run(() => api(`/admin/users/${id}/revoke-sessions`, { body: {} }))}>{t("settings.logoutAll")}</button>}
          </div>}
          {can("users.vip") && <label className="row between small"><span>VIP</span><input type="checkbox" className="switch" checked={d.user.isVip} onChange={(e) => run(() => api(`/admin/users/${id}/vip`, { body: { isVip: e.target.checked, days: e.target.checked ? 30 : undefined } }))} /></label>}
          {can("users.roles") && <Field label={t("admin.role")}><select className="input" value={d.user.adminRole ?? ""} onChange={(e) => run(() => api(`/admin/users/${id}/role`, { body: { role: e.target.value || null } }))}><option value="">{t("admin.noRole")}</option>{ROLES.map((r) => <option key={r} value={r}>{t(`admin.roles.${r}`)}</option>)}</select></Field>}
          {d.wallet && <div className="card stack-1"><div className="row between small"><span>{t("wallet.coins")}: <b>{fmtNum(d.wallet.coins, locale)}</b> · {t("wallet.diamonds")}: <b>{fmtNum(d.wallet.diamonds, locale)}</b></span>{d.wallet.frozen && <span className="badge badge-danger">{t("admin.frozen")}</span>}</div>
            {can("finance.manage") && <div className="row"><button className="btn btn-ghost btn-sm" onClick={adjust}>{t("admin.adjust")}</button><button className="btn btn-ghost btn-sm" onClick={() => freeze(!d.wallet!.frozen)}>{d.wallet.frozen ? t("admin.unfreeze") : t("admin.freeze")}</button></div>}</div>}
          <div className="small"><b>{t("admin.reports")}</b> ({d.reports.length})</div>
          {d.reports.slice(0, 5).map((r) => <div key={r.id} className="row between xs"><span>{r.reason}</span><span className="faint">{r.status} · {fmtDate(r.createdAt, locale)}</span></div>)}
          <div className="small"><b>{t("settings.sessions")}</b> ({d.sessions.length})</div>
        </div>
      )}</Async>
      {el}
    </Modal>
  );
}

function Reports() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const [status, setStatus] = useState<"open" | "actioned" | "dismissed">("open");
  const s = useAsync(() => api<{ items: Array<{ id: string; targetType: string; targetId: string; reason: string; details: string | null; status: string; createdAt: string; reporter: UC | { automated: true } }> }>("/admin/reports", { query: { status } }), [status]);
  const resolve = async (id: string, action: string) => { const note = await ask(t(`admin.ra.${action}`)); if (!note) return; try { await api(`/admin/reports/${id}/resolve`, { body: { action, note } }); s.reload(); } catch (x) { toast(errorText(x, t)); } };
  const link = (r: { targetType: string; targetId: string }) => r.targetType === "post" ? `/post/${r.targetId}` : r.targetType === "user" ? null : null;
  return (
    <>
      <Head title={t("admin.reports")} />
      <Tabs value={status} onChange={setStatus} items={[["open", t("admin.rs.open")], ["actioned", t("admin.rs.actioned")], ["dismissed", t("admin.rs.dismissed")]]} />
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="check" title={t("common.empty")} /> : (
        <div className="stack">{d.items.map((r) => (
          <div key={r.id} className="card stack-1">
            <div className="row between"><span className="row"><span className="badge">{r.targetType}</span><b className="small">{r.reason}</b></span><span className="xs faint">{fmtDate(r.createdAt, locale)}</span></div>
            {r.details && <p className="small muted">{r.details}</p>}
            <div className="xs faint">{"automated" in r.reporter ? t("admin.automated") : `@${r.reporter.username}`} · <span dir="ltr">{r.targetId}</span> {link(r) && <Link to={link(r)!}>↗</Link>}</div>
            {r.status === "open" && <div className="row" style={{ flexWrap: "wrap" }}>{["dismiss", "remove_content", "warn_user", "suspend_user", "ban_user"].map((a) => <button key={a} className={`btn btn-sm ${a === "dismiss" ? "btn-ghost" : a === "ban_user" ? "btn-danger" : "btn-ghost"}`} onClick={() => resolve(r.id, a)}>{t(`admin.ra.${a}`)}</button>)}</div>}
          </div>
        ))}</div>
      )}</Async>
      {el}
    </>
  );
}

function LiveAdmin({ can }: { can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const s = useAsync(() => api<{ items: Array<{ l: { id: string; title: string; startedAt: string; viewerPeak: number }; host: UC }> }>("/admin/live"), []);
  const end = async (id: string) => { const reason = await ask(t("live.end")); if (!reason) return; try { await api(`/admin/live/${id}/end`, { body: { reason } }); s.reload(); } catch (x) { toast(errorText(x, t)); } };
  return (
    <>
      <Head title={t("admin.live")} />
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="live" title={t("live.empty")} /> : (
        <div className="stack-1">{d.items.map(({ l, host }) => (
          <div key={l.id} className="card row between"><div><b>{l.title}</b><div className="xs muted">@{host.username} · {fmtDate(l.startedAt, locale)} · {l.viewerPeak}</div></div>
            <div className="row"><Link className="btn btn-ghost btn-sm" to={`/live/${l.id}`}>{t("admin.watch")}</Link>{can("live.moderate") && <button className="btn btn-danger btn-sm" onClick={() => end(l.id)}>{t("live.end")}</button>}</div></div>
        ))}</div>
      )}</Async>
      {el}
    </>
  );
}

type Loc = { ar: string; en: string; fr: string };
const duration = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

/** الغرف الصوتية والمكالمات: مراقبة وإغلاق بسبب مُسجَّل (البيانات الوصفية فقط، لا محتوى) */
function RtcAdmin({ can }: { can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const [tab, setTab] = useState<"rooms" | "calls">("rooms");
  const [roomStatus, setRoomStatus] = useState<"open" | "closed">("open");
  const [callStatus, setCallStatus] = useState<"active" | "all">("active");
  const rooms = useAsync(() => tab === "rooms" ? api<{ items: Array<{ id: string; title: string; isPrivate: boolean; seatCount: number; present: number; createdAt: string; host: UC }> }>("/admin/voice-rooms", { query: { status: roomStatus } }) : Promise.resolve(null), [tab, roomStatus]);
  const calls = useAsync(() => tab === "calls" ? api<{ items: Array<{ id: string; media: string; status: string; createdAt: string; durationSec: number; invited: number; inCall: number; initiator: UC }> }>("/admin/calls", { query: { status: callStatus } }) : Promise.resolve(null), [tab, callStatus]);
  const closeRoom = async (id: string) => { const reason = await ask(t("rooms.close")); if (!reason) return; try { await api(`/admin/voice-rooms/${id}/close`, { body: { reason } }); rooms.reload(); } catch (x) { toast(errorText(x, t)); } };
  const endCall = async (id: string) => { const reason = await ask(t("calls.hangUp")); if (!reason) return; try { await api(`/admin/calls/${id}/end`, { body: { reason } }); calls.reload(); } catch (x) { toast(errorText(x, t)); } };
  return (
    <>
      <Head title={t("admin.rtc")}><button className="btn btn-ghost btn-sm" onClick={() => (tab === "rooms" ? rooms.reload() : calls.reload())}><Icon name="refresh" size={16} /> {t("common.retry")}</button></Head>
      <Tabs value={tab} onChange={setTab} items={[["rooms", t("nav.rooms")], ["calls", t("admin.calls")]]} />
      {tab === "rooms" && <div className="stack">
        <Tabs value={roomStatus} onChange={setRoomStatus} items={[["open", t("admin.roomOpen")], ["closed", t("admin.roomClosed")]]} />
        <Async s={rooms}>{(d) => !d || d.items.length === 0 ? <Empty icon="mic" title={t("rooms.empty")} /> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>{t("rooms.titleField")}</th><th>{t("rooms.roles.host")}</th><th>{t("admin.present")}</th><th>{t("common.date")}</th><th /></tr></thead>
            <tbody>{d.items.map((r) => (
              <tr key={r.id}>
                <td><b>{r.title}</b> {r.isPrivate && <Icon name="lock" size={14} />}</td>
                <td><UserLine u={r.host} size={28} /></td>
                <td>{fmtNum(r.present, locale)} / {r.seatCount}</td>
                <td className="xs muted">{fmtDate(r.createdAt, locale)}</td>
                <td><div className="row"><Link className="btn btn-ghost btn-sm" to={`/rooms/${r.id}`}>{t("admin.watch")}</Link>{roomStatus === "open" && can("live.moderate") && <button className="btn btn-danger btn-sm" onClick={() => closeRoom(r.id)}>{t("rooms.close")}</button>}</div></td>
              </tr>
            ))}</tbody></table></div>
        )}</Async>
      </div>}
      {tab === "calls" && <div className="stack">
        <p className="small muted">{t("admin.noCallContent")}</p>
        <Tabs value={callStatus} onChange={setCallStatus} items={[["active", t("admin.activeOnly")], ["all", t("admin.allCalls")]]} />
        <Async s={calls}>{(d) => !d || d.items.length === 0 ? <Empty icon="phone" title={t("calls.noHistory")} /> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>{t("admin.caller")}</th><th>{t("common.status")}</th><th>{t("admin.duration")}</th><th>{t("admin.participants")}</th><th>{t("common.date")}</th><th /></tr></thead>
            <tbody>{d.items.map((c) => (
              <tr key={c.id}>
                <td><UserLine u={c.initiator} size={28} sub={t(c.media === "video" ? "calls.video" : "calls.voice")} /></td>
                <td><span className={`badge ${c.status === "active" ? "badge-success" : c.status === "ringing" ? "badge-purple" : ""}`}>{t(`admin.cs.${c.status}`)}</span></td>
                <td>{c.durationSec ? duration(c.durationSec) : "—"}</td>
                <td>{fmtNum(c.inCall, locale)} / {fmtNum(c.invited, locale)}</td>
                <td className="xs muted">{fmtDate(c.createdAt, locale)}</td>
                <td>{(c.status === "ringing" || c.status === "active") && can("live.moderate") && <button className="btn btn-danger btn-sm" onClick={() => endCall(c.id)}>{t("calls.hangUp")}</button>}</td>
              </tr>
            ))}</tbody></table></div>
        )}</Async>
      </div>}
      {el}
    </>
  );
}

/** جلسات الألعاب الأخيرة: اللعبة، اللاعبون، الحالة، الفائز */
function GamesAdmin() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const [status, setStatus] = useState<"" | "waiting" | "playing" | "finished" | "abandoned">("");
  const s = useAsync(() => api<{ items: Array<{ id: string; status: string; createdAt: string; winnerId: string | null; voiceRoomId: string | null; game: { slug: string; name: Loc }; host: UC; players: Array<{ id: string; displayName: string }> }> }>("/admin/games/sessions", { query: { status: status || undefined } }), [status]);
  return (
    <>
      <Head title={t("admin.games")}><button className="btn btn-ghost btn-sm" onClick={s.reload}><Icon name="refresh" size={16} /> {t("common.retry")}</button></Head>
      <Tabs value={status} onChange={setStatus} items={[["", t("admin.all")], ["waiting", t("admin.gs.waiting")], ["playing", t("admin.gs.playing")], ["finished", t("admin.gs.finished")], ["abandoned", t("admin.gs.abandoned")]]} />
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="game" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("admin.games")}</th><th>{t("admin.players")}</th><th>{t("common.status")}</th><th>{t("admin.winner")}</th><th>{t("common.date")}</th></tr></thead>
          <tbody>{d.items.map((g) => (
            <tr key={g.id}>
              <td><b>{L(g.game.name)}</b>{g.voiceRoomId && <div className="xs muted"><Icon name="mic" size={12} /> {t("nav.rooms")}</div>}</td>
              <td className="small">{g.players.map((p) => p.displayName).join("، ") || g.host.displayName}</td>
              <td><span className="badge">{t(`admin.gs.${g.status}`)}</span></td>
              <td className="small">{g.players.find((p) => p.id === g.winnerId)?.displayName ?? "—"}</td>
              <td className="xs muted">{fmtDate(g.createdAt, locale)}</td>
            </tr>
          ))}</tbody></table></div>
      )}</Async>
    </>
  );
}

const RARITIES = ["common", "rare", "epic", "legendary"];
type AGift = { id: string; slug: string; name: Loc; category: string; priceCoins: number; diamondsValue: number; iconUrl: string; rarity: string; active: boolean; sort: number; sends30d: number; quantity30d: number; coins30d: number };
/** كتالوج الهدايا: الأسعار والتفعيل والإضافة، مع استخدام كل هدية في آخر 30 يوماً */
function GiftsAdmin() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const s = useAsync(() => api<{ items: AGift[] }>("/admin/gifts"), []);
  const [edit, setEdit] = useState<AGift | "new" | null>(null);
  const toggle = async (g: AGift) => { try { await api(`/admin/gifts/${g.id}`, { method: "PATCH", body: { active: !g.active } }); s.reload(); } catch (x) { toast(errorText(x, t)); } };
  return (
    <>
      <Head title={t("admin.gifts")}><button className="btn btn-primary btn-sm" onClick={() => setEdit("new")}><Icon name="plus" size={16} /> {t("admin.giftNew")}</button></Head>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="gift" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("admin.gifts")}</th><th>{t("admin.priceCoins")}</th><th>{t("admin.rarity")}</th><th>{t("admin.sends30")}</th><th>{t("common.status")}</th><th /></tr></thead>
          <tbody>{d.items.map((g) => (
            <tr key={g.id}>
              <td><div className="row-2"><img src={g.iconUrl} alt="" width={32} height={32} /><div><b>{L(g.name)}</b><div className="xs faint">{g.slug}</div></div></div></td>
              <td>{fmtNum(g.priceCoins, locale)}</td>
              <td className="small">{RARITIES.includes(g.rarity) ? t(`admin.rarities.${g.rarity}`) : g.rarity}</td>
              <td className="small">{fmtNum(g.sends30d, locale)} · <Icon name="coin" size={13} /> {fmtNum(g.coins30d, locale)}</td>
              <td>{g.active ? <span className="badge badge-success">{t("admin.activeTag")}</span> : <span className="badge">{t("admin.inactive")}</span>}</td>
              <td><div className="row"><button className="btn btn-ghost btn-sm" onClick={() => setEdit(g)}>{t("common.edit")}</button><button className="btn btn-sm" onClick={() => toggle(g)}>{g.active ? t("admin.deactivate") : t("admin.activate")}</button></div></td>
            </tr>
          ))}</tbody></table></div>
      )}</Async>
      {edit && <GiftForm gift={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); s.reload(); }} />}
    </>
  );
}

function GiftForm({ gift, onClose, onSaved }: { gift: AGift | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [f, setF] = useState({ slug: gift?.slug ?? "", ar: gift?.name.ar ?? "", en: gift?.name.en ?? "", fr: gift?.name.fr ?? "", priceCoins: String(gift?.priceCoins ?? 10), iconUrl: gift?.iconUrl ?? "/assets/gifts/", rarity: gift?.rarity ?? "common", sort: String(gift?.sort ?? 0) });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const priceCoins = Number(f.priceCoins), sort = Number(f.sort);
    if (!f.ar.trim() || !f.en.trim() || !f.fr.trim() || !f.iconUrl.trim() || !(priceCoins >= 1) || (!gift && !/^[a-z0-9_-]{2,48}$/.test(f.slug))) return setErr(t("common.required"));
    setBusy(true); setErr(null);
    const body = { name: { ar: f.ar.trim(), en: f.en.trim(), fr: f.fr.trim() }, priceCoins, iconUrl: f.iconUrl.trim(), rarity: f.rarity, sort: Number.isFinite(sort) ? sort : 0 };
    try {
      if (gift) await api(`/admin/gifts/${gift.id}`, { method: "PATCH", body });
      else await api("/admin/gifts", { body: { ...body, slug: f.slug, active: false } }); // تُنشأ معطّلة حتى يراجعها المشرف ويفعّلها
      onSaved();
    } catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Modal title={gift ? t("common.edit") : t("admin.giftNew")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {!gift && <Field label={t("admin.slug")}><input className="input" dir="ltr" value={f.slug} onChange={set("slug")} maxLength={48} autoFocus /></Field>}
        <div className="grid-3">
          <Field label="العربية"><input className="input" value={f.ar} onChange={set("ar")} maxLength={40} /></Field>
          <Field label="English"><input className="input" dir="ltr" value={f.en} onChange={set("en")} maxLength={40} /></Field>
          <Field label="Français"><input className="input" dir="ltr" value={f.fr} onChange={set("fr")} maxLength={40} /></Field>
        </div>
        <div className="grid-3">
          <Field label={t("admin.priceCoins")}><input className="input" type="number" min={1} value={f.priceCoins} onChange={set("priceCoins")} /></Field>
          <Field label={t("admin.rarity")}><select className="input" value={f.rarity} onChange={set("rarity")}>{RARITIES.map((r) => <option key={r} value={r}>{t(`admin.rarities.${r}`)}</option>)}</select></Field>
          <Field label={t("admin.sortOrder")}><input className="input" type="number" value={f.sort} onChange={set("sort")} /></Field>
        </div>
        <Field label={t("admin.iconUrl")} error={err}><input className="input" dir="ltr" value={f.iconUrl} onChange={set("iconUrl")} maxLength={500} /></Field>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? t("common.loading") : t("common.save")}</button>
      </form>
    </Modal>
  );
}

function Finance({ can }: { can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const [tab, setTab] = useState<"payments" | "reconciliation" | "packages">("payments");
  const pays = useAsync(() => tab === "payments" ? api<{ items: Array<{ id: string; userId: string; provider: string; status: string; amountCents: number; currency: string; coinsCredited: number | null; createdAt: string }> }>("/admin/finance/payments") : Promise.resolve(null), [tab]);
  const rec = useAsync(() => tab === "reconciliation" ? api<{ ok: boolean; walletMismatches: unknown[]; paymentsWithoutCredit: unknown[]; totals: Record<string, unknown> }>("/admin/finance/reconciliation") : Promise.resolve(null), [tab]);
  const pk = useAsync(() => tab === "packages" ? api<{ items: Array<{ id: string; sku: string; coins: number; bonusCoins: number; priceCents: number; currency: string; active: boolean }> }>("/admin/finance/packages") : Promise.resolve(null), [tab]);
  const refund = async (id: string) => { const reason = await ask(t("admin.refund")); if (!reason) return; try { await api(`/admin/finance/payments/${id}/refund`, { body: { reason } }); toast(t("admin.refundRequested")); pays.reload(); } catch (x) { toast(errorText(x, t)); } };
  const togglePkg = async (id: string, active: boolean) => { try { await api(`/admin/finance/packages/${id}`, { method: "PATCH", body: { active } }); pk.reload(); } catch (x) { toast(errorText(x, t)); } };
  return (
    <>
      <Head title={t("admin.finance")} />
      <Tabs value={tab} onChange={setTab} items={[["payments", t("wallet.payments")], ["reconciliation", t("admin.reconciliation")], ["packages", t("admin.packages")]]} />
      {tab === "payments" && <Async s={pays}>{(d) => !d || d.items.length === 0 ? <Empty icon="wallet" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("common.date")}</th><th>Provider</th><th>{t("common.status")}</th><th>{t("common.total")}</th><th>{t("wallet.coins")}</th><th /></tr></thead>
          <tbody>{d.items.map((p) => <tr key={p.id}><td className="small">{fmtDate(p.createdAt, locale)}</td><td className="small">{p.provider}</td><td><span className="badge">{p.status}</span></td><td>{fmtMoney(p.amountCents, p.currency, locale)}</td><td>{p.coinsCredited ?? "—"}</td>
            <td>{can("finance.refund") && p.status === "succeeded" && p.provider === "stripe" && <button className="btn btn-ghost btn-sm" onClick={() => refund(p.id)}>{t("admin.refund")}</button>}</td></tr>)}</tbody></table></div>
      )}</Async>}
      {tab === "reconciliation" && <Async s={rec}>{(d) => d && (
        <div className="stack">
          <div className={`alert ${d.ok ? "alert-success" : "alert-error"}`}>{d.ok ? t("admin.recOk") : t("admin.recBad")}</div>
          <pre className="card xs" dir="ltr" style={{ overflowX: "auto" }}>{JSON.stringify({ totals: d.totals, walletMismatches: d.walletMismatches, paymentsWithoutCredit: d.paymentsWithoutCredit }, null, 2)}</pre>
        </div>
      )}</Async>}
      {tab === "packages" && <Async s={pk}>{(d) => d && (
        <div className="stack-1">{d.items.map((p) => <div key={p.id} className="card row between"><div><b>{fmtNum(p.coins, locale)}</b> +{p.bonusCoins} <span className="xs faint" dir="ltr">{p.sku}</span></div><span>{fmtMoney(p.priceCents, p.currency, locale)}</span>
          {can("finance.manage") ? <input type="checkbox" className="switch" checked={p.active} onChange={(e) => togglePkg(p.id, e.target.checked)} aria-label="active" /> : <span className="badge">{p.active ? "on" : "off"}</span>}</div>)}</div>
      )}</Async>}
      {el}
    </>
  );
}

function Payouts() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const [status, setStatus] = useState<"requested" | "approved" | "paid" | "rejected">("requested");
  const s = useAsync(() => api<{ items: Array<{ p: { id: string; diamonds: number; amountCents: number; status: string; method: { type: string; details: Record<string, string> }; createdAt: string }; user: UC }> }>("/admin/payouts", { query: { status } }), [status]);
  const act = async (id: string, action: "approve" | "reject" | "mark_paid") => {
    const body: Record<string, string> = {};
    if (action === "reject") { const r = await ask(t("admin.reject")); if (!r) return; body.reason = r; }
    if (action === "mark_paid") { const r = await ask(t("admin.reference")); if (!r) return; body.reference = r; }
    try { await api(`/admin/payouts/${id}/${action}`, { body }); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  return (
    <>
      <Head title={t("admin.payouts")} />
      <Tabs value={status} onChange={setStatus} items={[["requested", t("admin.ps.requested")], ["approved", t("admin.ps.approved")], ["paid", t("admin.ps.paid")], ["rejected", t("admin.ps.rejected")]]} />
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="diamond" title={t("common.empty")} /> : (
        <div className="stack-1">{d.items.map(({ p, user }) => (
          <div key={p.id} className="card stack-1">
            <div className="row between"><UserLine u={user} size={32} /><b>{fmtMoney(p.amountCents, "USD", locale)}</b></div>
            <div className="xs muted">{fmtNum(p.diamonds, locale)} {t("wallet.diamonds")} · {p.method.type} · <span dir="ltr">{Object.values(p.method.details).join(" · ")}</span> · {fmtDate(p.createdAt, locale)}</div>
            <div className="row">
              {p.status === "requested" && <><button className="btn btn-primary btn-sm" onClick={() => act(p.id, "approve")}>{t("admin.approve")}</button><button className="btn btn-ghost btn-sm" onClick={() => act(p.id, "reject")}>{t("admin.reject")}</button></>}
              {p.status === "approved" && <button className="btn btn-primary btn-sm" onClick={() => act(p.id, "mark_paid")}>{t("admin.markPaid")}</button>}
            </div>
          </div>
        ))}</div>
      )}</Async>
      {el}
    </>
  );
}

function Verifications({ can }: { can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState<"pending" | "needs_info" | "approved" | "rejected">("pending");
  const [open, setOpen] = useState<string | null>(null);
  const s = useAsync(() => api<{ items: Array<{ v: { id: string; category: string; legalName: string; country: string; createdAt: string }; user: UC }> }>("/admin/verifications", { query: { status } }), [status]);
  return (
    <>
      <Head title={t("admin.verification")} />
      <Tabs value={status} onChange={setStatus} items={[["pending", t("settings.verStatus.pending")], ["needs_info", t("settings.verStatus.needs_info")], ["approved", t("settings.verStatus.approved")], ["rejected", t("settings.verStatus.rejected")]]} />
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="verified" title={t("common.empty")} /> : (
        <div className="stack-1">{d.items.map(({ v, user }) => <button key={v.id} className="card row between" style={{ cursor: "pointer", color: "inherit", textAlign: "start" }} onClick={() => setOpen(v.id)}><UserLine u={user} size={32} sub={`${t(`settings.verCat.${v.category}`)} · ${v.legalName} · ${v.country}`} /><span className="xs faint">{fmtDate(v.createdAt, locale)}</span></button>)}</div>
      )}</Async>
      {open && <VerificationDetail id={open} can={can} onClose={() => { setOpen(null); s.reload(); }} />}
    </>
  );
}

function VerificationDetail({ id, can, onClose }: { id: string; can: (p: Perm) => boolean; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const s = useAsync(() => api<{ request: { id: string; category: string; legalName: string; country: string; links: string[]; notes: string; status: string }; documents: Array<{ id: string; kind: string; media: { urls: Record<string, string>; mime?: string } | null; restricted: boolean }> }>(`/admin/verifications/${id}`), [id]);
  const decide = async (decision: "approved" | "rejected" | "needs_info" | "revoked") => { const reason = await ask(t(`admin.vd.${decision}`)); if (!reason) return; try { await api(`/admin/verifications/${id}/decide`, { body: { decision, reason } }); onClose(); } catch (x) { toast(errorText(x, t)); } };
  return (
    <Modal title={t("admin.verification")} onClose={onClose}>
      <Async s={s}>{(d) => (
        <div className="stack">
          <div className="small"><b>{d.request.legalName}</b> · {t(`settings.verCat.${d.request.category}`)} · {d.request.country}</div>
          {d.request.links.map((l) => <a key={l} className="xs" dir="ltr" href={l} target="_blank" rel="noopener noreferrer">{l}</a>)}
          {d.request.notes && <p className="small muted">{d.request.notes}</p>}
          <b className="small">{t("admin.documents")}</b>
          {d.documents.map((doc) => doc.restricted || !doc.media ? <div key={doc.id} className="alert alert-info small">{t(`settings.docKind.${doc.kind}`)} — {t("admin.restricted")}</div>
            : <a key={doc.id} href={doc.media.urls.original ?? Object.values(doc.media.urls)[0]} target="_blank" rel="noopener noreferrer" className="small">{t(`settings.docKind.${doc.kind}`)} ↗</a>)}
          {can("verification.decide") && ["pending", "needs_info"].includes(d.request.status) && <div className="row" style={{ flexWrap: "wrap" }}>
            <button className="btn btn-primary btn-sm" onClick={() => decide("approved")}>{t("admin.approve")}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => decide("needs_info")}>{t("admin.needsInfo")}</button>
            <button className="btn btn-danger btn-sm" onClick={() => decide("rejected")}>{t("admin.reject")}</button>
          </div>}
          {can("verification.decide") && d.request.status === "approved" && <button className="btn btn-danger btn-sm" style={{ justifySelf: "start" }} onClick={() => decide("revoked")}>{t("admin.vd.revoked")}</button>}
        </div>
      )}</Async>
      {el}
    </Modal>
  );
}

function AdsAdmin({ can }: { can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const [tab, setTab] = useState<"campaigns" | "advertisers">("campaigns");
  const [status, setStatus] = useState("pending_review");
  const camps = useAsync(() => tab === "campaigns" ? api<{ items: Array<{ id: string; kind: string; name: string; objective: string; status: string; postId: string | null; creative: { headline?: string; body?: string; ctaUrl?: string }; owner: UC; metrics: { impressions: number; clicks: number; spent: number; budget: number } }> }>("/admin/campaigns", { query: { status } }) : Promise.resolve(null), [tab, status]);
  const advs = useAsync(() => tab === "advertisers" ? api<{ items: Array<{ id: string; businessName: string; country: string; website: string | null; billingEmail: string; status: string }> }>("/admin/advertisers") : Promise.resolve(null), [tab]);
  const act = async (id: string, action: "approve" | "reject" | "pause") => {
    let reason: string | undefined;
    if (action !== "approve") { const r = await ask(t(`admin.ca.${action}`)); if (!r) return; reason = r; }
    try { await api(`/admin/campaigns/${id}/${action}`, { body: { reason } }); camps.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const advAct = async (id: string, action: "approve" | "suspend") => { try { await api(`/admin/advertisers/${id}/${action}`, { body: {} }); advs.reload(); } catch (x) { toast(errorText(x, t)); } };
  return (
    <>
      <Head title={t("admin.ads")} />
      <Tabs value={tab} onChange={setTab} items={[["campaigns", t("ads.campaigns")], ["advertisers", t("ads.advertiser")]]} />
      {tab === "campaigns" && <>
        <div className="row" style={{ flexWrap: "wrap", marginBottom: 16 }}>{["pending_review", "active", "paused", "rejected", "completed", "cancelled", "draft"].map((k) => <button key={k} className={`chip ${status === k ? "active" : ""}`} onClick={() => setStatus(k)}>{t(`ads.status.${k}`)}</button>)}</div>
        <Async s={camps}>{(d) => !d || d.items.length === 0 ? <Empty icon="megaphone" title={t("common.empty")} /> : (
          <div className="stack-1">{d.items.map((c) => (
            <div key={c.id} className="card stack-1">
              <div className="row between"><div><b>{c.name}</b> <span className="badge">{c.kind}</span><div className="xs muted">@{c.owner.username} · {t(`ads.objectives.${c.objective}`)}</div></div><span className="small">{fmtNum(c.metrics.impressions, locale)} / {fmtNum(c.metrics.clicks, locale)}</span></div>
              {c.creative.headline && <div className="small"><b>{c.creative.headline}</b> {c.creative.body}</div>}
              {c.creative.ctaUrl && <a className="xs" dir="ltr" href={c.creative.ctaUrl} target="_blank" rel="noopener noreferrer">{c.creative.ctaUrl}</a>}
              {c.postId && <Link className="xs" to={`/post/${c.postId}`}>{t("ads.post")} ↗</Link>}
              {can("ads.review") && <div className="row">
                {c.status === "pending_review" && <><button className="btn btn-primary btn-sm" onClick={() => act(c.id, "approve")}>{t("admin.approve")}</button><button className="btn btn-danger btn-sm" onClick={() => act(c.id, "reject")}>{t("admin.reject")}</button></>}
                {c.status === "active" && <button className="btn btn-ghost btn-sm" onClick={() => act(c.id, "pause")}>{t("ads.pause")}</button>}
              </div>}
            </div>
          ))}</div>
        )}</Async>
      </>}
      {tab === "advertisers" && <Async s={advs}>{(d) => !d || d.items.length === 0 ? <Empty icon="megaphone" title={t("common.empty")} /> : (
        <div className="stack-1">{d.items.map((a) => <div key={a.id} className="card row between"><div><b>{a.businessName}</b><div className="xs muted" dir="ltr">{a.country} · {a.billingEmail} {a.website ?? ""}</div></div>
          <div className="row"><span className="badge">{a.status}</span>{can("ads.manage") && (a.status !== "approved" ? <button className="btn btn-primary btn-sm" onClick={() => advAct(a.id, "approve")}>{t("admin.approve")}</button> : <button className="btn btn-ghost btn-sm" onClick={() => advAct(a.id, "suspend")}>{t("admin.suspend")}</button>)}</div></div>)}</div>
      )}</Async>}
      {el}
    </>
  );
}

function CompetitionsAdmin() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Array<{ id: string; title: { ar: string; en: string; fr: string }; status: string; phase: string; startsAt: string; endsAt: string; metric: string }> }>("/competitions"), []);
  const [creating, setCreating] = useState(false);
  const act = async (id: string, action: "cancel" | "finalize") => { if (!confirm(t(`admin.comp.${action}`) + "؟")) return; try { await api(`/admin/competitions/${id}/${action}`, { body: {} }); s.reload(); } catch (x) { toast(errorText(x, t)); } };
  return (
    <>
      <Head title={t("admin.competitions")}><button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}><Icon name="plus" size={16} /> {t("common.create")}</button></Head>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="trophy" title={t("common.empty")} /> : (
        <div className="stack-1">{d.items.map((c) => <div key={c.id} className="card row between"><div><b>{L(c.title)}</b><div className="xs muted">{c.metric} · {fmtDate(c.startsAt, locale)} → {fmtDate(c.endsAt, locale)}</div></div>
          <div className="row"><span className="badge">{t(`games.phase.${c.phase}`)}</span>{c.status !== "finalized" && c.status !== "cancelled" && <><button className="btn btn-ghost btn-sm" onClick={() => act(c.id, "finalize")}>{t("admin.comp.finalize")}</button><button className="btn btn-ghost btn-sm" onClick={() => act(c.id, "cancel")}>{t("admin.comp.cancel")}</button></>}</div></div>)}</div>
      )}</Async>
      {creating && <CreateCompetition onClose={() => setCreating(false)} onDone={() => { setCreating(false); s.reload(); }} />}
    </>
  );
}

function CreateCompetition({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const [f, setF] = useState({ ar: "", en: "", fr: "", dar: "", den: "", dfr: "", metric: "post_likes", hashtag: "", gameSlug: "reflex", rules: "", prize: "", rewardXp: "100", rewardCoins: "0", startsAt: iso(new Date()), endsAt: iso(new Date(Date.now() + 7 * 86400_000)) });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    try {
      await api("/admin/competitions", { body: { title: { ar: f.ar, en: f.en, fr: f.fr }, description: { ar: f.dar, en: f.den, fr: f.dfr }, period: "custom", metric: f.metric, hashtag: f.metric === "hashtag_posts" ? f.hashtag : undefined, gameSlug: f.metric === "game_score" ? f.gameSlug : undefined, rules: f.rules, prize: f.prize, rewardXp: Number(f.rewardXp) || 0, rewardCoins: Number(f.rewardCoins) || 0, startsAt: new Date(f.startsAt).toISOString(), endsAt: new Date(f.endsAt).toISOString() } });
      onDone();
    } catch (x) { setErr(errorText(x, t)); }
  };
  return (
    <Modal title={t("admin.competitions")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {(["ar", "en", "fr"] as const).map((l) => <Field key={l} label={`${t("live.titleField")} (${l})`}><input className="input" dir={l === "ar" ? "rtl" : "ltr"} required value={f[l]} onChange={set(l)} /></Field>)}
        {(["dar", "den", "dfr"] as const).map((l) => <Field key={l} label={`${t("communities.description")} (${l.slice(1)})`}><textarea className="textarea" dir={l === "dar" ? "rtl" : "ltr"} required value={f[l]} onChange={set(l)} /></Field>)}
        <Field label={t("admin.metric")}><select className="input" value={f.metric} onChange={set("metric")}>{["post_likes", "gifts_received", "game_score", "hashtag_posts"].map((m) => <option key={m} value={m}>{t(`admin.metrics.${m}`)}</option>)}</select></Field>
        {f.metric === "hashtag_posts" && <Field label="#"><input className="input" dir="ltr" required value={f.hashtag} onChange={set("hashtag")} /></Field>}
        {f.metric === "game_score" && <Field label={t("games.title")}><select className="input" value={f.gameSlug} onChange={set("gameSlug")}>{["reflex", "tictactoe", "connect4"].map((g) => <option key={g} value={g}>{t(`games.names.${g}`)}</option>)}</select></Field>}
        <Field label={t("admin.rules")} hint="≥ 10"><textarea className="textarea" required minLength={10} value={f.rules} onChange={set("rules")} /></Field>
        <Field label={t("admin.prize")}><input className="input" required minLength={2} value={f.prize} onChange={set("prize")} /></Field>
        <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <Field label="XP"><input className="input" type="number" min={0} value={f.rewardXp} onChange={set("rewardXp")} /></Field>
          <Field label={t("wallet.promo")}><input className="input" type="number" min={0} value={f.rewardCoins} onChange={set("rewardCoins")} /></Field>
          <Field label={t("admin.starts")}><input className="input" type="datetime-local" value={f.startsAt} onChange={set("startsAt")} /></Field>
          <Field label={t("admin.ends")}><input className="input" type="datetime-local" value={f.endsAt} onChange={set("endsAt")} /></Field>
        </div>
        {err && <div className="alert alert-error">{err}</div>}
        <button className="btn btn-primary btn-block">{t("common.create")}</button>
      </form>
    </Modal>
  );
}

function AiAdmin({ can }: { can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const st = useAsync(() => api<{ features: string[]; items: Array<{ feature: string; provider: string; model: string; enabled: boolean; dailyUserLimit: number; maxOutputTokens: number; systemPrompt: string | null }>; provider: string | null; health: { ok?: boolean; model?: string; error?: string }; keyConfigured: { gemini: boolean; anthropic: boolean } }>("/admin/ai/settings"), []);
  const usage = useAsync(() => api<{ byFeature: Array<{ feature: string; requests: number; costMicros: string; inputTokens?: string; outputTokens?: string }> }>("/admin/ai/usage", { query: { days: "30" } }), []);
  const save = async (feature: string, body: object) => { try { await api(`/admin/ai/settings/${feature}`, { method: "PUT", body }); toast(t("common.saved")); st.reload(); } catch (x) { toast(errorText(x, t)); } };
  return (
    <>
      <Head title={t("admin.ai")} />
      <Async s={st}>{(d) => (
        <div className="stack">
          <div className={`alert ${d.provider && d.health.ok !== false ? "alert-success" : "alert-error"}`}>
            {d.provider ? t("admin.aiKeyOk") : t("admin.aiKeyMissing")}
            {d.provider && <span dir="ltr"> — {d.provider === "gemini" ? "Google Gemini" : "Claude"}{d.health.model ? ` · ${d.health.model}` : ""}{d.health.error ? ` · ${d.health.error}` : ""}</span>}
          </div>
          <div className="table-wrap"><table className="table"><thead><tr><th>{t("admin.feature")}</th><th>{t("admin.model")}</th><th>{t("admin.dailyLimit")}</th><th>{t("common.status")}</th></tr></thead>
            <tbody>{d.features.map((f) => { const s = d.items.find((x) => x.feature === f); const prov = s?.provider ?? d.provider ?? "gemini"; const cur = { provider: prov, model: s?.model ?? (prov === "gemini" ? "auto" : "claude-opus-5-5"), enabled: s?.enabled ?? true, dailyUserLimit: s?.dailyUserLimit ?? 50, maxOutputTokens: s?.maxOutputTokens ?? 1024, systemPrompt: s?.systemPrompt ?? null };
              return <tr key={f}><td className="small">{f}</td><td className="small" dir="ltr">{cur.provider === "gemini" && cur.model === "auto" ? `auto (${d.health.model ?? "Gemini"})` : cur.model}</td>
                <td>{can("ai.manage") ? <input className="input" style={{ width: 90, height: 36 }} type="number" min={0} defaultValue={cur.dailyUserLimit} onBlur={(e) => Number(e.target.value) !== cur.dailyUserLimit && save(f, { ...cur, dailyUserLimit: Number(e.target.value) })} /> : cur.dailyUserLimit}</td>
                <td>{can("ai.manage") ? <input type="checkbox" className="switch" checked={cur.enabled} onChange={(e) => save(f, { ...cur, enabled: e.target.checked })} aria-label={f} /> : String(cur.enabled)}</td></tr>; })}</tbody></table></div>
        </div>
      )}</Async>
      <h2 className="h3" style={{ margin: "24px 0 8px" }}>{t("admin.usage30")}</h2>
      <Async s={usage}>{(d) => d.byFeature.length === 0 ? <Empty icon="spark" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("admin.feature")}</th><th>req</th><th>{t("admin.cost")}</th></tr></thead>
          <tbody>{d.byFeature.map((r) => <tr key={r.feature}><td className="small">{r.feature}</td><td>{fmtNum(r.requests, locale)}</td><td>{fmtMoney(Math.round(Number(r.costMicros) / 10_000), "USD", locale)}</td></tr>)}</tbody></table></div>
      )}</Async>
    </>
  );
}

function SiteAdmin({ can }: { can: (p: Perm) => boolean }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"apps" | "settings" | "pages" | "announcements" | "flags">("apps");
  const items: Array<["apps" | "settings" | "pages" | "announcements" | "flags", string]> = [["apps", t("admin.apps")], ["settings", t("admin.settingsKey")], ["pages", t("admin.pages")]];
  if (can("announcements.manage")) items.push(["announcements", t("admin.announcements")]);
  if (can("flags.manage")) items.push(["flags", t("admin.flags")]);
  return (
    <>
      <Head title={t("admin.site")} />
      <Tabs value={tab} onChange={setTab} items={items} />
      {tab === "apps" && <AppsSettings />}
      {tab === "settings" && <SettingsJson />}
      {tab === "pages" && <PagesAdmin />}
      {tab === "announcements" && <AnnouncementsAdmin />}
      {tab === "flags" && <FlagsAdmin />}
    </>
  );
}

type SettingRow = { key: string; value: Record<string, unknown> };
function AppsSettings() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: SettingRow[] }>("/admin/site/settings"), []);
  const [f, setF] = useState<{ android: { published: boolean; url: string }; ios: { published: boolean; url: string } } | null>(null);
  useEffect(() => {
    if (!s.data) return;
    const v = (s.data.items.find((x) => x.key === "apps")?.value ?? {}) as { android?: { published?: boolean; url?: string }; ios?: { published?: boolean; url?: string } };
    setF({ android: { published: !!v.android?.published, url: v.android?.url ?? "" }, ios: { published: !!v.ios?.published, url: v.ios?.url ?? "" } });
  }, [s.data]);
  const save = async () => {
    if (!f) return;
    const clean = (a: { published: boolean; url: string }) => ({ published: a.published, url: a.url.trim() || undefined });
    try { await api("/admin/site/settings/apps", { method: "PUT", body: { android: clean(f.android), ios: clean(f.ios) } }); toast(t("common.saved")); } catch (x) { toast(errorText(x, t)); }
  };
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  if (!f) return <Loading lines={1} />;
  return (
    <div className="card stack">
      <p className="small muted">{t("admin.appsNote")}</p>
      {(["android", "ios"] as const).map((k) => (
        <div key={k} className="stack-1">
          <label className="row between"><b>{k === "android" ? "Android (Google Play)" : "iOS (App Store)"}</b><input type="checkbox" className="switch" checked={f[k].published} onChange={(e) => setF({ ...f, [k]: { ...f[k], published: e.target.checked } })} aria-label={t("admin.appsPublished")} /></label>
          <Field label={t("admin.storeUrl")}><input className="input" dir="ltr" placeholder={k === "android" ? "https://play.google.com/store/apps/details?id=…" : "https://apps.apple.com/app/…"} value={f[k].url} onChange={(e) => setF({ ...f, [k]: { ...f[k], url: e.target.value } })} /></Field>
        </div>
      ))}
      <button className="btn btn-primary" style={{ justifySelf: "start" }} onClick={save}>{t("common.save")}</button>
    </div>
  );
}

function SettingsJson() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ keys: string[]; items: SettingRow[] }>("/admin/site/settings"), []);
  const [key, setKey] = useState("brand");
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (s.data) setText(JSON.stringify(s.data.items.find((x) => x.key === key)?.value ?? {}, null, 2)); }, [s.data, key]);
  const save = async () => {
    setErr(null);
    let value: unknown;
    try { value = JSON.parse(text); } catch { return setErr("JSON"); }
    try { await api(`/admin/site/settings/${key}`, { method: "PUT", body: value as object }); toast(t("common.saved")); s.reload(); } catch (x) { setErr(errorText(x, t)); }
  };
  return <Async s={s}>{(d) => (
    <div className="card stack">
      <select className="input" value={key} onChange={(e) => setKey(e.target.value)}>{d.keys.filter((k) => k !== "apps").map((k) => <option key={k} value={k}>{k}</option>)}</select>
      <textarea className="textarea mono" dir="ltr" rows={14} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      {err && <div className="alert alert-error">{err}</div>}
      <button className="btn btn-primary" style={{ justifySelf: "start" }} onClick={save}>{t("common.save")}</button>
    </div>
  )}</Async>;
}

function PagesAdmin() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Array<{ slug: string; locale: string; title: string; body: string; published: boolean }> }>("/admin/site/pages"), []);
  const [sel, setSel] = useState<{ slug: string; locale: string; title: string; body: string; published: boolean } | null>(null);
  const save = async () => {
    if (!sel) return;
    try { await api(`/admin/site/pages/${sel.slug}/${sel.locale}`, { method: "PUT", body: { title: sel.title, body: sel.body, published: sel.published } }); toast(t("common.saved")); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  return (
    <div className="stack">
      <Async s={s}>{(d) => <div className="row" style={{ flexWrap: "wrap" }}>{d.items.map((p) => <button key={`${p.slug}-${p.locale}`} className={`chip ${sel?.slug === p.slug && sel.locale === p.locale ? "active" : ""}`} onClick={() => setSel({ ...p })}>{p.slug} · {p.locale}</button>)}
        <button className="chip" onClick={() => { const slug = prompt("slug (a-z0-9-)"); if (slug && /^[a-z0-9-]{2,64}$/.test(slug)) setSel({ slug, locale: "ar", title: "", body: "", published: false }); }}>+</button></div>}</Async>
      {sel && (
        <div className="card stack">
          <div className="row"><b dir="ltr">/p/{sel.slug}</b><select className="input" style={{ width: 100 }} value={sel.locale} onChange={(e) => setSel({ ...sel, locale: e.target.value })}>{["ar", "en", "fr"].map((l) => <option key={l}>{l}</option>)}</select></div>
          <Field label={t("live.titleField")}><input className="input" dir={sel.locale === "ar" ? "rtl" : "ltr"} value={sel.title} onChange={(e) => setSel({ ...sel, title: e.target.value })} /></Field>
          <Field label={t("admin.body")} hint={t("admin.markdownHint")}><textarea className="textarea" dir={sel.locale === "ar" ? "rtl" : "ltr"} rows={14} value={sel.body} onChange={(e) => setSel({ ...sel, body: e.target.value })} /></Field>
          <label className="row between"><span>{t("admin.published")}</span><input type="checkbox" className="switch" checked={sel.published} onChange={(e) => setSel({ ...sel, published: e.target.checked })} /></label>
          <button className="btn btn-primary" style={{ justifySelf: "start" }} onClick={save} disabled={!sel.title.trim()}>{t("common.save")}</button>
        </div>
      )}
    </div>
  );
}

function AnnouncementsAdmin() {
  const { t } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Array<{ id: string; title: { ar: string; en: string; fr: string }; body: { ar: string; en: string; fr: string }; placement: string; active: boolean }> }>("/admin/announcements"), []);
  const [f, setF] = useState({ tar: "", ten: "", tfr: "", bar: "", ben: "", bfr: "", placement: "both" });
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api("/admin/announcements", { body: { title: { ar: f.tar, en: f.ten, fr: f.tfr }, body: { ar: f.bar, en: f.ben, fr: f.bfr }, placement: f.placement } }); setF({ tar: "", ten: "", tfr: "", bar: "", ben: "", bfr: "", placement: "both" }); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const toggle = async (id: string, active: boolean) => { try { await api(`/admin/announcements/${id}`, { method: "PATCH", body: { active } }); s.reload(); } catch (x) { toast(errorText(x, t)); } };
  return (
    <div className="stack">
      <Async s={s}>{(d) => <div className="stack-1">{d.items.map((a) => <div key={a.id} className="card row between"><div><b className="small">{L(a.title)}</b><div className="xs muted">{L(a.body)} · {a.placement}</div></div><input type="checkbox" className="switch" checked={a.active} onChange={(e) => toggle(a.id, e.target.checked)} aria-label="active" /></div>)}</div>}</Async>
      <form className="card stack" onSubmit={create}>
        <div className="grid-3">{(["tar", "ten", "tfr"] as const).map((k) => <input key={k} className="input" required placeholder={`${t("live.titleField")} (${k.slice(1)})`} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />)}</div>
        <div className="grid-3">{(["bar", "ben", "bfr"] as const).map((k) => <textarea key={k} className="textarea" required placeholder={`${t("admin.body")} (${k.slice(1)})`} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />)}</div>
        <select className="input" value={f.placement} onChange={(e) => setF({ ...f, placement: e.target.value })}>{["both", "site", "app"].map((p) => <option key={p}>{p}</option>)}</select>
        <button className="btn btn-primary" style={{ justifySelf: "start" }}>{t("common.create")}</button>
      </form>
    </div>
  );
}

function FlagsAdmin() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Array<{ key: string; enabled: boolean; description: string }> }>("/admin/flags"), []);
  const set = async (key: string, enabled: boolean, description: string) => { try { await api(`/admin/flags/${key}`, { method: "PUT", body: { enabled, description } }); s.reload(); } catch (x) { toast(errorText(x, t)); } };
  return <Async s={s}>{(d) => <div className="stack-1">{d.items.map((f) => <label key={f.key} className="card row between"><div><b className="small" dir="ltr">{f.key}</b><div className="xs muted">{f.description}</div></div><input type="checkbox" className="switch" checked={f.enabled} onChange={(e) => set(f.key, e.target.checked, f.description)} /></label>)}</div>}</Async>;
}

function Audit() {
  const { t, locale } = useI18n();
  const [action, setAction] = useState("");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Array<{ id: number; action: string; targetType: string | null; targetId: string | null; createdAt: string; ip: string | null; actor: { id: string; username: string } | null; after: unknown; before: unknown }>>([]);
  const [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<{ loading: boolean; error: unknown }>({ loading: true, error: null });
  const [open, setOpen] = useState<number | null>(null);
  const load = async (before?: number | null) => {
    setState({ loading: true, error: null });
    try { const r = await api<{ items: typeof items; nextBefore: number | null }>("/admin/audit", { query: { action: action || undefined, before: before ? String(before) : undefined } }); setItems((x) => before ? [...x, ...r.items] : r.items); setNext(r.nextBefore); setState({ loading: false, error: null }); }
    catch (e) { setState({ loading: false, error: e }); }
  };
  useEffect(() => { load(); }, [action]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Head title={t("admin.audit")} />
      <form className="row" style={{ marginBottom: 16 }} onSubmit={(e) => { e.preventDefault(); setAction(q.trim()); }}><input className="input grow" dir="ltr" placeholder="users.  finance.  verification." value={q} onChange={(e) => setQ(e.target.value)} /><button className="btn btn-ghost">{t("common.search")}</button></form>
      <p className="xs faint">{t("admin.auditNote")}</p>
      {state.error ? <ErrorState error={state.error} onRetry={() => load()} /> : items.length === 0 && state.loading ? <Loading /> : items.length === 0 ? <Empty icon="shield" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("common.date")}</th><th>{t("admin.actor")}</th><th>{t("admin.action")}</th><th>{t("admin.target")}</th></tr></thead>
          <tbody>{items.map((a) => <Fragment key={a.id}>
            <tr onClick={() => setOpen(open === a.id ? null : a.id)} style={{ cursor: "pointer" }}><td className="small">{fmtDate(a.createdAt, locale)}</td><td className="small">{a.actor ? `@${a.actor.username}` : "system"}</td><td className="small" dir="ltr">{a.action}</td><td className="xs" dir="ltr">{a.targetType} {a.targetId?.slice(0, 8)}</td></tr>
            {open === a.id && <tr><td colSpan={4}><pre className="xs" dir="ltr" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{JSON.stringify({ before: a.before, after: a.after, ip: a.ip }, null, 2)}</pre></td></tr>}
          </Fragment>)}</tbody></table></div>
      )}
      {next && <button className="btn btn-ghost btn-sm" style={{ marginTop: 16 }} disabled={state.loading} onClick={() => load(next)}>{t("common.loadMore")}</button>}
    </>
  );
}
