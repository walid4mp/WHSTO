import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { fmtDate } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { Async, Avatar, Empty, Field, Modal, Tabs, useAsync, useToast } from "../../components/ui";
import { Head, useReason, type Perm, type UC } from "./shared";

type Snap = { kind?: string; text?: string; title?: string; aspect?: string; username?: string; displayName?: string; avatarUrl?: string | null; bio?: string; media?: number; postId?: string; conversationId?: string };
type Owner = UC & { status: string; strikes?: number; limitedUntil?: string | null; suspendedUntil?: string | null; createdAt?: string; followerCount?: number; postCount?: number };
type Case = { targetType: string; targetId: string; priority: number; reports: number; reporters: number; reasons: string[]; firstAt: string; lastAt: string; ownerId: string | null; snapshot: Snap; status: string; owner: Owner | null };
type Action = { id: string; action: string; note: string | null; reason: string | null; until: string | null; reversedAt: string | null; appealStatus: string; appealText: string | null; createdAt: string; targetType: string | null };
type Detail = {
  targetType: string; targetId: string; current: string; snapshot: Snap; media: Array<{ id: string; kind: string; urls: Record<string, string> }>;
  owner: Owner | null; ownerHistory: Action[];
  reports: Array<{ id: string; reason: string; details: string | null; priority: number; status: string; createdAt: string; reporter: UC | { automated: true } }>;
  log: Array<{ id: number; action: string; after: Record<string, unknown> | null; createdAt: string; actor: UC | null }>;
};
const ACTIONS = ["dismiss", "remove_content", "warn_user", "limit_user", "suspend_user", "ban_user"] as const;
const PRIO_CLS: Record<number, string> = { 3: "badge-danger", 2: "badge-gold", 1: "" };
const link = (type: string, id: string, s: Snap) => type === "post" ? `/post/${id}` : type === "comment" && s.postId ? `/post/${s.postId}` : type === "user" && s.username ? `/u/${s.username}` : type === "live" ? `/live/${id}` : type === "community" ? `/c/${id}` : null;

