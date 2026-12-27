import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { fmtDate } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { Async, Field, useAsync, useToast } from "./ui";

type Card = { id: string; username: string; displayName: string; avatarUrl: string | null };
type Muted = Card & { posts: boolean; stories: boolean; since: string };
type Hidden = { postId: string; kind: "hidden" | "not_interested"; at: string; body: string; type: string; author: Card };
type MyReport = { id: string; targetType: string; reason: string; status: "open" | "actioned" | "dismissed"; createdAt: string };

/** قائمة حسابات مع زر تراجع لكل سطر */
function PeopleList<T extends Card>({ testid, title, path, undo, undoLabel, sub }: { testid: string; title: string; path: string; undo: (u: T) => Promise<unknown>; undoLabel: string; sub?: (u: T) => string }) {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: T[] }>(path), [path]);
  const run = async (u: T) => { try { await undo(u); s.reload(); } catch (e) { toast(errorText(e, t)); } };
  return (
    <div className="card stack-1" data-testid={testid}>
      <b>{title}</b>
      <Async s={s}>{(d) => d.items.length === 0 ? <span className="small muted">{t("safety.empty")}</span> : <>{d.items.map((u) => (
        <div key={u.id} className="row between small setting-row">
          <span className="ellipsis">{u.displayName} <span className="faint" dir="ltr">@{u.username}</span>{sub && <span className="faint"> · {sub(u)}</span>}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => run(u)}>{undoLabel}</button>
        </div>))}</>}</Async>
    </div>
  );
}

export function SafetyCenter({ v, save }: { v: { commentsFrom?: string; mentionsFrom?: string }; save: (p: Record<string, unknown>) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const hidden = useAsync(() => api<{ items: Hidden[] }>("/me/hidden-posts"), []);
  const reports = useAsync(() => api<{ items: MyReport[] }>("/me/reports"), []);
  const unhide = async (h: Hidden) => {
    try { await api(`/posts/${h.postId}/${h.kind === "hidden" ? "hide" : "not-interested"}`, { method: "DELETE" }); hidden.reload(); } catch (e) { toast(errorText(e, t)); }
  };
  const scope = (m: Muted) => t(`safety.mutedScope.${m.posts && m.stories ? "both" : m.posts ? "posts" : "stories"}`);
  return (
    <div className="stack" data-testid="safety-center">
      <div className="card stack-1">
        <Field label={t("safety.commentsFrom")}>
          <select className="input" data-testid="comments-from" value={v.commentsFrom ?? "everyone"} onChange={(e) => save({ commentsFrom: e.target.value })}>
            {["everyone", "followers", "following", "friends", "none"].map((k) => <option key={k} value={k}>{t(`safety.cf.${k}`)}</option>)}
          </select>
        </Field>
        <Field label={t("safety.mentionsFrom")}>
          <select className="input" data-testid="mentions-from" value={v.mentionsFrom ?? "everyone"} onChange={(e) => save({ mentionsFrom: e.target.value })}>
            {["everyone", "following", "none"].map((k) => <option key={k} value={k}>{t(`safety.mf.${k}`)}</option>)}
          </select>
        </Field>
        <Link to="/account-status" className="small" style={{ color: "var(--link)" }} data-testid="account-status-link">{t("safety.status.open")}</Link>
      </div>
      <PeopleList<Card> testid="blocked-card" title={t("safety.lists.blocked")} path="/me/blocks" undoLabel={t("acct.unblock")} undo={(u) => api(`/users/${u.id}/block`, { method: "DELETE" })} />
      <PeopleList<Card & { since: string }> testid="restricted-card" title={t("safety.lists.restricted")} path="/me/restricted" undoLabel={t("safety.unrestrict", { name: "" }).trim()} sub={(u) => t("safety.since", { date: fmtDate(u.since, locale) })} undo={(u) => api(`/users/${u.id}/restrict`, { method: "DELETE" })} />
      <PeopleList<Muted> testid="muted-card" title={t("safety.lists.muted")} path="/me/muted" undoLabel={t("safety.unmute")} sub={scope} undo={(u) => api(`/users/${u.id}/mute`, { method: "PUT", body: { posts: false, stories: false } })} />
      <div className="card stack-1" data-testid="hidden-card">
        <b>{t("safety.lists.hidden")}</b>
        <Async s={hidden}>{(d) => d.items.length === 0 ? <span className="small muted">{t("safety.empty")}</span> : <>{d.items.map((h) => (
          <div key={h.postId} className="row between small setting-row">
            <span className="ellipsis"><span className="badge">{t(`safety.hiddenKind.${h.kind}`)}</span> <span dir="ltr" className="faint">@{h.author.username}</span> <span dir="auto">{h.body || "…"}</span></span>
            <span className="row" style={{ gap: 4 }}>
              <Link className="btn btn-ghost btn-sm" to={`/post/${h.postId}`}>{t("safety.view")}</Link>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => unhide(h)}>{t("safety.unhide")}</button>
            </span>
          </div>))}</>}</Async>
      </div>
      <div className="card stack-1" data-testid="my-reports">
        <b>{t("safety.lists.reports")}</b>
        <Async s={reports}>{(d) => d.items.length === 0 ? <span className="small muted">{t("safety.empty")}</span> : <>{d.items.map((r) => (
          <div key={r.id} className="row between small setting-row">
            <span className="ellipsis">{t(`safety.target.${r.targetType}`)} · {t(`report.reasons.${r.reason}`)} · <span className="faint">{fmtDate(r.createdAt, locale)}</span></span>
            <span className={`badge${r.status === "actioned" ? " badge-success" : ""}`}>{t(`safety.reportStatus.${r.status}`)}</span>
          </div>))}</>}</Async>
      </div>
    </div>
  );
}
