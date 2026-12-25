import { useEffect, useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { timeAgo } from "@whsto/i18n";
import { api, ApiError } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { getSocket } from "../../lib/realtime";
import { setUnlock } from "../../lib/chatLock";
import { confirmAction } from "../../lib/confirm";
import { C, FONT, R, S } from "../../lib/theme";
import { Button, Chip, Empty, ErrorState, Loading, Row, Sheet, Txt, useToast } from "../ui";
import { Icon } from "../Icon";

type Member = { id: string; displayName: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Note = any;
type Policy = "all" | "creator" | "admins";

function useInput() {
  const { rtl } = useI18n();
  return { minHeight: 44, borderRadius: R.md, backgroundColor: C.surface2, color: C.text, paddingHorizontal: S(1.5), paddingVertical: S(1), fontFamily: FONT.regular, textAlign: (rtl ? "right" : "left") as "right" | "left" };
}
const digitsOnly = (v: string) => v.replace(/\D/g, "");

/* ───────────── الملاحظات المشتركة ───────────── */
export function NotesSheet({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const input = useInput();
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
    if (!open || open === "new") return;
    if (!(await confirmAction(t("tools.noteDelete"), t("tools.noteDeleteQ"), t("common.delete"), t("common.cancel")))) return;
    try { await api(`/notes/${open.id}`, { method: "DELETE" }); setOpen(null); void load(); } catch (e) { toast(errorText(e, t)); }
  };
  const loadHistory = () => { if (open && open !== "new") api<{ items: Note[] }>(`/notes/${open.id}/history`).then((r) => setHistory(r.items), (e) => toast(errorText(e, t))); };
  const ro = open !== null && open !== "new" && !open.canEdit;
  const canPolicy = open === "new" || (open && open.canManage);
  return (
    <Sheet title={t("tools.notes")} onClose={onClose}>
      <View testID="notes-sheet" style={{ gap: S(1.25) }}>
        {!open ? (
          items === null ? (err ? <ErrorState error={err} onRetry={load} /> : <Loading />) : <>
            <Button testID="note-new" small icon="plus" title={t("tools.newNote")} onPress={() => show("new")} />
            {!items.length ? <Empty icon="edit" title={t("tools.notesEmpty")} /> : items.map((n) => (
              <Pressable key={n.id} testID="note-item" accessibilityRole="button" onPress={() => show(n)} style={{ flexDirection: "row", alignItems: "center", gap: S(1.25), padding: S(1.25), borderRadius: R.md, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface2 }}>
                <Icon name="edit" size={18} color={C.text} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt variant="bold" numberOfLines={1}>{n.title}</Txt>
                  <Txt variant="faint" numberOfLines={1}>{t("tools.noteUpdatedBy", { name: n.updatedByUser?.displayName ?? "—", t: timeAgo(n.updatedAt, t) })}{!n.canEdit ? ` · ${t("tools.noteReadOnly")}` : ""}</Txt>
                </View>
              </Pressable>))}
          </>
        ) : history ? <>
          <Button small kind="ghost" icon="chevron" title={t("tools.noteHistory")} onPress={() => setHistory(null)} />
          {history.map((h, i) => (
            <View key={h.id} testID="note-rev" style={{ gap: S(0.5), padding: S(1.25), borderRadius: R.md, backgroundColor: C.surface2 }}>
              <Row style={{ justifyContent: "space-between" }}><Txt variant="small">{t("tools.noteVersion", { n: h.version })} · {h.editor?.displayName ?? "—"}</Txt><Txt variant="faint">{timeAgo(h.createdAt, t)}</Txt></Row>
              <Txt variant="small">{h.title}{"\n"}{h.body}</Txt>
              {i > 0 && open !== "new" && open.canEdit && <Button testID="note-restore" small kind="secondary" icon="refresh" title={t("tools.noteRestore")} onPress={() => { setHistory(null); void save({ title: h.title, body: h.body }); }} />}
            </View>))}
        </> : <>
          <Row style={{ justifyContent: "space-between" }}>
            <Button testID="note-back" small kind="ghost" icon="chevron" title={t("tools.noteBack")} onPress={() => setOpen(null)} />
            {open !== "new" && <Txt testID="note-version" variant="faint">{t("tools.noteVersion", { n: open.version })}</Txt>}
          </Row>
          {remote && <Row testID="note-remote" style={{ justifyContent: "space-between", padding: S(1), borderRadius: R.md, backgroundColor: "rgba(124,92,255,0.14)" }}>
            <Txt variant="small" style={{ flex: 1 }}>{t("tools.noteRemote", { name: remote.updatedByUser?.displayName ?? "—" })}</Txt>
            <Button small kind="secondary" title={t("tools.noteReload")} onPress={() => show(remote)} />
          </Row>}
          {ro && <Row gap={0.5} testID="note-ro"><Icon name="lock" size={12} color={C.muted} /><Txt variant="faint">{t("tools.noteReadOnly")}</Txt></Row>}
          <TextInput testID="note-title" editable={!ro} maxLength={120} value={title} onChangeText={(v) => { setTitle(v); setDirty(true); }} placeholder={t("tools.noteTitle")} placeholderTextColor={C.faint} accessibilityLabel={t("tools.noteTitle")} style={[input, ro && { opacity: 0.7 }]} />
          <TextInput testID="note-body" editable={!ro} multiline maxLength={20000} value={body} onChangeText={(v) => { setBody(v); setDirty(true); }} placeholder={t("tools.noteBody")} placeholderTextColor={C.faint} accessibilityLabel={t("tools.noteBody")} style={[input, { minHeight: 140, textAlignVertical: "top" }, ro && { opacity: 0.7 }]} />
          {canPolicy && <View testID="note-policy" style={{ gap: S(0.75) }}>
            <Txt variant="faint">{t("tools.notePolicy")}</Txt>
            <Row gap={0.75} style={{ flexWrap: "wrap" }}>
              {(["all", "creator", "admins"] as const).map((p) => <View key={p} testID={`note-policy-${p}`}><Chip label={t(`tools.p${p[0].toUpperCase()}${p.slice(1)}`)} active={policy === p} onPress={() => { setPolicy(p); setDirty(true); }} /></View>)}
            </Row>
          </View>}
          <Row gap={0.75} style={{ flexWrap: "wrap" }}>
            {!ro && <Button testID="note-save" small icon="check" title={t("tools.noteSave")} disabled={busy || !title.trim() || (open !== "new" && !dirty)} onPress={() => void save()} />}
            {open !== "new" && <Button testID="note-history" small kind="secondary" icon="clock" title={t("tools.noteHistory")} onPress={loadHistory} />}
            {open !== "new" && open.canManage && <Button testID="note-delete" small kind="danger" icon="trash" title={t("tools.noteDelete")} onPress={() => void del()} />}
          </Row>
        </>}
      </View>
    </Sheet>
  );
}

/* ───────────── المسودة المشتركة الحية ───────────── */
export type DraftStatus = { conversationId: string; active: boolean; startedBy: string | null; joined: string[]; endedBy?: string | null };
export type DraftState = { text: string; version: number; writer: string | null; joined: string[]; cursors: Record<string, number> };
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
    <Row testID="draft-banner" style={{ justifyContent: "space-between", paddingHorizontal: S(2), paddingVertical: S(0.75), backgroundColor: "rgba(124,92,255,0.14)", borderBottomWidth: 1, borderBottomColor: C.border }}>
      <Row gap={0.5} style={{ flex: 1 }}><Icon name="edit" size={14} color={C.text} /><Txt variant="small" numberOfLines={1} style={{ flex: 1 }}>{t("tools.draftActive", { name: name(status.startedBy) })}</Txt></Row>
      <Button testID="draft-join" small title={joined ? t("tools.draft") : t("tools.draftJoin")} onPress={onOpen} />
    </Row>
  );
}

