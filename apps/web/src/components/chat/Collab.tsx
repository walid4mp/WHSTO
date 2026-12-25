import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { api, ApiError } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { timeAgo } from "../../lib/format";
import { getSocket } from "../../lib/realtime";
import { setUnlock } from "../../lib/chatLock";
import { Empty, ErrorState, Loading, Sheet, useToast } from "../ui";
import { Icon } from "../Icon";

type Member = { id: string; displayName: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Note = any;
type Policy = "all" | "creator" | "admins";

/* ───────────── الملاحظات المشتركة ───────────── */
export function NotesSheet({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<Note[] | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [open, setOpen] = useState<Note | "new" | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [policy, setPolicy] = useState<Policy>("all");
  const [dirty, setDirty] = useState(false);
  const [remote, setRemote] = useState<Note | null>(null);
  const [history, setHistory] = useState<Note[] | null>(null);
  const [busy, setBusy] = useState(false);
  const openRef = useRef<Note | "new" | null>(null);
  const dirtyRef = useRef(false);
  openRef.current = open; dirtyRef.current = dirty;
  const load = () => api<{ items: Note[] }>(`/conversations/${conversationId}/notes`).then((r) => setItems(r.items), setErr);
  useEffect(() => { void load(); }, [conversationId]); // eslint-disable-line react-hooks/exhaustive-deps
  const show = (n: Note | "new") => {
    setOpen(n); setHistory(null); setRemote(null); setDirty(false);
    setTitle(n === "new" ? "" : n.title); setBody(n === "new" ? "" : n.body); setPolicy(n === "new" ? "all" : n.editPolicy);
  };
  // تحديث لحظي: القائمة دائماً، والملاحظة المفتوحة إن لم يكن عندك تعديل غير محفوظ (وإلا تنبيه بتحميل الأحدث)
  useEffect(() => {
    const s = getSocket();
    const onUpd = (n: Note) => {
      if (n.conversationId !== conversationId) return;
      setItems((x) => [n, ...(x ?? []).filter((y) => y.id !== n.id)]);
      const o = openRef.current;
      if (o && o !== "new" && o.id === n.id && n.version > o.version) {
        if (dirtyRef.current) setRemote(n); else { setOpen(n); setTitle(n.title); setBody(n.body); setPolicy(n.editPolicy); }
      }
    };
    const onDel = (p: { id: string; conversationId: string }) => {
      if (p.conversationId !== conversationId) return;
      setItems((x) => (x ?? []).filter((y) => y.id !== p.id));
      const o = openRef.current;
      if (o && o !== "new" && o.id === p.id) setOpen(null);
    };
    s?.on("note:update", onUpd); s?.on("note:deleted", onDel);
    return () => { s?.off("note:update", onUpd); s?.off("note:deleted", onDel); };
  }, [conversationId]);
  const save = async (over?: { title: string; body: string }) => {
    if (!open || busy) return;
    setBusy(true);
    try {
      if (open === "new") {
        const r = await api<{ note: Note }>(`/conversations/${conversationId}/notes`, { body: { title: title.trim(), body, editPolicy: policy } });
        show(r.note);
      } else {
        const r = await api<{ note: Note }>(`/notes/${open.id}`, { method: "PATCH", body: { ...(over ?? { title: title.trim(), body }), ...(open.canManage ? { editPolicy: policy } : {}), baseVersion: open.version } });
        setOpen(r.note); setTitle(r.note.title); setBody(r.note.body); setDirty(false); setRemote(null);
      }
      toast(t(over ? "tools.noteRestored" : "tools.noteSaved"));
    } catch (e) {
      const latest = e instanceof ApiError && e.code === "note_conflict" ? (e.details as { note?: Note } | undefined)?.note : null;
      if (latest) { show(latest); toast(t("tools.noteConflict")); } else toast(errorText(e, t));
    } finally { setBusy(false); }
  };
  const del = async () => {
    if (!open || open === "new" || !window.confirm(t("tools.noteDeleteQ"))) return;
    try { await api(`/notes/${open.id}`, { method: "DELETE" }); setOpen(null); void load(); } catch (e) { toast(errorText(e, t)); }
  };
  const loadHistory = () => { if (open && open !== "new") api<{ items: Note[] }>(`/notes/${open.id}/history`).then((r) => setHistory(r.items), (e) => toast(errorText(e, t))); };
  const ro = open !== null && open !== "new" && !open.canEdit;
  const canPolicy = open === "new" || (open && open.canManage);
  return (
    <Sheet title={t("tools.notes")} onClose={onClose}>
      <div className="stack-1" data-testid="notes-sheet" style={{ gap: 10 }}>
        {!open ? (
          items === null ? (err ? <ErrorState error={err} onRetry={load} /> : <Loading />) : <>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => show("new")} data-testid="note-new"><Icon name="plus" size={16} /> {t("tools.newNote")}</button>
            {!items.length ? <Empty icon="edit" title={t("tools.notesEmpty")} /> : items.map((n) => (
              <button key={n.id} type="button" className="option-card" onClick={() => show(n)} data-testid="note-item">
                <Icon name="edit" size={18} />
                <span className="grow" style={{ minWidth: 0 }}><b className="ellipsis">{n.title}</b>
                  <small className="muted">{t("tools.noteUpdatedBy", { name: n.updatedByUser?.displayName ?? "—", t: timeAgo(n.updatedAt, t) })}{!n.canEdit ? ` · ${t("tools.noteReadOnly")}` : ""}</small></span>
              </button>))}
          </>
        ) : history ? <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHistory(null)}><Icon name="chevron" size={16} /> {t("tools.noteHistory")}</button>
          {history.map((h, i) => (
            <div key={h.id} className="card stack-1" style={{ padding: 10 }} data-testid="note-rev">
              <div className="row between"><b className="small">{t("tools.noteVersion", { n: h.version })} · {h.editor?.displayName ?? "—"}</b><span className="faint xs">{timeAgo(h.createdAt, t)}</span></div>
              <div className="small" style={{ whiteSpace: "pre-wrap" }}>{h.title}{"\n"}{h.body}</div>
              {i > 0 && open !== "new" && open.canEdit && <button type="button" className="btn btn-sm" onClick={() => { setHistory(null); void save({ title: h.title, body: h.body }); }} data-testid="note-restore"><Icon name="refresh" size={14} /> {t("tools.noteRestore")}</button>}
            </div>))}
        </> : <>
          <div className="row between">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(null)} data-testid="note-back"><Icon name="chevron" size={16} /> {t("tools.noteBack")}</button>
            {open !== "new" && <span className="faint xs" data-testid="note-version">{t("tools.noteVersion", { n: open.version })}</span>}
          </div>
          {remote && <div className="notice info row between" data-testid="note-remote"><span className="small">{t("tools.noteRemote", { name: remote.updatedByUser?.displayName ?? "—" })}</span>
            <button type="button" className="btn btn-sm" onClick={() => show(remote)}>{t("tools.noteReload")}</button></div>}
          {ro && <span className="xs muted" data-testid="note-ro"><Icon name="lock" size={12} /> {t("tools.noteReadOnly")}</span>}
          <input className="input" value={title} maxLength={120} disabled={ro} onChange={(e) => { setTitle(e.target.value); setDirty(true); }} placeholder={t("tools.noteTitle")} aria-label={t("tools.noteTitle")} data-testid="note-title" />
          <textarea className="input" rows={8} value={body} maxLength={20000} disabled={ro} onChange={(e) => { setBody(e.target.value); setDirty(true); }} placeholder={t("tools.noteBody")} aria-label={t("tools.noteBody")} data-testid="note-body" />
          {canPolicy && <label className="stack-1"><span className="xs muted">{t("tools.notePolicy")}</span>
            <select className="input" value={policy} onChange={(e) => { setPolicy(e.target.value as Policy); setDirty(true); }} data-testid="note-policy">
              <option value="all">{t("tools.pAll")}</option><option value="creator">{t("tools.pCreator")}</option><option value="admins">{t("tools.pAdmins")}</option>
            </select></label>}
          <div className="row" style={{ flexWrap: "wrap" }}>
            {!ro && <button type="button" className="btn btn-primary btn-sm" disabled={busy || !title.trim() || (open !== "new" && !dirty)} onClick={() => void save()} data-testid="note-save"><Icon name="check" size={16} /> {t("tools.noteSave")}</button>}
            {open !== "new" && <button type="button" className="btn btn-sm" onClick={loadHistory} data-testid="note-history"><Icon name="clock" size={16} /> {t("tools.noteHistory")}</button>}
            {open !== "new" && open.canManage && <button type="button" className="btn btn-sm btn-danger" onClick={() => void del()} data-testid="note-delete"><Icon name="trash" size={16} /> {t("tools.noteDelete")}</button>}
          </div>
        </>}
      </div>
    </Sheet>
  );
}