/** مركز البلاغات: حالات مجمّعة حسب المحتوى، تفاصيل، قرار مسجَّل، واستئنافات */
export default function ModerationAdmin({ can }: { can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState<"open" | "closed" | "appeals">("open");
  const [type, setType] = useState("");
  const [prio, setPrio] = useState("");
  const [open, setOpen] = useState<{ type: string; id: string } | null>(null);
  const list = useAsync(() => tab === "appeals" ? Promise.resolve(null) : api<{ counts: { open: number; urgent: number; appeals: number }; items: Case[] }>("/admin/moderation/cases", { query: { status: tab, targetType: type || undefined, priority: prio || undefined } }), [tab, type, prio]);
  const counts = list.data?.counts;
  return (
    <>
      <Head title={t("modc.title")}>
        {counts && <span className="row small" style={{ gap: 6 }}><span className="badge">{t("modc.open")}: {counts.open}</span><span className="badge badge-danger">{t("modc.urgent")}: {counts.urgent}</span><span className="badge badge-gold">{t("modc.appeals")}: {counts.appeals}</span></span>}
      </Head>
      <Tabs value={tab} onChange={setTab} items={[["open", t("modc.open")], ["closed", t("modc.closed")], ["appeals", t("modc.appeals")]]} />
      {tab === "appeals" ? <Appeals can={can} /> : (<>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
          <select className="input" style={{ maxWidth: 200 }} value={type} onChange={(e) => setType(e.target.value)} data-testid="modc-type">
            <option value="">{t("modc.allTypes")}</option>
            {["user", "post", "comment", "message", "story", "live", "community", "conversation", "channel_message", "game_room", "game_message", "ad"].map((k) => <option key={k} value={k}>{t(`safety.target.${k}`)}</option>)}
          </select>
          <select className="input" style={{ maxWidth: 200 }} value={prio} onChange={(e) => setPrio(e.target.value)} data-testid="modc-prio">
            <option value="">{t("modc.allPriorities")}</option>
            {["3", "2"].map((k) => <option key={k} value={k}>{t(`modc.priority.${k}`)}</option>)}
          </select>
        </div>
        <Async s={list}>{(d) => !d || d.items.length === 0 ? <Empty icon="check" title={t("modc.empty")} /> : (
          <div className="stack-1">{d.items.map((c) => (
            <button key={c.targetType + c.targetId} type="button" className="card stack-1" style={{ textAlign: "start", cursor: "pointer" }} data-testid="modc-case" onClick={() => setOpen({ type: c.targetType, id: c.targetId })}>
              <div className="row between">
                <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <span className={`badge ${PRIO_CLS[c.priority] ?? ""}`}>{t(`modc.priority.${c.priority}`)}</span>
                  <span className="badge">{t(`safety.target.${c.snapshot.kind === "reel" ? "reel" : c.targetType}`)}{c.snapshot.aspect && c.targetType === "user" ? ` · ${t(`safety.aspect.${c.snapshot.aspect}`)}` : ""}</span>
                  <b className="small">{c.reasons.map((r) => t(`report.reasons.${r}`)).join("، ")}</b>
                </span>
                <span className="xs faint">{fmtDate(c.lastAt, locale)}</span>
              </div>
              <span className="small ellipsis" dir="auto">{c.snapshot.text || c.snapshot.title || (c.snapshot.username ? `@${c.snapshot.username}` : "—")}</span>
              <span className="xs muted">{t("modc.reports", { n: c.reports })} · {t("modc.reporters", { n: c.reporters })}{c.owner ? ` · ${t("modc.owner")}: @${c.owner.username}` : ""}{c.snapshot.media ? ` · ${t("modc.media")}: ${c.snapshot.media}` : ""}</span>
            </button>
          ))}</div>
        )}</Async>
      </>)}
      {open && <CaseDetail type={open.type} id={open.id} can={can} onClose={() => setOpen(null)} onDone={() => { setOpen(null); list.reload(); }} />}
    </>
  );
}

function CaseDetail({ type, id, can, onClose, onDone }: { type: string; id: string; can: (p: Perm) => boolean; onClose: () => void; onDone: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<Detail>(`/admin/moderation/cases/${type}/${id}`), [type, id]);
  const [action, setAction] = useState<(typeof ACTIONS)[number]>("dismiss");
  const [note, setNote] = useState("");
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const allowed = (a: string) => a === "remove_content" ? can("content.moderate") : ["limit_user", "suspend_user", "ban_user"].includes(a) ? can("users.ban") : true;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (action === "ban_user" && !window.confirm(t("modc.confirmBan"))) return;
    setBusy(true);
    try {
      const r = await api<{ closed: number }>(`/admin/moderation/cases/${type}/${id}/resolve`, { body: { action, note: note.trim(), ...(action === "limit_user" || action === "suspend_user" ? { days } : {}) } });
      toast(t("modc.done", { n: r.closed })); onDone();
    } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  return (
    <Modal title={t("modc.details")} onClose={onClose}>
      <Async s={s}>{(d) => {
        const open = d.reports.some((r) => r.status === "open");
        const href = link(d.targetType, d.targetId, d.snapshot);
        return (
          <div className="stack" data-testid="modc-detail">
            <div className="card stack-1">
              <div className="row between"><b>{t("modc.snapshot")}</b><span className="badge" data-testid="modc-current">{t("modc.current")}: {t(`modc.st.${d.current}`)}</span></div>
              {d.snapshot.kind === "user" && <div className="row" style={{ gap: 8 }}>{d.snapshot.avatarUrl && <img src={d.snapshot.avatarUrl} alt="" width={56} height={56} style={{ borderRadius: "50%", objectFit: "cover" }} />}<div className="stack-1"><b dir="auto">{d.snapshot.displayName}</b><span dir="ltr" className="small faint">@{d.snapshot.username}</span>{d.snapshot.bio && <span className="small" dir="auto">{d.snapshot.bio}</span>}</div></div>}
              {(d.snapshot.text || d.snapshot.title) && <p dir="auto" style={{ whiteSpace: "pre-wrap", margin: 0 }} data-testid="modc-text">{d.snapshot.title ? <b>{d.snapshot.title} </b> : null}{d.snapshot.text}</p>}
              {d.media.length > 0 && <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>{d.media.map((m) => m.kind === "video"
                ? <video key={m.id} src={m.urls.hls ?? m.urls.mp4 ?? m.urls.original} poster={m.urls.poster} controls preload="none" style={{ width: 180, borderRadius: 8 }} />
                : <img key={m.id} src={m.urls.thumb ?? m.urls.medium ?? m.urls.original} alt="" style={{ width: 120, height: 120, objectFit: "cover", borderRadius: 8 }} />)}</div>}
              {href && <Link to={href} className="small" style={{ color: "var(--link)" }}>↗ {t("safety.view")}</Link>}
            </div>
            {d.owner && <OwnerCard o={d.owner} history={d.ownerHistory} can={can} onChanged={s.reload} />}
            <div className="card stack-1">
              <b>{t("modc.reports", { n: d.reports.length })}</b>
              {d.reports.map((r) => (
                <div key={r.id} className="small setting-row stack-1">
                  <div className="row between"><span><span className={`badge ${PRIO_CLS[r.priority] ?? ""}`}>{t(`modc.priority.${r.priority}`)}</span> {t(`report.reasons.${r.reason}`)}</span><span className="xs faint">{fmtDate(r.createdAt, locale)}</span></div>
                  <span className="xs muted">{t("modc.reporter")}: {"automated" in r.reporter ? t("modc.automated") : `@${r.reporter.username}`} · {t(`safety.reportStatus.${r.status}`)}</span>
                  {r.details && <span dir="auto">{r.details}</span>}
                </div>
              ))}
            </div>
            {open ? (
              <form className="card stack-1" onSubmit={submit} data-testid="modc-decide">
                <b>{t("modc.decide")}</b>
                <div className="chip-row" style={{ marginBottom: 0, flexWrap: "wrap" }}>{ACTIONS.filter(allowed).map((a) => (
                  <button key={a} type="button" className={`chip ${action === a ? "active" : ""}`} aria-pressed={action === a} data-testid={`modc-act-${a}`} onClick={() => setAction(a)}>{t(`modc.act.${a}`)}</button>))}</div>
                {(action === "limit_user" || action === "suspend_user") && <Field label={t("modc.days")}><input className="input" type="number" min={1} max={365} value={days} onChange={(e) => setDays(Math.max(1, Math.min(365, Number(e.target.value) || 1)))} data-testid="modc-days" /></Field>}
                <Field label={t("modc.note")}><textarea className="textarea" required minLength={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} dir="auto" data-testid="modc-note" /></Field>
                <button className={`btn ${action === "ban_user" ? "btn-danger" : "btn-primary"}`} disabled={busy || note.trim().length < 3} data-testid="modc-submit">{t(`modc.act.${action}`)}</button>
              </form>
            ) : <div className="card small muted">{t("modc.handled")}</div>}
            {d.log.length > 0 && <div className="card stack-1">
              <b>{t("modc.log")}</b>
              {d.log.map((l) => <div key={l.id} className="xs setting-row"><b>{l.action}</b> · {l.actor ? `@${l.actor.username}` : "—"} · <span className="faint">{fmtDate(l.createdAt, locale)}</span>{typeof l.after?.note === "string" && <div dir="auto" className="muted">{l.after.note}</div>}</div>)}
            </div>}
          </div>
        );
      }}</Async>
    </Modal>
  );
}

function OwnerCard({ o, history, can, onChanged }: { o: Owner; history: Action[]; can: (p: Perm) => boolean; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const limited = !!o.limitedUntil && new Date(o.limitedUntil) > new Date();
  const toggleLimit = async () => {
    try {
      if (limited) await api(`/admin/users/${o.id}/limit`, { method: "DELETE" });
      else { const reason = await ask(t("modc.limitUser")); if (!reason) return; await api(`/admin/users/${o.id}/limit`, { body: { days: 7, reason } }); }
      onChanged();
    } catch (x) { toast(errorText(x, t)); }
  };
  return (
    <div className="card stack-1" data-testid="modc-owner">
      <b>{t("modc.owner")}</b>
      <div className="row" style={{ gap: 8 }}>
        <Avatar src={o.avatarUrl} name={o.displayName} size={40} />
        <div className="stack-1 grow">
          <Link to={`/admin/users?q=${encodeURIComponent(o.username)}`}><b dir="auto">{o.displayName}</b> <span dir="ltr" className="faint small">@{o.username}</span></Link>
          <span className="xs muted">{t(`modc.st.${o.status}`)}{limited && o.limitedUntil ? ` · ${t("modc.limitedUntil", { date: fmtDate(o.limitedUntil, locale) })}` : ""} · {t("modc.strikes", { n: o.strikes ?? 0 })}</span>
        </div>
        {can("users.ban") && <button type="button" className="btn btn-ghost btn-sm" onClick={toggleLimit} data-testid="modc-limit">{limited ? t("modc.unlimit") : t("modc.limitUser")}</button>}
      </div>
      {history.length > 0 && <>
        <span className="small bold">{t("modc.history")}</span>
        {history.map((h) => <div key={h.id} className="xs setting-row">{t(`safety.action.${h.action}`)}{h.targetType ? ` · ${t(`safety.target.${h.targetType}`)}` : ""} · <span className="faint">{fmtDate(h.createdAt, locale)}</span>{h.reversedAt ? ` · ${t("safety.reversed")}` : ""}{h.appealStatus !== "none" ? ` · ${t(`safety.appealStatus.${h.appealStatus}`)}` : ""}</div>)}
      </>}
      {el}
    </div>
  );
}

function Appeals({ can }: { can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const [status, setStatus] = useState<"pending" | "accepted" | "rejected">("pending");
  const s = useAsync(() => api<{ items: Array<Action & { appealedAt: string; appealNote: string | null; user: Owner }> }>("/admin/moderation/appeals", { query: { status } }), [status]);
  const decide = async (id: string, decision: "accept" | "reject") => {
    const note = await ask(t(decision === "accept" ? "modc.accept" : "modc.reject")); if (!note) return;
    try { await api(`/admin/moderation/appeals/${id}`, { body: { decision, note } }); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  void can;
  return (
    <>
      <Tabs value={status} onChange={setStatus} items={[["pending", t("safety.appealStatus.pending")], ["accepted", t("safety.appealStatus.accepted")], ["rejected", t("safety.appealStatus.rejected")]]} />
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="check" title={t("modc.empty")} /> : (
        <div className="stack-1">{d.items.map((a) => (
          <div key={a.id} className="card stack-1" data-testid="modc-appeal">
            <div className="row between"><b>{t("modc.appealBy", { name: `@${a.user.username}` })}</b><span className="xs faint">{fmtDate(a.appealedAt, locale)}</span></div>
            <span className="small">{t(`safety.action.${a.action}`)}{a.targetType ? ` · ${t(`safety.target.${a.targetType}`)}` : ""} · <span className="faint">{fmtDate(a.createdAt, locale)}</span></span>
            {a.note && <span className="small muted" dir="auto">{t("safety.noteL")}: {a.note}</span>}
            <p className="small" dir="auto" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{a.appealText}</p>
            {a.appealNote && status !== "pending" && <span className="xs muted" dir="auto">{a.appealNote}</span>}
            {status === "pending" && <div className="row" style={{ gap: 6 }}>
              <button className="btn btn-primary btn-sm" data-testid="appeal-accept" onClick={() => decide(a.id, "accept")}>{t("modc.accept")}</button>
              <button className="btn btn-ghost btn-sm" data-testid="appeal-reject" onClick={() => decide(a.id, "reject")}>{t("modc.reject")}</button>
            </div>}
          </div>
        ))}</div>
      )}</Async>
      {el}
    </>
  );
}
