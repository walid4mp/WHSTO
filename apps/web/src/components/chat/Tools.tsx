import { useState } from "react";
import { useI18n } from "../../lib/i18n";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { fmtDate } from "../../lib/format";
import { Modal, Sheet, useToast } from "../ui";
import { Icon } from "../Icon";
import { Choice, clock } from "./Ephemeral";

export type Poll = { question: string; options: Array<{ text: string; votes: number; voters?: string[] }>; multiple: boolean; anonymous: boolean; closesAt: string | null; closed: boolean; myVotes: number[]; totalVoters: number };
export type Scheduled = { id: string; conversationId: string; body: string; sendAt: string; status: "pending" | "sending" | "sent" | "failed" | "cancelled"; error: string | null };

/** لوح أدوات المحادثة: زر واحد في شريط الكتابة يفتحه */
type ToolKey = "poll" | "schedule" | "list" | "notes" | "draft";
export function ToolsSheet({ pending, onPick, onClose, draftActive }: { pending: number; onPick: (k: ToolKey) => void; onClose: () => void; draftActive?: boolean }) {
  const { t } = useI18n();
  const card = (k: ToolKey, icon: string, title: string, hint: string) => (
    <button type="button" data-testid={`tool-${k}`} className="option-card" onClick={() => { onClose(); onPick(k); }}>
      <Icon name={icon} size={20} /><span><b>{title}</b><small className="muted">{hint}</small></span>
    </button>
  );
  return (
    <Sheet title={t("tools.title")} onClose={onClose}>
      <div className="stack-1" data-testid="tools-sheet" style={{ gap: 8 }}>
        {card("poll", "poll", t("tools.poll"), t("tools.pollHint"))}
        {card("schedule", "clock", t("tools.schedule"), t("tools.scheduleHint"))}
        {pending > 0 && card("list", "inbox", t("tools.scheduled"), t("tools.pendingN", { n: pending }))}
        {card("notes", "edit", t("tools.notes"), t("tools.notesEmpty"))}
        {card("draft", "users", draftActive ? t("tools.draftJoin") : t("tools.draftStart"), t("tools.draftHint"))}
      </div>
    </Sheet>
  );
}

const DURATIONS: Array<[number, string]> = [[0, "tools.noLimit"], [60, "tools.h1"], [1440, "tools.h24"], [10080, "tools.d7"]];

export function PollSheet({ conversationId, onClose, onSent }: { conversationId: string; onClose: () => void; onSent: (m: any) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState(["", ""]);
  const [multiple, setMultiple] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [dur, setDur] = useState(0);
  const [busy, setBusy] = useState(false);
  const clean = opts.map((o) => o.trim()).filter(Boolean);
  const ok = q.trim() && clean.length >= 2 && new Set(clean.map((o) => o.toLowerCase())).size === clean.length;
  const send = async () => {
    setBusy(true);
    try {
      const r = await api<{ message: any }>(`/conversations/${conversationId}/poll`, { method: "POST", body: { question: q.trim(), options: clean, multiple, anonymous, ...(dur ? { durationMin: dur } : {}), clientId: crypto.randomUUID() } });
      onSent(r.message); onClose();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("tools.poll")} onClose={onClose} footer={<button type="button" className="btn btn-primary" data-testid="poll-create" disabled={!ok || busy} onClick={() => void send()}>{t("tools.create")}</button>}>
      <div className="stack-1" data-testid="poll-sheet" style={{ gap: 12 }}>
        <input className="input" data-testid="poll-question" maxLength={300} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("tools.question")} aria-label={t("tools.question")} autoFocus />
        {opts.map((o, i) => (
          <div key={i} className="row" style={{ gap: 6 }}>
            <input className="input" data-testid="poll-option" maxLength={100} value={o} onChange={(e) => setOpts((x) => x.map((y, j) => (j === i ? e.target.value : y)))} placeholder={t("tools.option", { n: i + 1 })} aria-label={t("tools.option", { n: i + 1 })} style={{ flex: 1 }} />
            {opts.length > 2 && <button type="button" className="icon-btn" aria-label={t("common.delete")} onClick={() => setOpts((x) => x.filter((_, j) => j !== i))}><Icon name="x" size={16} /></button>}
          </div>
        ))}
        {opts.length < 12 && <button type="button" className="btn btn-sm" data-testid="poll-add-option" onClick={() => setOpts((x) => [...x, ""])}><Icon name="plus" size={14} /> {t("tools.addOption")}</button>}
        <label className="row" style={{ gap: 8 }}><input type="checkbox" data-testid="poll-multiple" checked={multiple} onChange={(e) => setMultiple(e.target.checked)} />{t("tools.multiple")}</label>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" data-testid="poll-anonymous" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />{t("tools.anonymous")}</label>
        <Choice testid="poll-duration" label={t("tools.duration")} value={dur} items={DURATIONS.map(([v, k]) => [v, t(k)] as [number, string])} onChange={setDur} />
      </div>
    </Sheet>
  );
}