/* ───────────── المسودة المشتركة الحية ───────────── */
export type DraftStatus = { conversationId: string; active: boolean; startedBy: string | null; joined: string[]; endedBy?: string | null };
type DraftState = { text: string; version: number; writer: string | null; joined: string[]; cursors: Record<string, number> };
const emitAck = <T,>(ev: string, p: unknown) => new Promise<T>((res, rej) => {
  const s = getSocket();
  if (!s?.connected) return rej(new Error("offline"));
  const tm = setTimeout(() => rej(new Error("timeout")), 8000);
  s.emit(ev, p, (r: T) => { clearTimeout(tm); res(r); });
});
export const startDraft = (cid: string, join: boolean) => emitAck<DraftState & { error?: string }>(join ? "draft:join" : "draft:start", { conversationId: cid });

export function DraftBanner({ status, members, me, onOpen }: { status: DraftStatus; members: Member[]; me?: string; onOpen: () => void }) {
  const { t } = useI18n();
  const name = (id: string | null) => (id === me ? t("loc.you") : members.find((m) => m.id === id)?.displayName ?? "—");
  const joined = !!me && status.joined.includes(me);
  return (
    <div className="draft-banner row between" data-testid="draft-banner">
      <span className="small"><Icon name="edit" size={14} /> {t("tools.draftActive", { name: name(status.startedBy) })}</span>
      <button type="button" className="btn btn-sm btn-primary" onClick={onOpen} data-testid="draft-join">{joined ? t("tools.draft") : t("tools.draftJoin")}</button>
    </div>
  );
}

