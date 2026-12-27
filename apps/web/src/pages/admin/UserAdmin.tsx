import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { fmtDate, fmtNum } from "../../lib/format";
import { Async, Field, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { UserVerificationPanel } from "./VerificationAdmin";
import { UserPerksPanel } from "./PerksAdmin";
import { Head, useReason, type Perm } from "./shared";

export const ROLES = ["super_admin", "admin", "moderator", "support", "finance_manager", "ads_manager", "verification_manager", "content_manager"];

type Stat = { real: number; boost: number; shown: number };
type AuditRow = { id: number; action: string; targetType: string | null; targetId: string | null; reason: string | null; result: string; createdAt: string; actor: { id: string; username: string } | null; mine: boolean; before: unknown; after: unknown };
type Grant = { id: string; permission: string; expiresAt: string | null; reason: string; createdAt: string; revokedAt: string | null; active: boolean; by: { username: string } | null };
type Overview = {
  stats: { followers: Stat; following: Stat; posts: Stat; views: Stat; points: Stat; level: { real: number; shown: number } };
  state: { status: string; statusReason: string | null; suspendedUntil: string | null; limitedUntil: string | null; limitedReason: string | null; verifiedType: string | null; isVip: boolean; adminRole: string | null };
  profile: { displayName: string; bio: string; website: string | null; location: string | null; avatarUrl: string | null; coverUrl: string | null; isPrivate: boolean };
  activity: { lastSeenAt: string | null; createdAt: string; reportsAgainst: number; reportsBy: number;
    recentPosts: Array<{ id: string; type: string; status: string; body: string; createdAt: string; likes: number; comments: number; views: number; viewBoost: number }>;
    recentComments: Array<{ id: string; postId: string; body: string; status: string; createdAt: string }> };
  moderation: Array<{ id: string; action: string; note: string | null; until: string | null; reversedAt: string | null; appealStatus: string | null; createdAt: string }>;
  audit: AuditRow[];
  grants: Grant[];
  grantable: string[];
};
type Core = { user: { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null; email: string | null; phone: string | null; isVip: boolean; adminRole: string | null; status: string }; sessions: Array<{ id: string }>; wallet: { coins: number; diamonds: number; frozen: boolean } | null };

const METRICS = ["followers", "following", "posts", "points"] as const;

/** الملف الإداري للحساب: الحالة والإجراءات، الأرقام (الحقيقي/الإداري/المعروض)، البيانات، الصلاحيات الخاصة، النشاط، السجل */
export default function UserAdminPage({ can }: { can: (p: Perm) => boolean }) {
  const { id = "" } = useParams();
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const core = useAsync(() => api<Core>(`/admin/users/${id}`), [id]);
  const ov = useAsync(() => api<Overview>(`/admin/users/${id}/overview`), [id]);
  const reload = () => { core.reload(); ov.reload(); };
  const run = async (fn: () => Promise<unknown>, msg = t("common.saved")) => { try { await fn(); toast(msg); reload(); return true; } catch (x) { toast(errorText(x, t)); return false; } };

  const status = async (action: "suspend" | "ban" | "restore") => {
    const reason = await ask(t(`admin.${action}`)); if (!reason) return;
    let days: number | undefined;
    if (action === "suspend") { const d = Number(prompt(t("admin.days"), "7")); if (!d) return; days = d; }
    run(() => api(`/admin/users/${id}/status`, { body: { action, reason, days } }));
  };
  const limit = async (on: boolean) => {
    if (!on) { const reason = await ask(t("sadm.unlimit")); if (reason) run(() => api(`/admin/users/${id}/limit`, { method: "DELETE", body: { reason } })); return; }
    const days = Number(prompt(t("admin.days"), "7")); if (!days) return;
    const reason = await ask(t("sadm.limit")); if (reason) run(() => api(`/admin/users/${id}/limit`, { body: { days, reason } }));
  };
  const freeze = async (frozen: boolean) => { const reason = await ask(frozen ? t("admin.freeze") : t("admin.unfreeze")); if (reason) run(() => api(`/admin/finance/wallets/${id}/freeze`, { body: { frozen, reason } })); };
  const adjust = async () => {
    const amount = Number(prompt(t("admin.adjustAmount"), "0")); if (!amount || !Number.isInteger(amount)) return;
    const reason = await ask(t("admin.adjust"), { min: 5 }); if (!reason) return;
    run(() => api(`/admin/finance/wallets/${id}/adjust`, { body: { currency: "coins", amount, reason, idempotencyKey: crypto.randomUUID() } }));
  };

  return (
    <div className="stack" data-testid="user-admin">
      <Head title={t("sadm.title")}><Link className="btn btn-ghost btn-sm" to="/admin/users"><Icon name="back" size={16} /> {t("admin.users")}</Link></Head>
      <Async s={core}>{(c) => (
        <section className="card stack-1">
          <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
            <UserLine u={{ ...c.user, avatarUrl: c.user.avatarUrl ?? null }} sub={<span dir="ltr">{c.user.email ?? c.user.phone ?? ""}</span>} />
            <Link className="btn btn-ghost btn-sm" to={`/u/${c.user.username}`} target="_blank">{t("sadm.publicProfile")}</Link>
          </div>
          {ov.data && <div className="row" style={{ flexWrap: "wrap", gap: 6 }} data-testid="adm-state">
            <span className={`badge ${ov.data.state.status === "active" ? "badge-success" : "badge-danger"}`}>{t(`admin.ustatus.${ov.data.state.status}`)}</span>
            {ov.data.state.suspendedUntil && <span className="badge badge-warning">→ {fmtDate(ov.data.state.suspendedUntil, locale)}</span>}
            {ov.data.state.limitedUntil && new Date(ov.data.state.limitedUntil) > new Date() && <span className="badge badge-warning" data-testid="adm-limited">{t("sadm.limitedUntil", { date: fmtDate(ov.data.state.limitedUntil, locale) })}</span>}
            {ov.data.state.isVip && <span className="badge badge-purple">VIP</span>}
            {ov.data.state.adminRole && <span className="badge badge-gold">{t(`admin.roles.${ov.data.state.adminRole}`)}</span>}
            <span className="xs faint">{t("sadm.joined")} {fmtDate(ov.data.activity.createdAt, locale)}{ov.data.activity.lastSeenAt ? ` · ${t("sadm.lastSeen")} ${fmtDate(ov.data.activity.lastSeenAt, locale)}` : ""}</span>
          </div>}
          {ov.data?.state.statusReason && <div className="xs muted">{t("common.reason")}: {ov.data.state.statusReason}</div>}
          {can("users.ban") && c.user.adminRole !== "super_admin" && <div className="row" style={{ flexWrap: "wrap" }}>
            {c.user.status === "active" ? <><button className="btn btn-ghost btn-sm" onClick={() => status("suspend")}>{t("admin.suspend")}</button><button className="btn btn-danger btn-sm" onClick={() => status("ban")} data-testid="adm-ban">{t("admin.ban")}</button></>
              : <button className="btn btn-primary btn-sm" onClick={() => status("restore")} data-testid="adm-restore">{t("admin.restore")}</button>}
            {ov.data && (ov.data.state.limitedUntil && new Date(ov.data.state.limitedUntil) > new Date()
              ? <button className="btn btn-ghost btn-sm" onClick={() => limit(false)} data-testid="adm-unlimit">{t("sadm.unlimit")}</button>
              : <button className="btn btn-ghost btn-sm" onClick={() => limit(true)} data-testid="adm-limit">{t("sadm.limit")}</button>)}
            {can("users.manage") && <button className="btn btn-ghost btn-sm" onClick={() => run(() => api(`/admin/users/${id}/revoke-sessions`, { body: {} }))}>{t("settings.logoutAll")} ({c.sessions.length})</button>}
          </div>}
          {can("users.vip") && <label className="row between small"><span>VIP</span><input type="checkbox" className="switch" checked={c.user.isVip} onChange={(e) => run(() => api(`/admin/users/${id}/vip`, { body: { isVip: e.target.checked, days: e.target.checked ? 30 : undefined } }))} /></label>}
          {can("users.roles") && <Field label={t("admin.role")}><select className="input" value={c.user.adminRole ?? ""} onChange={(e) => run(() => api(`/admin/users/${id}/role`, { body: { role: e.target.value || null } }))} data-testid="adm-role"><option value="">{t("admin.noRole")}</option>{ROLES.map((r) => <option key={r} value={r}>{t(`admin.roles.${r}`)}</option>)}</select></Field>}
          {c.wallet && <div className="row between small" style={{ flexWrap: "wrap" }}>
            <span>{t("wallet.coins")}: <b>{fmtNum(c.wallet.coins, locale)}</b> · {t("wallet.diamonds")}: <b>{fmtNum(c.wallet.diamonds, locale)}</b> {c.wallet.frozen && <span className="badge badge-danger">{t("admin.frozen")}</span>}</span>
            {can("finance.manage") && <span className="row"><button className="btn btn-ghost btn-sm" onClick={adjust}>{t("admin.adjust")}</button><button className="btn btn-ghost btn-sm" onClick={() => freeze(!c.wallet!.frozen)}>{c.wallet.frozen ? t("admin.unfreeze") : t("admin.freeze")}</button></span>}
          </div>}
        </section>
      )}</Async>

      <Async s={ov}>{(d) => <>
        <StatsCard id={id} d={d} can={can} ask={ask} run={run} />
        {can("users.manage") && <ProfileCard id={id} p={d.profile} ask={ask} run={run} />}
        {can("verification.view") && <section className="card"><UserVerificationPanel userId={id} can={can} /></section>}
        {(can("users.perks") || can("users.view")) && <section className="card"><UserPerksPanel userId={id} can={can} /></section>}
        {d.state.adminRole && (can("users.roles") || d.grants.length > 0) && <GrantsCard id={id} d={d} canEdit={can("users.roles")} ask={ask} run={run} />}
        <ActivityCard d={d} />
        <AuditCard rows={d.audit} />
      </>}</Async>
      {el}
    </div>
  );
}

type Ask = ReturnType<typeof useReason>["ask"];
type Run = (fn: () => Promise<unknown>, msg?: string) => Promise<boolean>;

function StatsCard({ id, d, can, ask, run }: { id: string; d: Overview; can: (p: Perm) => boolean; ask: Ask; run: Run }) {
  const { t, locale } = useI18n();
  const [metric, setMetric] = useState<(typeof METRICS)[number]>("followers");
  const [mode, setMode] = useState<"add" | "set">("set");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const n = Number(value);
  const ok = value.trim() !== "" && Number.isInteger(n) && reason.trim().length >= 3;
  const apply = async () => { if (await run(() => api("/admin/boosts", { body: { type: "user", id, metric, mode, value: n, reason: reason.trim() } }), t("boosts.applied"))) { setValue(""); setReason(""); } };
  const recount = async () => { const r = await ask(t("sadm.recount"), { hint: t("sadm.recountHint") }); if (r) run(() => api(`/admin/users/${id}/recount`, { body: { reason: r } }), t("sadm.recounted")); };
  const rows: Array<[string, Stat | null, number?, number?]> = [
    ["followers", d.stats.followers], ["following", d.stats.following], ["posts", d.stats.posts], ["views", d.stats.views], ["points", d.stats.points],
    ["level", null, d.stats.level.real, d.stats.level.shown],
  ];
  return (
    <section className="card stack-1" data-testid="adm-stats">
      <div className="row between"><b>{t("sadm.stats")}</b>{can("stats.adjust") && <button className="btn btn-ghost btn-sm" onClick={recount} data-testid="adm-recount"><Icon name="refresh" size={14} /> {t("sadm.recount")}</button>}</div>
      <p className="xs faint" style={{ margin: 0 }}>{t("sadm.statsNote")}</p>
      <div className="table-wrap"><table className="table small">
        <thead><tr><th /><th>{t("boosts.real")}</th><th>{t("boosts.boost")}</th><th>{t("boosts.shown")}</th></tr></thead>
        <tbody>{rows.map(([k, s, lr, ls]) => (
          <tr key={k} data-testid={`adm-stat-${k}`}><td>{t(`sadm.m.${k}`)}</td>
            <td><b>{fmtNum(s ? s.real : lr!, locale)}</b></td>
            <td className={s && s.boost ? "" : "faint"}>{s ? (s.boost > 0 ? "+" : "") + fmtNum(s.boost, locale) : "—"}</td>
            <td>{fmtNum(s ? s.shown : ls!, locale)}</td></tr>))}</tbody>
      </table></div>
      {can("stats.adjust") && <div className="stack-1" data-testid="adm-adjust">
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          <select className="input" style={{ width: 150 }} value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)} data-testid="adm-metric">{METRICS.map((m) => <option key={m} value={m}>{t(`sadm.m.${m}`)}</option>)}</select>
          <Tabs value={mode} onChange={setMode} items={[["set", t("boosts.set")], ["add", t("boosts.add")]]} />
          <input className="input" style={{ width: 120 }} type="number" step={1} value={value} onChange={(e) => setValue(e.target.value)} placeholder={t("boosts.value")} data-testid="adm-value" />
        </div>
        <div className="row"><input className="input grow" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("boosts.reason")} data-testid="adm-reason" />
          <button className="btn btn-primary" disabled={!ok} onClick={apply} data-testid="adm-apply">{t("boosts.apply")}</button></div>
        <Link className="xs" to="/admin/boosts">{t("sadm.viewsHint")}</Link>
      </div>}
    </section>
  );
}