/** فقاعة الاستطلاع: التصويت بنقرة، والنسب تتحدث لحظياً */
export function PollBubble({ m, mine, now, names, onPoll }: { m: { id: string; poll?: Poll | null }; mine: boolean; now: number; names: (id: string) => string; onPoll: (p: Poll) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [who, setWho] = useState(false);
  const p = m.poll;
  if (!p) return <span className="muted">{t("messages.deleted")}</span>;
  const closed = p.closed || (!!p.closesAt && new Date(p.closesAt).getTime() <= now);
  const max = Math.max(1, ...p.options.map((o) => o.votes));
  const total = p.options.reduce((s, o) => s + o.votes, 0);
  const vote = async (next: number[]) => {
    setBusy(true);
    try { const r = await api<{ poll: Poll }>(`/messages/${m.id}/vote`, { method: "POST", body: { options: next } }); onPoll(r.poll); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const pick = (i: number) => {
    if (closed || busy) return;
    const has = p.myVotes.includes(i);
    void vote(p.multiple ? (has ? p.myVotes.filter((x) => x !== i) : [...p.myVotes, i]) : has ? [] : [i]);
  };
  const close = async () => {
    setConfirm(false);
    try { const r = await api<{ poll: Poll }>(`/messages/${m.id}/poll/close`, { method: "POST" }); onPoll(r.poll); } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <div className="poll" data-testid="poll-bubble" style={{ minWidth: 220, maxWidth: 300 }}>
      <b style={{ display: "flex", gap: 6, alignItems: "center" }}><Icon name="poll" size={16} />{p.question}</b>
      <small className="muted">{[p.multiple && t("tools.multiLabel"), p.anonymous && t("tools.anonLabel"), closed ? t("tools.closed") : p.closesAt ? t("tools.closesIn", { t: clock(new Date(p.closesAt).getTime() - now) }) : null].filter(Boolean).join(" · ")}</small>
      <div className="stack-1" role={p.multiple ? "group" : "radiogroup"} aria-label={p.question} style={{ gap: 6, marginTop: 8 }}>
        {p.options.map((o, i) => {
          const on = p.myVotes.includes(i);
          const pct = total ? Math.round((o.votes / total) * 100) : 0;
          return (
            <button key={i} type="button" data-testid="poll-opt" role={p.multiple ? "checkbox" : "radio"} aria-checked={on} disabled={closed || busy} className={`poll-opt ${on ? "on" : ""}`} onClick={() => pick(i)}>
              <span className="poll-bar" style={{ width: `${(o.votes / max) * 100}%` }} />
              <span className="poll-label"><span>{on ? "✓ " : ""}{o.text}</span><span data-testid="poll-count">{o.votes} · {pct}%</span></span>
            </button>
          );
        })}
      </div>
      <div className="row" style={{ justifyContent: "space-between", marginTop: 6, gap: 8, flexWrap: "wrap" }}>
        <small className="muted" data-testid="poll-total">{t("tools.voters", { n: p.totalVoters })}</small>
        <span className="row" style={{ gap: 6 }}>
          {!p.anonymous && p.totalVoters > 0 && <button type="button" className="btn btn-sm" onClick={() => setWho(true)}>{t("tools.whoVoted")}</button>}
          {mine && !closed && <button type="button" className="btn btn-sm" data-testid="poll-close" onClick={() => setConfirm(true)}>{t("tools.close")}</button>}
        </span>
      </div>
      {confirm && <Modal title={t("tools.close")} onClose={() => setConfirm(false)}>
        <p>{t("tools.closeConfirm")}</p>
        <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}><button className="btn" onClick={() => setConfirm(false)}>{t("common.cancel")}</button><button className="btn btn-primary" data-testid="poll-close-confirm" onClick={() => void close()}>{t("tools.close")}</button></div>
      </Modal>}
      {who && <Modal title={t("tools.whoVoted")} onClose={() => setWho(false)}>
        <div className="stack-1" data-testid="poll-voters">{p.options.map((o, i) => <div key={i}><b className="small">{o.text} ({o.votes})</b><div className="small muted">{(o.voters ?? []).map(names).join("، ") || "—"}</div></div>)}</div>
      </Modal>}
    </div>
  );
}

/** حساب وقت الإرسال من الاختيارات السريعة أو اليوم+الساعة */
function computeWhen(kind: string, day: number, hhmm: string): Date | null {
  const n = new Date();
  if (kind === "m30") return new Date(n.getTime() + 30 * 60_000);
  if (kind === "h1") return new Date(n.getTime() + 3600_000);
  if (kind === "h3") return new Date(n.getTime() + 3 * 3600_000);
  const at = (d: number, h: number, m: number) => { const x = new Date(n); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x; };
  if (kind === "tonight") { const x = at(0, 20, 0); return x.getTime() > n.getTime() + 60_000 ? x : at(1, 20, 0); }
  if (kind === "tomorrow") return at(1, 9, 0);
  const mm = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!mm || +mm[1] > 23 || +mm[2] > 59) return null;
  return at(day, +mm[1], +mm[2]);
}

export function ScheduleSheet({ conversationId, initial, edit, onClose, onSaved }: { conversationId: string; initial?: string; edit?: Scheduled; onClose: () => void; onSaved: (s: Scheduled) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [body, setBody] = useState(edit?.body ?? initial ?? "");
  const [kind, setKind] = useState(edit ? "custom" : "h1");
  const [day, setDay] = useState(0);
  const [hhmm, setHhmm] = useState(() => { const d = edit ? new Date(edit.sendAt) : new Date(Date.now() + 2 * 3600_000); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; });
  const [busy, setBusy] = useState(false);
  const when = computeWhen(kind, day, hhmm);
  const err = !when ? t("tools.invalidTime") : when.getTime() < Date.now() + 60_000 ? t("tools.tooSoon") : null;
  const save = async () => {
    if (!when || err) return;
    setBusy(true);
    try {
      const r = edit
        ? await api<{ item: Scheduled }>(`/scheduled/${edit.id}`, { method: "PATCH", body: { body: body.trim(), sendAt: when.toISOString() } })
        : await api<{ item: Scheduled }>(`/conversations/${conversationId}/scheduled`, { method: "POST", body: { body: body.trim(), sendAt: when.toISOString() } });
      toast(t("tools.saved")); onSaved(r.item); onClose();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={edit ? t("tools.edit") : t("tools.schedule")} onClose={onClose} footer={<button type="button" className="btn btn-primary" data-testid="sched-save" disabled={!body.trim() || !!err || busy} onClick={() => void save()}>{t("tools.scheduleBtn")}</button>}>
      <div className="stack-1" data-testid="sched-sheet" style={{ gap: 12 }}>
        <textarea className="input" data-testid="sched-body" rows={3} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t("tools.message")} aria-label={t("tools.message")} autoFocus />
        <Choice testid="sched-when" label={t("tools.when")} value={kind} items={[["m30", t("tools.m30")], ["h1", t("tools.inH1")], ["h3", t("tools.h3")], ["tonight", t("tools.tonight")], ["tomorrow", t("tools.tomorrow")], ["custom", t("tools.customTime")]]} onChange={setKind} />
        {kind === "custom" && <>
          <Choice testid="sched-day" label="" value={day} items={[[0, t("tools.today")], [1, t("tools.tmrw")], [2, t("tools.after2")]]} onChange={setDay} />
          <input className="input" data-testid="sched-time" inputMode="numeric" value={hhmm} onChange={(e) => setHhmm(e.target.value)} placeholder="20:30" aria-label={t("tools.time")} dir="ltr" />
        </>}
        {err ? <p className="small" role="alert" style={{ color: "var(--danger)" }} data-testid="sched-error">{err}</p>
          : when && <p className="small" data-testid="sched-preview"><Icon name="clock" size={14} /> {t("tools.scheduledFor", { t: fmtDate(when, locale) })}</p>}
        <p className="small muted">{t("tools.delayNote")}</p>
      </div>
    </Sheet>
  );
}

export function ScheduledListSheet({ items, onClose, onChange, onEdit }: { items: Scheduled[]; onClose: () => void; onChange: () => void; onEdit: (s: Scheduled) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [confirm, setConfirm] = useState<Scheduled | null>(null);
  const reason = (c: string | null) => { const k = `errors.${c}`; const v = t(k); return v !== k ? v : t("common.error"); };
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { toast(errorText(e, t)); } onChange(); };
  return (
    <Sheet title={t("tools.scheduled")} onClose={onClose}>
      <div className="stack-1" data-testid="sched-list" style={{ gap: 10 }}>
        {!items.length && <p className="muted">{t("tools.empty")}</p>}
        {items.map((s) => (
          <div key={s.id} className="card stack-1" data-testid="sched-item" style={{ gap: 6, padding: 12 }}>
            <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{s.body}</div>
            <small className={s.status === "failed" ? "" : "muted"} style={s.status === "failed" ? { color: "var(--danger)" } : undefined} data-testid="sched-status">
              {s.status === "failed" ? `${t("tools.failed")}: ${reason(s.error)}` : t("tools.scheduledFor", { t: fmtDate(s.sendAt, locale) })}
            </small>
            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              <button className="btn btn-sm btn-primary" data-testid="sched-send-now" onClick={() => void act(() => api(`/scheduled/${s.id}/send`, { method: "POST" }))}>{t("tools.sendNow")}</button>
              <button className="btn btn-sm" data-testid="sched-edit" onClick={() => { onClose(); onEdit(s); }}>{t("tools.edit")}</button>
              <button className="btn btn-sm btn-danger" data-testid="sched-cancel" onClick={() => setConfirm(s)}>{t("tools.cancel")}</button>
            </div>
          </div>
        ))}
      </div>
      {confirm && <Modal title={t("tools.cancel")} onClose={() => setConfirm(null)}>
        <p>{t("tools.cancelConfirm")}</p>
        <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}><button className="btn" onClick={() => setConfirm(null)}>{t("common.back")}</button><button className="btn btn-danger" data-testid="sched-cancel-confirm" onClick={() => { const s = confirm; setConfirm(null); void act(() => api(`/scheduled/${s.id}`, { method: "DELETE" })); }}>{t("tools.cancel")}</button></div>
      </Modal>}
    </Sheet>
  );
}