export function DraftSheet({ conversationId, initial, members, me, onClose, onSend }: { conversationId: string; initial: DraftState; members: Member[]; me?: string; onClose: () => void; onSend: (text: string) => Promise<void> }) {
  const { t } = useI18n();
  const toast = useToast();
  const [st, setSt] = useState<DraftState>(initial);
  const [text, setText] = useState(initial.text);
  const box = useRef<HTMLTextAreaElement>(null);
  const ver = useRef(initial.version);
  const sent = useRef(initial.text);
  const inflight = useRef(false);
  const latest = useRef(initial.text);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closed = useRef(false);
  const name = (id: string | null) => (id === me ? t("loc.you") : members.find((m) => m.id === id)?.displayName ?? "—");
  // تعديل واحد في الطريق في كل لحظة؛ ما كُتب أثناءه يُرسل بعده على النسخة الجديدة
  const flush = async () => {
    if (inflight.current || latest.current === sent.current) return;
    inflight.current = true;
    const value = latest.current;
    try {
      const r = await emitAck<{ version?: number; error?: string; state?: DraftState }>("draft:edit", { conversationId, text: value, baseVersion: ver.current, cursor: box.current?.selectionStart ?? value.length });
      if (r.version) { ver.current = r.version; sent.current = value; }
      else if (r.error === "stale" && r.state) { ver.current = r.state.version; sent.current = r.state.text; latest.current = r.state.text; setText(r.state.text); setSt(r.state); toast(t("tools.draftStale")); }
      else if (r.error) toast(t("tools.draftEnded"));
    } catch { /* انقطاع: يعاد عند الاتصال */ } finally { inflight.current = false; }
    if (latest.current !== sent.current) void flush();
  };
  const onChange = (v: string) => {
    setText(v); latest.current = v;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 120);
  };
  useEffect(() => {
    const s = getSocket();
    const onState = (p: DraftState & { conversationId: string }) => {
      if (p.conversationId !== conversationId) return;
      setSt(p);
      // نص الآخرين يظهر فوراً ما لم يكن عندك تعديل لم يُرسل بعد
      if (p.version > ver.current && latest.current === sent.current) { ver.current = p.version; sent.current = p.text; latest.current = p.text; setText(p.text); }
    };
    const onCursor = (p: { conversationId: string; userId: string; cursor: number }) => { if (p.conversationId === conversationId) setSt((x) => ({ ...x, cursors: { ...x.cursors, [p.userId]: p.cursor } })); };
    const onStatus = (p: DraftStatus) => { if (p.conversationId === conversationId && !p.active && !closed.current) { closed.current = true; toast(t("tools.draftEnded")); onClose(); } };
    s?.on("draft:state", onState); s?.on("draft:cursor", onCursor); s?.on("draft:status", onStatus);
    return () => { s?.off("draft:state", onState); s?.off("draft:cursor", onCursor); s?.off("draft:status", onStatus); if (timer.current) clearTimeout(timer.current); };
  }, [conversationId]); // eslint-disable-line react-hooks/exhaustive-deps
  const leave = () => { if (!closed.current) { closed.current = true; getSocket()?.emit("draft:leave", { conversationId }); } onClose(); };
  const end = async () => { closed.current = true; await emitAck("draft:end", { conversationId }).catch(() => {}); onClose(); };
  const send = async () => {
    const v = text.trim();
    if (!v) return;
    try { await onSend(v); await end(); } catch (e) { toast(errorText(e, t)); }
  };
  const caret = () => { const c = box.current?.selectionStart; if (typeof c === "number") getSocket()?.emit("draft:cursor", { conversationId, cursor: c }); };
  const others = Object.entries(st.cursors).filter(([u]) => u !== me);
  // معاينة مواضع مؤشرات الآخرين داخل النص
  const marks = others.map(([u, pos]) => ({ u, pos: Math.min(pos, text.length) })).sort((a, b) => a.pos - b.pos);
  const parts: Array<string | { u: string }> = [];
  let last = 0;
  for (const m of marks) { parts.push(text.slice(last, m.pos), { u: m.u }); last = m.pos; }
  parts.push(text.slice(last));
  return (
    <Sheet title={t("tools.draft")} onClose={leave}>
      <div className="stack-1" data-testid="draft-sheet" style={{ gap: 10 }}>
        <span className="xs muted">{t("tools.draftHint")}</span>
        <textarea ref={box} className="input" rows={6} maxLength={4000} value={text} onChange={(e) => onChange(e.target.value)} onSelect={caret} placeholder={t("tools.draftPh")} aria-label={t("tools.draft")} data-testid="draft-input" />
        <div className="row between xs muted">
          <span data-testid="draft-writer">{st.writer ? t("tools.draftWriter", { name: name(st.writer) }) : ""}</span>
          <span data-testid="draft-joined">{t("tools.draftJoined", { names: st.joined.map(name).join("، ") })}</span>
        </div>
        {marks.length > 0 && <div className="draft-mirror small" aria-hidden data-testid="draft-mirror">{parts.map((p, i) => (typeof p === "string" ? <span key={i}>{p}</span> : <span key={i} className="draft-caret" title={name(p.u)} data-testid="draft-caret"><b>{name(p.u)}</b></span>))}</div>}
        {marks.map((m) => <span key={m.u} className="sr-only">{t("tools.draftCursorAt", { name: name(m.u), n: m.pos })}</span>)}
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary btn-sm" disabled={!text.trim()} onClick={() => void send()} data-testid="draft-send"><Icon name="send" size={16} /> {t("tools.draftSend")}</button>
          <button type="button" className="btn btn-sm btn-danger" onClick={() => void end()} data-testid="draft-end"><Icon name="x" size={16} /> {t("tools.draftEnd")}</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={leave} data-testid="draft-leave">{t("tools.draftLeave")}</button>
        </div>
      </div>
    </Sheet>
  );
}