function ProfileCard({ id, p, ask, run }: { id: string; p: Overview["profile"]; ask: Ask; run: Run }) {
  const { t } = useI18n();
  const [f, setF] = useState({ displayName: p.displayName, bio: p.bio ?? "", website: p.website ?? "", location: p.location ?? "", isPrivate: p.isPrivate, removeAvatar: false, removeCover: false });
  const changed = f.displayName !== p.displayName || f.bio !== (p.bio ?? "") || f.website !== (p.website ?? "") || f.location !== (p.location ?? "") || f.isPrivate !== p.isPrivate || f.removeAvatar || f.removeCover;
  const save = async () => {
    const reason = await ask(t("sadm.editProfile")); if (!reason) return;
    const body: Record<string, unknown> = { reason };
    if (f.displayName !== p.displayName) body.displayName = f.displayName;
    if (f.bio !== (p.bio ?? "")) body.bio = f.bio;
    if (f.website !== (p.website ?? "")) body.website = f.website;
    if (f.location !== (p.location ?? "")) body.location = f.location;
    if (f.isPrivate !== p.isPrivate) body.isPrivate = f.isPrivate;
    if (f.removeAvatar) body.removeAvatar = true;
    if (f.removeCover) body.removeCover = true;
    run(() => api(`/admin/users/${id}/profile`, { method: "PATCH", body }));
  };
  return (
    <section className="card stack-1" data-testid="adm-profile">
      <b>{t("sadm.editProfile")}</b>
      <Field label={t("sadm.f.displayName")}><input className="input" maxLength={60} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} data-testid="adm-displayname" /></Field>
      <Field label={t("sadm.f.bio")}><textarea className="textarea" maxLength={500} value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} /></Field>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <Field label={t("sadm.f.website")}><input className="input" dir="ltr" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></Field>
        <Field label={t("sadm.f.location")}><input className="input" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
      </div>
      <label className="row between small"><span>{t("sadm.private")}</span><input type="checkbox" className="switch" checked={f.isPrivate} onChange={(e) => setF({ ...f, isPrivate: e.target.checked })} /></label>
      {p.avatarUrl && <label className="row between small"><span>{t("sadm.removeAvatar")}</span><input type="checkbox" checked={f.removeAvatar} onChange={(e) => setF({ ...f, removeAvatar: e.target.checked })} /></label>}
      {p.coverUrl && <label className="row between small"><span>{t("sadm.removeCover")}</span><input type="checkbox" checked={f.removeCover} onChange={(e) => setF({ ...f, removeCover: e.target.checked })} /></label>}
      <button className="btn btn-primary btn-sm" disabled={!changed || !f.displayName.trim()} onClick={save} data-testid="adm-save-profile">{t("common.save")}</button>
    </section>
  );
}