export function DraftSheet({ conversationId, initial, members, me, onClose, onSend }: { conversationId: string; initial: DraftState; members: Member[]; me?: string; onClose: () => void; onSend: (text: string) => Promise<void> }) {
  const { t } = useI18n();
  const toast = useToast();
  const input = useInput();
  const [st, setSt] = useState<DraftState>(initial);
  const [text, setText] = useState(initial.text);
  const ver = useRef(initial.version);
  const sent = useRef(initial.text);
  const latest = useRef(initial.text);
  const caretPos = useRef(initial.text.length);
  const inflight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closed = useRef(false);
  const name = (id: string | null) => (id === me ? t("loc.you") : members.find((m) => m.id === id)?.displayName ?? "—");
  const flush = async () => {
    if (inflight.current || latest.current === sent.current) return;
    inflight.current = true;
    const value = latest.current;
    try {
      const r = await emitAck<{ version?: number; error?: string; state?: DraftState }>("draft:edit", { conversationId, text: value, baseVersion: ver.current, cursor: Math.min(caretPos.current, value.length) });
      if (r.version) { ver.current = r.version; sent.current = value; }
      else if (r.error === "stale" && r.state) { ver.current = r.state.version; sent.current = r.state.text; latest.current = r.state.text; setText(r.state.text); setSt(r.state); toast(t("tools.draftStale")); }
      else if (r.error) toast(t("tools.draftEnded"));
    } catch { /* انقطاع */ } finally { inflight.current = false; }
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
  const marks = Object.entries(st.cursors).filter(([u]) => u !== me).map(([u, pos]) => ({ u, pos: Math.min(pos, text.length) })).sort((a, b) => a.pos - b.pos);
  const parts: Array<string | { u: string }> = [];
  let last = 0;
  for (const m of marks) { parts.push(text.slice(last, m.pos), { u: m.u }); last = m.pos; }
  parts.push(text.slice(last));
  return (
    <Sheet title={t("tools.draft")} onClose={leave}>
      <View testID="draft-sheet" style={{ gap: S(1.25) }}>
        <Txt variant="faint">{t("tools.draftHint")}</Txt>
        <TextInput testID="draft-input" multiline maxLength={4000} value={text} onChangeText={onChange}
          onSelectionChange={(e) => { caretPos.current = e.nativeEvent.selection.start; getSocket()?.emit("draft:cursor", { conversationId, cursor: e.nativeEvent.selection.start }); }}
          placeholder={t("tools.draftPh")} placeholderTextColor={C.faint} accessibilityLabel={t("tools.draft")} style={[input, { minHeight: 110, textAlignVertical: "top" }]} />
        <Row style={{ justifyContent: "space-between", gap: S(1) }}>
          <Txt testID="draft-writer" variant="faint" style={{ flex: 1 }}>{st.writer ? t("tools.draftWriter", { name: name(st.writer) }) : ""}</Txt>
          <Txt testID="draft-joined" variant="faint" style={{ flex: 1, textAlign: "right" }}>{t("tools.draftJoined", { names: st.joined.map(name).join("، ") })}</Txt>
        </Row>
        {marks.length > 0 && (
          <Txt testID="draft-mirror" variant="small" style={{ padding: S(1), borderRadius: R.md, backgroundColor: C.surface2, lineHeight: 24 }}>
            {parts.map((p, i) => (typeof p === "string" ? p : <Txt key={i} testID="draft-caret" accessibilityLabel={t("tools.draftCursorAt", { name: name(p.u), n: 0 })} style={{ color: "#1b1300", backgroundColor: C.gold, fontSize: 10 }}>{` ${name(p.u)} `}</Txt>))}
          </Txt>
        )}
        <Row gap={0.75} style={{ flexWrap: "wrap" }}>
          <Button testID="draft-send" small icon="send" title={t("tools.draftSend")} disabled={!text.trim()} onPress={() => void send()} />
          <Button testID="draft-end" small kind="danger" icon="x" title={t("tools.draftEnd")} onPress={() => void end()} />
          <Button testID="draft-leave" small kind="ghost" title={t("tools.draftLeave")} onPress={leave} />
        </Row>
      </View>
    </Sheet>
  );
}

/* ───────────── قفل المحادثة ───────────── */
export function LockScreen({ conversationId, onUnlocked }: { conversationId: string; onUnlocked: () => void }) {
  const { t } = useI18n();
  const input = useInput();
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy || pin.length < 4) return;
    setBusy(true); setErr("");
    try {
      const r = await api<{ token: string | null; expiresAt: string | null }>(`/conversations/${conversationId}/unlock`, { body: { pin } });
      if (r.token && r.expiresAt) setUnlock(conversationId, r.token, r.expiresAt);
      setPin(""); onUnlocked();
    } catch (e) {
      const rem = e instanceof ApiError && e.code === "wrong_pin" ? (e.details as { remaining?: number } | undefined)?.remaining : undefined;
      setErr(errorText(e, t) + (rem != null ? ` (${rem})` : ""));
    } finally { setBusy(false); }
  };
  return (
    <View testID="lock-screen" style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: S(3), gap: S(1.5) }}>
      <Icon name="lock" size={40} color={C.text} />
      <Txt variant="h2">{t("tools.lockedChat")}</Txt>
      <Txt variant="muted" style={{ textAlign: "center" }}>{t("tools.lockedHint")}</Txt>
      <TextInput testID="lock-pin" secureTextEntry keyboardType="number-pad" maxLength={8} value={pin} onChangeText={(v) => setPin(digitsOnly(v))} onSubmitEditing={() => void submit()} placeholder={t("tools.pinPh")} placeholderTextColor={C.faint} accessibilityLabel={t("tools.pin")}
        style={[input, { width: 240, textAlign: "center", fontSize: 20, letterSpacing: 6 }]} />
      {!!err && <Txt testID="lock-error" accessibilityRole="alert" style={{ color: C.danger }}>{err}</Txt>}
      <Button testID="lock-submit" icon="key" title={t("tools.unlock")} loading={busy} disabled={pin.length < 4} onPress={() => void submit()} style={{ width: 240 }} />
    </View>
  );
}