/* ───────────── قفل المحادثة ───────────── */
export function LockScreen({ conversationId, onUnlocked }: { conversationId: string; onUnlocked: () => void }) {
  const { t } = useI18n();
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr("");
    try {
      const r = await api<{ token: string | null; expiresAt: string | null }>(`/conversations/${conversationId}/unlock`, { body: { pin } });
      if (r.token && r.expiresAt) setUnlock(conversationId, r.token, r.expiresAt);
      setPin(""); onUnlocked();
    } catch (e2) {
      const rem = e2 instanceof ApiError && e2.code === "wrong_pin" ? (e2.details as { remaining?: number } | undefined)?.remaining : undefined;
      setErr(errorText(e2, t) + (rem != null ? ` (${rem})` : ""));
    } finally { setBusy(false); }
  };
  return (
    <form className="lock-screen stack" onSubmit={submit} data-testid="lock-screen">
      <Icon name="lock" size={40} />
      <h2 className="h3">{t("tools.lockedChat")}</h2>
      <p className="muted small">{t("tools.lockedHint")}</p>
      <input className="input" type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} placeholder={t("tools.pinPh")} aria-label={t("tools.pin")} data-testid="lock-pin" autoFocus />
      {err && <span className="small" style={{ color: "var(--danger)" }} role="alert" data-testid="lock-error">{err}</span>}
      <button className="btn btn-primary" disabled={busy || pin.length < 4} data-testid="lock-submit"><Icon name="key" size={16} /> {t("tools.unlock")}</button>
    </form>
  );
}