function GrantsCard({ id, d, canEdit, ask, run }: { id: string; d: Overview; canEdit: boolean; ask: Ask; run: Run }) {
  const { t, locale } = useI18n();
  const [perm, setPerm] = useState("");
  const [days, setDays] = useState("30");
  const add = async () => {
    const reason = await ask(t("sadm.grantAdd")); if (!reason) return;
    if (await run(() => api(`/admin/users/${id}/grants`, { body: { permission: perm, days: Number(days) || undefined, reason } }))) setPerm("");
  };
  const revoke = async (g: Grant) => { const reason = await ask(t("sadm.grantRevoke")); if (reason) run(() => api(`/admin/users/${id}/grants/${g.id}`, { method: "DELETE", body: { reason } })); };
  return (
    <section className="card stack-1" data-testid="adm-grants">
      <b>{t("sadm.grants")}</b>
      <p className="xs faint" style={{ margin: 0 }}>{t("sadm.grantsNote")}</p>
      {d.grants.length === 0 ? <div className="small muted">{t("common.empty")}</div> : d.grants.map((g) => (
        <div key={g.id} className="row between small" data-testid="adm-grant" style={{ gap: 8 }}>
          <span><code dir="ltr">{g.permission}</code> <span className={`badge ${g.active ? "badge-success" : ""}`}>{g.active ? t("sadm.active") : g.revokedAt ? t("sadm.revoked") : t("sadm.expired")}</span>
            <span className="xs faint"> {g.expiresAt ? t("sadm.until", { date: fmtDate(g.expiresAt, locale) }) : t("sadm.noExpiry")} · {g.reason}{g.by ? ` · @${g.by.username}` : ""}</span></span>
          {canEdit && g.active && <button className="btn btn-ghost btn-sm" onClick={() => revoke(g)}>{t("sadm.grantRevoke")}</button>}
        </div>))}
      {canEdit && <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <select className="input grow" value={perm} onChange={(e) => setPerm(e.target.value)} data-testid="adm-grant-perm"><option value="">{t("sadm.pickPerm")}</option>{d.grantable.map((p) => <option key={p} value={p}>{p}</option>)}</select>
        <select className="input" style={{ width: 130 }} value={days} onChange={(e) => setDays(e.target.value)} data-testid="adm-grant-days">{["1", "7", "30", "90", "365", "0"].map((x) => <option key={x} value={x}>{x === "0" ? t("sadm.noExpiry") : t("sadm.days", { n: Number(x) })}</option>)}</select>
        <button className="btn btn-primary btn-sm" disabled={!perm} onClick={add} data-testid="adm-grant-add">{t("sadm.grantAdd")}</button>
      </div>}
    </section>
  );
}

