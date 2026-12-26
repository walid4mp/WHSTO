/**
 * لوحة الإدارة — استوديو المبدعين: الطلبات (مراجعة، قبول، رفض، طلب معلومات، ملاحظات)،
 * شروط الأهلية القابلة للتعديل دون برمجة، والأعضاء (تعليق/إلغاء/إعادة تفعيل). كل قرار مسجَّل في التدقيق.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { fmtDate, fmtNum } from "../../lib/format";
import { Async, Empty, Field, Modal, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import { CheckList, type Elig } from "../../components/CreatorApply";
import { Head, useReason, type UC } from "./shared";

const flag = (c: string | null | undefined) => (c ? c.toUpperCase().replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0))) : "");
const badge = (s: string) => (s === "approved" || s === "active" ? "badge-success" : s === "rejected" || s === "revoked" ? "badge-danger" : s === "needs_info" || s === "suspended" ? "badge-warning" : "badge-purple");

export default function CreatorsAdmin() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"applications" | "rules" | "members">("applications");
  return (
    <div className="stack">
      <Head title={t("idn.admin.creators")} />
      <Tabs value={tab} onChange={setTab} items={[["applications", t("idn.admin.applications")], ["rules", t("idn.admin.rules")], ["members", t("idn.admin.members")]]} />
      {tab === "applications" && <Applications />}
      {tab === "rules" && <Rules />}
      {tab === "members" && <Members />}
    </div>
  );
}

type Row = { id: string; status: string; category: string; displayName: string; country: string | null; followerCount: number; viewCount: string; autoDecided: boolean; createdAt: string; decidedAt: string | null; user: UC };
function Applications() {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState("open");
  const s = useAsync(() => api<{ items: Row[]; counts: Record<string, number> }>("/admin/creator/applications", { query: { status } }), [status]);
  const [open, setOpen] = useState<string | null>(null);
  const filters = ["open", "new", "in_review", "needs_info", "approved", "rejected", "all"];
  return (
    <div className="stack" data-testid="admin-creator-apps">
      <div className="row wrap" style={{ gap: 8 }}>
        {filters.map((k) => <button key={k} className={`chip${status === k ? " active" : ""}`} onClick={() => setStatus(k)}>{k === "open" ? t("idn.admin.inReview") : k === "all" ? t("common.all") : t(`idn.creator.status.${k}`)}{s.data?.counts[k] !== undefined && <span className="xs faint"> ({s.data.counts[k]})</span>}</button>)}
      </div>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="star" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("idn.admin.users")}</th><th>{t("idn.creator.form.category")}</th><th>{t("idn.creator.checks.followers")}</th><th>{t("idn.creator.checks.views")}</th><th>{t("common.status")}</th><th>{t("common.date")}</th><th></th></tr></thead>
          <tbody>{d.items.map((r) => (
            <tr key={r.id} data-testid="admin-creator-row">
              <td><UserLine u={r.user} size={32} sub={`${flag(r.country)} ${r.displayName}`} /></td>
              <td className="small">{r.category}</td>
              <td>{fmtNum(r.followerCount, locale)}</td>
              <td>{fmtNum(Number(r.viewCount), locale)}</td>
              <td><span className={`badge ${badge(r.status)}`}>{t(`idn.creator.status.${r.status}`)}</span>{r.autoDecided && <span className="xs faint"> auto</span>}</td>
              <td className="small">{fmtDate(r.createdAt, locale)}</td>
              <td><button className="btn btn-ghost btn-sm" onClick={() => setOpen(r.id)} data-testid="admin-creator-open">{t("idn.admin.profile")}</button></td>
            </tr>
          ))}</tbody></table></div>
      )}</Async>
      {open && <AppDetail id={open} onClose={() => setOpen(null)} onChanged={s.reload} />}
    </div>
  );
}

type Detail = {
  application: { id: string; status: string; category: string; displayName: string; profileUrl: string; activity: string; description: string; country: string | null; followerCount: number; viewCount: number; infoRequest: string | null; infoResponse: string | null; adminNote: string | null; decisionReason: string | null; createdAt: string; eligibility: Elig | null };
  user: { id: string; username: string; displayName: string; avatarUrl: string | null; country: string | null; status: string; followerCount: number; postCount: number; createdAt: string; verifiedType: string | null; contactVerified: boolean };
  current: Elig; posts: Array<{ id: string; type: string; body: string | null; views: number; likes: number; createdAt: string }>;
  history: Array<{ id: string; status: string; createdAt: string; decisionReason: string | null }>;
  membership: { status: string } | null; reports: Array<{ reason: string; status: string; createdAt: string }>;
};
function AppDetail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const reason = useReason();
  const s = useAsync(() => api<Detail>(`/admin/creator/applications/${id}`), [id]);
  const [note, setNote] = useState<string | null>(null);
  const [info, setInfo] = useState("");
  const act = async (body: Record<string, unknown>) => {
    try { await api(`/admin/creator/applications/${id}/decide`, { body }); toast(t("common.saved")); s.reload(); onChanged(); } catch (x) { toast(errorText(x, t)); }
  };
  const decide = async (action: "approve" | "reject") => { const r = await reason.ask(t(action === "approve" ? "idn.admin.approve" : "idn.admin.reject")); if (r) await act({ action, reason: r }); };
  return (
    <Modal title={t("idn.admin.profile")} onClose={onClose}>
      <Async s={s}>{(d) => {
        const a = d.application;
        const open = ["new", "in_review", "needs_info"].includes(a.status);
        return (
          <div className="stack" data-testid="admin-creator-detail">
            <div className="row between wrap" style={{ gap: 8 }}>
              <UserLine u={d.user} sub={`${flag(d.user.country)} · ${t("idn.admin.userSince")} ${fmtDate(d.user.createdAt, locale)}`} />
              <span className={`badge ${badge(a.status)}`} data-testid="admin-creator-status">{t(`idn.creator.status.${a.status}`)}</span>
            </div>
            <div className="row wrap small" style={{ gap: 12 }}>
              <Link to={`/u/${d.user.username}`} target="_blank" className="btn btn-ghost btn-sm">@{d.user.username}</Link>
              <a href={a.profileUrl} target="_blank" rel="noreferrer noopener" className="xs" dir="ltr" style={{ alignSelf: "center" }}>{a.profileUrl}</a>
            </div>
            <div className="grid-2 small">
              <span>{t("idn.creator.form.displayName")}: <b>{a.displayName}</b></span>
              <span>{t("idn.creator.form.category")}: <b>{a.category}</b></span>
              <span>{t("idn.creator.checks.followers")}: <b>{fmtNum(a.followerCount, locale)}</b></span>
              <span>{t("idn.creator.checks.views")}: <b>{fmtNum(Number(a.viewCount), locale)}</b></span>
            </div>
            <div className="stack-1"><b className="small">{t("idn.creator.form.activity")}</b><p className="small" style={{ whiteSpace: "pre-wrap" }}>{a.activity}</p></div>
            <div className="stack-1"><b className="small">{t("idn.creator.form.description")}</b><p className="small" style={{ whiteSpace: "pre-wrap" }}>{a.description}</p></div>
            {a.infoRequest && <div className="alert alert-info small"><b>{t("idn.admin.infoRequest")}:</b> {a.infoRequest}{a.infoResponse && <><br /><b>{t("idn.creator.respond")}:</b> {a.infoResponse}</>}</div>}
            {a.decisionReason && <p className="small"><b>{t("idn.creator.reason")}:</b> {a.decisionReason}</p>}
            <div className="card stack-1"><b className="small">{t("idn.admin.currentChecks")}</b><CheckList checks={d.current.checks} /></div>
            {d.posts.length > 0 && <div className="stack-1"><b className="small">{t("idn.admin.recentPosts")}</b>{d.posts.map((p) => <Link key={p.id} to={`/post/${p.id}`} target="_blank" className="row between xs" style={{ color: "inherit" }}><span className="ellipsis grow">{p.body || p.type}</span><span className="muted">{fmtNum(p.views, locale)} · {fmtNum(p.likes, locale)}</span></Link>)}</div>}
            {d.reports.length > 0 && <div className="stack-1"><b className="small">Reports</b>{d.reports.map((r, i) => <span key={i} className="xs">{r.reason} · {r.status} · {fmtDate(r.createdAt, locale)}</span>)}</div>}
            {d.history.length > 1 && <div className="stack-1"><b className="small">{t("idn.admin.history")}</b>{d.history.map((h) => <span key={h.id} className="xs">{fmtDate(h.createdAt, locale)} · {t(`idn.creator.status.${h.status}`)}{h.decisionReason ? ` — ${h.decisionReason}` : ""}</span>)}</div>}
            <Field label={t("idn.admin.note")}>
              <textarea className="textarea" maxLength={2000} value={note ?? a.adminNote ?? ""} onChange={(e) => setNote(e.target.value)} data-testid="admin-creator-note" />
            </Field>
            {note !== null && <button className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} onClick={async () => { try { await api(`/admin/creator/applications/${id}/note`, { body: { note } }); toast(t("common.saved")); setNote(null); s.reload(); } catch (x) { toast(errorText(x, t)); } }}>{t("common.save")}</button>}
            {open && (
              <div className="stack-1" style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
                <b className="small">{t("idn.admin.decision")}</b>
                <div className="row wrap" style={{ gap: 8 }}>
                  {a.status === "new" && <button className="btn btn-ghost btn-sm" onClick={() => act({ action: "in_review" })} data-testid="admin-creator-review">{t("idn.admin.inReview")}</button>}
                  <button className="btn btn-primary btn-sm" onClick={() => decide("approve")} data-testid="admin-creator-approve">{t("idn.admin.approve")}</button>
                  <button className="btn btn-ghost btn-sm" style={{ color: "var(--danger)" }} onClick={() => decide("reject")} data-testid="admin-creator-reject">{t("idn.admin.reject")}</button>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <input className="input grow" maxLength={1000} placeholder={t("idn.admin.infoRequest")} value={info} onChange={(e) => setInfo(e.target.value)} data-testid="admin-creator-info" />
                  <button className="btn btn-ghost btn-sm" disabled={info.trim().length < 5} onClick={() => act({ action: "needs_info", infoRequest: info.trim() }).then(() => setInfo(""))} data-testid="admin-creator-needs-info">{t("idn.admin.needsInfo")}</button>
                </div>
              </div>
            )}
          </div>
        );
      }}</Async>
      {reason.el}
    </Modal>
  );
}

type R = { autoApprove: boolean; minFollowers: { enabled: boolean; value: number }; minViews: { enabled: boolean; value: number }; minMonthlyViews: { enabled: boolean; value: number }; minAccountAgeDays: { enabled: boolean; value: number }; minPosts: { enabled: boolean; value: number }; minRecentPosts: { enabled: boolean; value: number }; verifiedContact: { enabled: boolean }; goodStanding: { enabled: boolean }; countries: { enabled: boolean; value: string[] }; extra: { enabled: boolean; text: string } };
function Rules() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ rules: R; defaults: R }>("/admin/creator/rules"), []);
  const [r, setR] = useState<R | null>(null);
  const [countries, setCountries] = useState<string | null>(null);
  const v = r ?? s.data?.rules ?? null;
  const save = async () => {
    if (!v) return;
    const list = (countries ?? v.countries.value.join(", ")).split(/[\s,]+/).map((c) => c.trim().toUpperCase()).filter(Boolean);
    try { await api("/admin/creator/rules", { method: "PUT", body: { ...v, countries: { ...v.countries, value: list } } }); toast(t("common.saved")); setR(null); setCountries(null); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const num = (k: "minFollowers" | "minViews" | "minMonthlyViews" | "minAccountAgeDays" | "minPosts" | "minRecentPosts") => (
    <div key={k} className="row between setting-row" style={{ gap: 8 }} data-rule={k}>
      <label className="row" style={{ gap: 8 }}><input type="checkbox" className="switch" checked={v![k].enabled} onChange={(e) => setR({ ...v!, [k]: { ...v![k], enabled: e.target.checked } })} data-testid={`rule-${k}-on`} /> <span>{t(`idn.admin.${k}`)}</span></label>
      <input className="input" type="number" min={0} style={{ width: 140 }} disabled={!v![k].enabled} value={v![k].value} onChange={(e) => setR({ ...v!, [k]: { ...v![k], value: Math.max(0, Math.floor(Number(e.target.value) || 0)) } })} data-testid={`rule-${k}`} />
    </div>
  );
  const flagRow = (k: "verifiedContact" | "goodStanding") => (
    <label key={k} className="row between setting-row"><span>{t(`idn.admin.${k}`)}</span><input type="checkbox" className="switch" checked={v![k].enabled} onChange={(e) => setR({ ...v!, [k]: { enabled: e.target.checked } })} /></label>
  );
  return (
    <Async s={s}>{() => (
      <div className="card stack" data-testid="admin-creator-rules">
        <label className="row between setting-row"><span><b>{t("idn.admin.autoApprove")}</b></span><input type="checkbox" className="switch" checked={v!.autoApprove} onChange={(e) => setR({ ...v!, autoApprove: e.target.checked })} data-testid="rule-auto" /></label>
        {(["minFollowers", "minMonthlyViews", "minViews", "minAccountAgeDays", "minPosts", "minRecentPosts"] as const).map(num)}
        {(["verifiedContact", "goodStanding"] as const).map(flagRow)}
        <div className="stack-1">
          <label className="row" style={{ gap: 8 }}><input type="checkbox" className="switch" checked={v!.countries.enabled} onChange={(e) => setR({ ...v!, countries: { ...v!.countries, enabled: e.target.checked } })} /> <span>{t("idn.admin.countries")}</span></label>
          <input className="input" dir="ltr" placeholder="DZ, MA, SA" disabled={!v!.countries.enabled} value={countries ?? v!.countries.value.join(", ")} onChange={(e) => { setCountries(e.target.value); setR(r ?? v); }} />
        </div>
        <div className="stack-1">
          <label className="row" style={{ gap: 8 }}><input type="checkbox" className="switch" checked={v!.extra.enabled} onChange={(e) => setR({ ...v!, extra: { ...v!.extra, enabled: e.target.checked } })} /> <span>{t("idn.admin.extra")}</span></label>
          <textarea className="textarea" maxLength={500} disabled={!v!.extra.enabled} value={v!.extra.text} onChange={(e) => setR({ ...v!, extra: { ...v!.extra, text: e.target.value } })} />
        </div>
        <button className="btn btn-primary" style={{ justifySelf: "start" }} disabled={!r} onClick={save} data-testid="rules-save">{t("common.save")}</button>
      </div>
    )}</Async>
  );
}

type M = { userId: string; status: string; category: string; createdAt: string; decidedAt: string | null; kycStatus: string; payoutEligible: boolean; user: UC; followerCount: number };
function Members() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const reason = useReason();
  const s = useAsync(() => api<{ items: M[] }>("/admin/creator/members"), []);
  const set = async (m: M, status: "active" | "suspended" | "revoked") => {
    const r = await reason.ask(t(status === "active" ? "idn.admin.reactivate" : status === "suspended" ? "idn.admin.suspend" : "idn.admin.revoke"));
    if (!r) return;
    try { await api(`/admin/creator/members/${m.userId}`, { body: { status, reason: r } }); toast(t("common.saved")); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const payouts = async (m: M, on: boolean) => {
    const r = await reason.ask(t(on ? "idn.admin.payoutConfirm" : "idn.admin.payoutOff"));
    if (!r) return;
    try { await api(`/admin/creators/${m.userId}`, { body: on ? { kycStatus: "verified", payoutEligible: true, reason: r } : { payoutEligible: false, reason: r } }); toast(t("common.saved")); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  return (
    <div className="stack" data-testid="admin-creator-members">
      <GrantCreator onDone={s.reload} />
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="star" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("idn.admin.users")}</th><th>{t("idn.creator.form.category")}</th><th>{t("idn.creator.checks.followers")}</th><th>{t("common.status")}</th><th>{t("idn.admin.payoutState")}</th><th>{t("common.date")}</th><th></th></tr></thead>
          <tbody>{d.items.map((m) => (
            <tr key={m.userId}>
              <td><UserLine u={m.user} size={32} /></td><td className="small">{m.category}</td><td>{fmtNum(m.followerCount, locale)}</td>
              <td><span className={`badge ${badge(m.status)}`}>{m.status}</span></td><td>{m.status === "active" && <button className="btn btn-ghost btn-sm" data-testid="creator-payouts" onClick={() => payouts(m, !m.payoutEligible)}>{t(m.payoutEligible ? "idn.admin.payoutOff" : "idn.admin.payoutOn")}</button>}</td><td className="small">{fmtDate(m.decidedAt ?? m.createdAt, locale)}</td>
              <td className="row" style={{ gap: 4 }}>
                {m.status !== "active" && <button className="btn btn-ghost btn-sm" onClick={() => set(m, "active")}>{t("idn.admin.reactivate")}</button>}
                {m.status === "active" && <button className="btn btn-ghost btn-sm" onClick={() => set(m, "suspended")}>{t("idn.admin.suspend")}</button>}
                {m.status !== "revoked" && <button className="btn btn-ghost btn-sm" style={{ color: "var(--danger)" }} onClick={() => set(m, "revoked")}>{t("idn.admin.revoke")}</button>}
              </td>
            </tr>
          ))}</tbody></table></div>
      )}</Async>
      {reason.el}
    </div>
  );
}

/** تعيين مبدع مباشرة بتجاوز الشروط (السبب إلزامي ويُسجَّل في التدقيق) */
function GrantCreator({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [f, setF] = useState({ username: "", reason: "" });
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api("/admin/creator/grant", { body: { username: f.username.trim(), reason: f.reason.trim() } }); toast(t("common.saved")); setF({ username: "", reason: "" }); onDone(); } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  return (
    <form className="card stack-1" onSubmit={submit} data-testid="creator-grant">
      <b>{t("idn.admin.grant")}</b><span className="xs muted">{t("idn.admin.grantHint")}</span>
      <div className="row wrap" style={{ gap: 8 }}>
        <input className="input" dir="ltr" style={{ flex: "1 1 160px" }} required maxLength={64} placeholder={`@${t("idn.admin.username")}`} aria-label={t("idn.admin.username")} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} data-testid="grant-username" />
        <input className="input" style={{ flex: "2 1 220px" }} required minLength={3} maxLength={500} placeholder={t("idn.creator.reason")} aria-label={t("idn.creator.reason")} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} data-testid="grant-reason" />
        <button className="btn btn-primary" disabled={busy} data-testid="grant-submit">{t("idn.admin.grant")}</button>
      </div>
    </form>
  );
}