/** قسم القفل في إعدادات المحادثة: القفل فوري، وإلغاؤه يحتاج الرمز */
export function ChatLockSection({ conversationId, locked, onChange }: { conversationId: string; locked: boolean; onChange: (v: boolean) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [pin, setPin] = useState("");
  const set = async (v: boolean) => {
    try {
      await api(`/conversations/${conversationId}/lock`, { body: v ? { locked: true } : { locked: false, pin } });
      onChange(v); setAsking(false); setPin(""); toast(t(v ? "tools.lockedOn" : "tools.unlockedOn"));
    } catch (e) { toast(e instanceof ApiError && e.code === "chat_lock_not_set" ? t("tools.lockNeedPin") : errorText(e, t)); }
  };
  return (
    <section className="stack-1">
      <b>{t("tools.lockTitle")}</b>
      <span className="xs muted">{t("tools.lockAbout")}</span>
      {!asking ? (
        <button type="button" className="btn btn-sm" onClick={() => (locked ? setAsking(true) : void set(true))} data-testid="chat-lock-toggle" aria-pressed={locked}>
          <Icon name={locked ? "key" : "lock"} size={16} /> {locked ? t("tools.unlockChat") : t("tools.lockChat")}
        </button>
      ) : (
        <div className="row">
          <input className="input grow" type="password" inputMode="numeric" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} placeholder={t("tools.pinPh")} aria-label={t("tools.pin")} data-testid="chat-unlock-pin" />
          <button type="button" className="btn btn-sm btn-primary" disabled={pin.length < 4} onClick={() => void set(false)} data-testid="chat-unlock-confirm">{t("tools.unlockChat")}</button>
        </div>
      )}
    </section>
  );
}