function ActivityCard({ d }: { d: Overview }) {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState<"posts" | "comments" | "moderation">("posts");
  return (
    <section className="card stack-1" data-testid="adm-activity">
      <div className="row between"><b>{t("sadm.activity")}</b><span className="xs faint">{t("sadm.reportsAgainst", { n: d.activity.reportsAgainst })} · {t("sadm.reportsBy", { n: d.activity.reportsBy })}</span></div>
      <Tabs value={tab} onChange={setTab} items={[["posts", t("sadm.posts")], ["comments", t("sadm.comments")], ["moderation", t("sadm.moderation")]]} />
      {tab === "posts" && (d.activity.recentPosts.length === 0 ? <div className="small muted">{t("common.empty")}</div> : d.activity.recentPosts.map((p) => (
        <Link key={p.id} to={`/post/${p.id}`} className="row between small" style={{ gap: 8 }}>
          <span className="ellipsis grow" dir="auto">{p.body || `(${p.type})`}</span>
          <span className="xs faint nowrap">{t(`modc.st.${p.status}`)} · ♥ {fmtNum(p.likes, locale)} · 👁 {fmtNum(p.views, locale)} · {fmtDate(p.createdAt, locale)}</span>
        </Link>)))}
      {tab === "comments" && (d.activity.recentComments.length === 0 ? <div className="small muted">{t("common.empty")}</div> : d.activity.recentComments.map((c) => (
        <Link key={c.id} to={`/post/${c.postId}`} className="row between small" style={{ gap: 8 }}>
          <span className="ellipsis grow" dir="auto">{c.body}</span><span className="xs faint nowrap">{t(`modc.st.${c.status}`)} · {fmtDate(c.createdAt, locale)}</span>
        </Link>)))}
      {tab === "moderation" && (d.moderation.length === 0 ? <div className="small muted">{t("common.empty")}</div> : d.moderation.map((m) => (
        <div key={m.id} className="row between small" style={{ gap: 8 }}>
          <span>{t(`safety.action.${m.action}`)}{m.note ? ` — ${m.note}` : ""}{m.reversedAt ? ` · ${t("safety.reversed")}` : ""}</span>
          <span className="xs faint nowrap">{m.appealStatus && m.appealStatus !== "none" ? `${t(`safety.appealStatus.${m.appealStatus}`)} · ` : ""}{fmtDate(m.createdAt, locale)}</span>
        </div>)))}
    </section>
  );
}

