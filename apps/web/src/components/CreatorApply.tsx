/** طلب الانضمام إلى استوديو المبدعين: الشروط الحالية، النموذج الكامل، حالة الطلب والرد على طلب المعلومات */
import { useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { fmtDate, fmtNum } from "../lib/format";
import { Async, Field, useAsync, useToast } from "./ui";
import { Icon } from "./Icon";

type Check = { value: unknown; required: unknown; ok: boolean };
export type Elig = { eligible: boolean; checks: Record<string, Check>; stats: { followers: number; views: number; posts: number; accountAgeDays: number; country: string | null }; autoApprove: boolean; extra: string | null };
type App = { id: string; status: string; category: string; displayName: string; infoRequest: string | null; infoResponse: string | null; decisionReason: string | null; createdAt: string; decidedAt: string | null };
type Membership = { status: string } | null;

const CATEGORIES = ["entertainment", "education", "gaming", "music", "sports", "lifestyle", "tech", "news", "art", "other"];

export function CheckList({ checks }: { checks: Record<string, Check> }) {
  const { t, locale } = useI18n();
  const show = (v: unknown) => (typeof v === "boolean" ? (v ? t("common.yes") : t("common.no")) : Array.isArray(v) ? v.join(", ") : typeof v === "number" || typeof v === "string" ? (typeof v === "number" ? fmtNum(v, locale) : v) : "—");
  return (
    <div className="stack-1" data-testid="creator-checks">
      {Object.entries(checks).map(([k, c]) => (
        <div key={k} className="row between small" data-check={k} data-ok={c.ok}>
          <span className="row" style={{ gap: 6 }}><span style={{ color: c.ok ? "var(--success, #22c55e)" : "var(--danger)" }}><Icon name={c.ok ? "check" : "x"} size={16} /></span>{t(`idn.creator.checks.${k}`)}</span>
          <span className={c.ok ? "" : "muted"}>{typeof c.value === "boolean" ? show(c.value) : `${show(c.value)} / ${show(c.required)}`}</span>
        </div>
      ))}
    </div>
  );
}

export default function CreatorApply({ onChanged }: { onChanged: () => void }) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const st = useAsync(() => api<{ application: App | null; membership: Membership }>("/creator/application"), []);
  const elig = useAsync(() => api<Elig>("/creator/eligibility"), []);
  const [f, setF] = useState({ displayName: user?.displayName ?? "", profileUrl: user ? `https://www.whsto.com/WHSTO.SOCIAL/u/${user.username}` : "", category: "entertainment", activity: "", description: "", terms: false });
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(false);
  const run = async (fn: () => Promise<unknown>, msg?: string) => {
    setBusy(true);
    try { await fn(); if (msg) toast(msg); st.reload(); elig.reload(); onChanged(); } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const submit = () => run(() => api("/creator/apply", { body: { displayName: f.displayName.trim(), profileUrl: f.profileUrl.trim(), category: f.category, activity: f.activity.trim(), description: f.description.trim(), acceptTerms: true } }).then(() => setAgain(false)), t("idn.creator.submitted"));
  const valid = f.displayName.trim() && /^https?:\/\//.test(f.profileUrl.trim()) && f.activity.trim().length >= 10 && f.description.trim().length >= 10 && f.terms;
  return (
    <div className="card stack" data-testid="creator-apply">
      <div className="row" style={{ gap: 12 }}>
        <span style={{ width: 44, height: 44, borderRadius: 14, display: "grid", placeItems: "center", background: "linear-gradient(135deg,#6d28d9,#1e1b4b)", color: "#f5c451" }}><Icon name="star" size={22} /></span>
        <div><h2 className="h3">{t("idn.creator.join")}</h2><p className="small muted">{t("idn.creator.intro")}</p></div>
      </div>
      <Async s={st}>{({ application: a, membership: m }) => {
        if (m?.status === "suspended" || m?.status === "revoked") return <div className="alert alert-error">{t(m.status === "suspended" ? "idn.creator.suspended" : "idn.creator.revoked")}</div>;
        const open = a && ["new", "in_review", "needs_info"].includes(a.status);
        if (a && (open || (!again && a.status !== "withdrawn"))) return (
          <div className="stack-1" data-testid="creator-status">
            <div className="row between"><span className="small muted">{t("idn.creator.statusTitle")}</span><span className={`badge ${a.status === "approved" ? "badge-success" : a.status === "rejected" ? "badge-danger" : a.status === "needs_info" ? "badge-warning" : "badge-purple"}`} data-testid="creator-status-badge">{t(`idn.creator.status.${a.status}`)}</span></div>
            <span className="xs faint">{a.category} · {fmtDate(a.createdAt, locale)}{a.decidedAt ? ` → ${fmtDate(a.decidedAt, locale)}` : ""}</span>
            {a.decisionReason && <p className="small"><b>{t("idn.creator.reason")}:</b> {a.decisionReason}</p>}
            {a.status === "needs_info" && (
              <div className="stack-1">
                <div className="alert alert-info"><b>{t("idn.creator.infoRequested")}:</b> {a.infoRequest}</div>
                <Field label={t("idn.creator.respond")}><textarea className="textarea" maxLength={2000} value={reply} onChange={(e) => setReply(e.target.value)} data-testid="creator-reply" /></Field>
                <button className="btn btn-primary btn-sm" style={{ justifySelf: "start" }} disabled={busy || reply.trim().length < 3} onClick={() => run(() => api(`/creator/application/${a.id}/respond`, { body: { response: reply.trim() } }).then(() => setReply("")))}>{t("idn.creator.respondSend")}</button>
              </div>
            )}
            {open && <button className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} disabled={busy} onClick={() => run(() => api(`/creator/application/${a.id}/withdraw`, { method: "POST" }))}>{t("idn.creator.withdraw")}</button>}
            {a.status === "rejected" && <button className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} onClick={() => setAgain(true)}>{t("idn.creator.applyAgain")}</button>}
          </div>
        );
        return (
          <Async s={elig}>{(e) => (
            <div className="stack">
              <div className="stack-1">
                <b className="small">{t("idn.creator.eligibility")}</b>
                <CheckList checks={e.checks} />
                {e.extra && <div className="small"><b>{t("idn.creator.extra")}:</b> {e.extra}</div>}
                <div className={`alert ${e.eligible ? "alert-success" : "alert-info"}`} data-testid="creator-eligible">{e.eligible ? t("idn.creator.eligible") : t("idn.creator.notEligible")} · <span className="xs">{e.autoApprove ? t("idn.creator.auto") : t("idn.creator.manual")}</span></div>
              </div>
              {e.eligible && (
                <form className="stack" onSubmit={(x) => { x.preventDefault(); if (valid) void submit(); }}>
                  <div className="grid-2">
                    <Field label={t("idn.creator.form.displayName")}><input className="input" maxLength={64} value={f.displayName} onChange={(x) => setF({ ...f, displayName: x.target.value })} /></Field>
                    <Field label={t("idn.creator.form.category")}><select className="input" value={f.category} onChange={(x) => setF({ ...f, category: x.target.value })} data-testid="creator-category">{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
                  </div>
                  <Field label={t("idn.creator.form.profileUrl")}><input className="input" dir="ltr" maxLength={300} value={f.profileUrl} onChange={(x) => setF({ ...f, profileUrl: x.target.value })} /></Field>
                  <div className="row wrap small muted" style={{ gap: 16 }}>
                    <span>{t("idn.creator.stats")}:</span>
                    <span>{t("idn.creator.checks.followers")}: <b>{fmtNum(e.stats.followers, locale)}</b></span>
                    <span>{t("idn.creator.checks.views")}: <b>{fmtNum(e.stats.views, locale)}</b></span>
                    <span>{t("idn.creator.checks.posts")}: <b>{fmtNum(e.stats.posts, locale)}</b></span>
                  </div>
                  <Field label={t("idn.creator.form.activity")}><textarea className="textarea" maxLength={1000} value={f.activity} onChange={(x) => setF({ ...f, activity: x.target.value })} data-testid="creator-activity" /></Field>
                  <Field label={t("idn.creator.form.description")}><textarea className="textarea" maxLength={600} value={f.description} onChange={(x) => setF({ ...f, description: x.target.value })} data-testid="creator-description" /></Field>
                  <label className="checkbox"><input type="checkbox" checked={f.terms} onChange={(x) => setF({ ...f, terms: x.target.checked })} data-testid="creator-terms" /> <span>{t("idn.creator.form.terms")}</span></label>
                  <button className="btn btn-primary" disabled={busy || !valid} data-testid="creator-submit">{t("idn.creator.submit")}</button>
                </form>
              )}
            </div>
          )}</Async>
        );
      }}</Async>
    </div>
  );
}