export function ChatLockSection({ conversationId, locked, onChange }: { conversationId: string; locked: boolean; onChange: (v: boolean) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const input = useInput();
  const [asking, setAsking] = useState(false);
  const [pin, setPin] = useState("");
  const set = async (v: boolean) => {
    try {
      await api(`/conversations/${conversationId}/lock`, { body: v ? { locked: true } : { locked: false, pin } });
      onChange(v); setAsking(false); setPin(""); toast(t(v ? "tools.lockedOn" : "tools.unlockedOn"));
    } catch (e) { toast(e instanceof ApiError && e.code === "chat_lock_not_set" ? t("tools.lockNeedPin") : errorText(e, t)); }
  };
  return (
    <View style={{ gap: S(0.75) }}>
      <Txt variant="bold">{t("tools.lockTitle")}</Txt>
      <Txt variant="faint">{t("tools.lockAbout")}</Txt>
      {!asking
        ? <Button testID="chat-lock-toggle" small kind="secondary" icon={locked ? "key" : "lock"} title={locked ? t("tools.unlockChat") : t("tools.lockChat")} onPress={() => (locked ? setAsking(true) : void set(true))} />
        : <Row gap={0.75}>
          <TextInput testID="chat-unlock-pin" secureTextEntry keyboardType="number-pad" maxLength={8} value={pin} onChangeText={(v) => setPin(digitsOnly(v))} placeholder={t("tools.pinPh")} placeholderTextColor={C.faint} accessibilityLabel={t("tools.pin")} style={[input, { flex: 1 }]} />
          <Button testID="chat-unlock-confirm" small title={t("tools.unlockChat")} disabled={pin.length < 4} onPress={() => void set(false)} />
        </Row>}
    </View>
  );
}

export function ChatLockSettings() {
  const { t } = useI18n();
  const toast = useToast();
  const input = useInput();
  const [st, setSt] = useState<{ enabled: boolean; lockedOutUntil: string | null } | null>(null);
  const [cur, setCur] = useState("");
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [rm, setRm] = useState<"pin" | "password" | null>(null);
  const [secret, setSecret] = useState("");
  const load = () => api<{ enabled: boolean; lockedOutUntil: string | null }>("/me/chat-lock").then(setSt).catch(() => {});
  useEffect(() => { void load(); }, []);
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
  const pinField = (testID: string, value: string, set: (v: string) => void, ph: string) => (
    <TextInput testID={testID} secureTextEntry keyboardType="number-pad" maxLength={8} value={value} onChangeText={(v) => set(digitsOnly(v))} placeholder={ph} placeholderTextColor={C.faint} accessibilityLabel={ph} style={input} />
  );
  return (
    <View testID="lock-settings" style={{ gap: S(1) }}>
      <Txt testID="lock-status" variant="small">{st.enabled ? `🔒 ${t("tools.lockOn")}` : t("tools.lockOff")}</Txt>
      <Txt variant="faint">{t("tools.lockAbout")}</Txt>
      {st.enabled && pinField("lock-current", cur, setCur, t("tools.lockCurrent"))}
      {pinField("lock-new", p1, setP1, `${t("tools.lockNew")} (${t("tools.pinPh")})`)}
      {pinField("lock-confirm", p2, setP2, t("tools.lockConfirm"))}
      <Button testID="lock-save" small title={st.enabled ? t("tools.lockChange") : t("tools.lockSet")} disabled={p1.length < 4 || p2.length < 4 || (st.enabled && cur.length < 4)} onPress={() => void save()} />
      {st.enabled && (rm === null ? (
        <Row gap={0.75} style={{ flexWrap: "wrap" }}>
          <Button testID="lock-remove" small kind="ghost" title={t("tools.lockRemove")} onPress={() => setRm("pin")} />
          <Button testID="lock-forgot" small kind="ghost" title={t("tools.lockForgot")} onPress={() => setRm("password")} />
        </Row>
      ) : (
        <Row gap={0.75}>
          <TextInput testID="lock-remove-secret" secureTextEntry keyboardType={rm === "pin" ? "number-pad" : "default"} value={secret} onChangeText={(v) => setSecret(rm === "pin" ? digitsOnly(v) : v)} placeholder={rm === "pin" ? t("tools.pin") : t("tools.password")} placeholderTextColor={C.faint} accessibilityLabel={rm === "pin" ? t("tools.pin") : t("tools.password")} style={[input, { flex: 1 }]} />
          <Button testID="lock-remove-confirm" small kind="danger" title={t("tools.lockRemove")} disabled={!secret} onPress={() => void remove()} />
        </Row>
      ))}
    </View>
  );
}