function AuditCard({ rows }: { rows: AuditRow[] }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState<number | null>(null);
  return (
    <section className="card stack-1" data-testid="adm-audit">
      <b>{t("sadm.audit")}</b>
      {rows.length === 0 ? <div className="small muted">{t("common.empty")}</div> : <div className="table-wrap"><table className="table small">
        <thead><tr><th>{t("common.date")}</th><th>{t("admin.actor")}</th><th>{t("admin.action")}</th><th>{t("common.reason")}</th><th>{t("sadm.result")}</th></tr></thead>
        <tbody>{rows.map((a) => <>
          <tr key={a.id} onClick={() => setOpen(open === a.id ? null : a.id)} style={{ cursor: "pointer" }}>
            <td className="nowrap">{fmtDate(a.createdAt, locale)}</td><td>{a.actor ? `@${a.actor.username}` : "system"}{a.mine ? <span className="xs faint"> ({t("sadm.byThis")})</span> : null}</td>
            <td dir="ltr">{a.action}</td><td dir="auto">{a.reason ?? "—"}</td><td><span className={`badge ${a.result === "ok" ? "badge-success" : "badge-danger"}`}>{t(`sadm.res.${a.result}`)}</span></td></tr>
          {open === a.id && <tr key={`${a.id}-d`}><td colSpan={5}><pre className="xs" dir="ltr" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{JSON.stringify({ before: a.before, after: a.after }, null, 2)}</pre></td></tr>}
        </>)}</tbody></table></div>}
    </section>
  );
}