/** رمز القفل في مركز الخصوصية: تعيين، تغيير، وإزالة (بالرمز أو بكلمة مرور الحساب) */
export function ChatLockSettings() {
  const { t } = useI18n();
  const toast = useToast();
  const [st, setSt] = useState<{ enabled: boolean; lockedOutUntil: string | null } | null>(null);
  const [cur, setCur] = useState("");
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [rm, setRm] = useState<"pin" | "password" | null>(null);
  const [secret, setSecret] = useState("");
  const load = () => api<{ enabled: boolean; lockedOutUntil: string | null }>("/me/chat-lock").then(setSt).catch(() => {});
  useEffect(() => { void load(); }, []);
  const digits = (f: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => f(e.target.value.replace(/\D/g, ""));
  const save = async () => {
    if (p1 !== p2) return toast(t("tools.lockMismatch"));
    try { await api("/me/chat-lock", { method: "PUT", body: { pin: p1, ...(st?.enabled ? { currentPin: cur } : {}) } }); setCur(""); setP1(""); setP2(""); toast(t("tools.lockSaved")); void load(); }
    catch (e) { toast(errorText(e, t)); }
  };
  const remove = async () => {
    try { await api("/me/chat-lock", { method: "DELETE", body: rm === "pin" ? { pin: secret } : { password: secret } }); setRm(null); setSecret(""); toast(t("tools.lockRemoved")); void load(); }
    catch (e) { toast(errorText(e, t)); }
  };
  if (!st) return null;
  return (
    <div className="stack-1" data-testid="lock-settings">
      <b>{t("tools.lockTitle")}</b>
      <span className="small" data-testid="lock-status">{st.enabled ? `🔒 ${t("tools.lockOn")}` : t("tools.lockOff")}</span>
      <span className="xs muted">{t("tools.lockAbout")}</span>
      {st.enabled && <input className="input" type="password" inputMode="numeric" maxLength={8} value={cur} onChange={digits(setCur)} placeholder={t("tools.lockCurrent")} aria-label={t("tools.lockCurrent")} data-testid="lock-current" />}
      <input className="input" type="password" inputMode="numeric" maxLength={8} value={p1} onChange={digits(setP1)} placeholder={`${t("tools.lockNew")} (${t("tools.pinPh")})`} aria-label={t("tools.lockNew")} data-testid="lock-new" />
      <input className="input" type="password" inputMode="numeric" maxLength={8} value={p2} onChange={digits(setP2)} placeholder={t("tools.lockConfirm")} aria-label={t("tools.lockConfirm")} data-testid="lock-confirm" />
      <button type="button" className="btn btn-sm btn-primary" disabled={p1.length < 4 || p2.length < 4 || (st.enabled && cur.length < 4)} onClick={() => void save()} data-testid="lock-save">{st.enabled ? t("tools.lockChange") : t("tools.lockSet")}</button>
      {st.enabled && (rm === null ? (
        <div className="row" style={{ flexWrap: "wrap" }}>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRm("pin")} data-testid="lock-remove">{t("tools.lockRemove")}</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRm("password")} data-testid="lock-forgot">{t("tools.lockForgot")}</button>
        </div>
      ) : (
        <div className="row">
          <input className="input grow" type="password" inputMode={rm === "pin" ? "numeric" : "text"} value={secret} onChange={(e) => setSecret(rm === "pin" ? e.target.value.replace(/\D/g, "") : e.target.value)} placeholder={rm === "pin" ? t("tools.pin") : t("tools.password")} aria-label={rm === "pin" ? t("tools.pin") : t("tools.password")} data-testid="lock-remove-secret" />
          <button type="button" className="btn btn-sm btn-danger" disabled={!secret} onClick={() => void remove()} data-testid="lock-remove-confirm">{t("tools.lockRemove")}</button>
        </div>
      ))}
    </div>
  );
}
