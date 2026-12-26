import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useI18n } from "../../lib/i18n";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { timeAgo } from "../../lib/format";
import { getSocket } from "../../lib/realtime";
import { lastPreview } from "../../lib/chat";
import { unlockHeaders } from "../../lib/chatLock";
import { Avatar, Empty, ErrorState, Loading, Sheet, useToast } from "../ui";
import { Icon } from "../Icon";

type Member = { id: string; displayName: string; avatarUrl?: string | null };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type M = any;
export type ThreadInfo = { count: number; lastAt: string; participants: string[] };

/** نص الرسالة في السلسلة أو المحفوظات: النص، وإلا وصف نوعها */
export function msgText(m: M, t: (k: string) => string) {
  if (m.deleted) return t("messages.deleted");
  return lastPreview({ body: m.body, kind: m.kind, voice: m.meta?.voice, durationMs: m.meta?.durationMs, live: m.location?.live }, t) || (m.poll?.question ?? "");
}

/** شريط تحت الرسالة الأصلية: عدد الردود وآخر رد */
export function ThreadChip({ th, onOpen }: { th: ThreadInfo; onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className="thread-chip xs" onClick={onOpen} data-testid="thread-chip">
      <Icon name="chat" size={13} /> <b>{th.count === 1 ? t("tools.oneReply") : t("tools.replies", { n: th.count })}</b>
      <span className="faint">· {t("tools.lastReply", { t: timeAgo(th.lastAt, t) })}</span>
    </button>
  );
}

/** السلسلة: الرسالة الأصلية وردودها، وكتابة رد جديد. تتحدث لحظياً */
export function ThreadSheet({ rootId, conversationId, members, me, onClose, onJump }: { rootId: string; conversationId?: string; members: Member[]; me?: string; onClose: () => void; onJump: (id: string) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [root, setRoot] = useState<M | null>(null);
  const [items, setItems] = useState<M[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [err, setErr] = useState<unknown>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const name = (id: string) => (id === me ? t("loc.you") : members.find((u) => u.id === id)?.displayName ?? "—");
  const scroll = () => setTimeout(() => list.current?.scrollTo({ top: 1e9 }), 0);
  const load = () => {
    setState("loading");
    api<{ root: M; items: M[] }>(`/messages/${rootId}/thread`, { query: { limit: 100 }, headers: unlockHeaders(conversationId) })
      .then((r) => { setRoot(r.root); setItems(r.items); setState("ready"); scroll(); }, (e) => { setErr(e); setState("error"); });
  };
  useEffect(load, [rootId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const s = getSocket();
    const onNew = (m: M) => { if (m.threadRootId === rootId) { setItems((x) => (x.some((y) => y.id === m.id) ? x : [...x, m])); scroll(); } };
    const onDel = (m: M) => setItems((x) => x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null } : y)));
    s?.on("message:new", onNew); s?.on("message:deleted", onDel);
    return () => { s?.off("message:new", onNew); s?.off("message:deleted", onDel); };
  }, [rootId]);
  const send = async () => {
    const body = text.trim();
    if (!body || busy || !root) return;
    setBusy(true);
    try {
      const r = await api<{ message: M }>(`/conversations/${root.conversationId}/messages`, { body: { body, threadRootId: rootId, clientId: `t${Date.now()}${Math.random().toString(36).slice(2, 6)}` } });
      setItems((x) => (x.some((y) => y.id === r.message.id) ? x : [...x, r.message]));
      setText(""); scroll();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const Line = ({ m, isRoot }: { m: M; isRoot?: boolean }) => (
    <div className={`thread-line ${isRoot ? "root" : ""}`} data-testid={isRoot ? "thread-root" : "thread-reply"}>
      <Avatar src={members.find((u) => u.id === m.sender?.id)?.avatarUrl ?? m.sender?.avatarUrl} name={name(m.sender?.id)} size={32} userId={m.sender?.id} open={false} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="row between xs"><b>{name(m.sender?.id)}</b><span className="faint">{timeAgo(m.createdAt, t)}</span></div>
        <div className="small" dir="auto" style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{m.deleted ? <i className="muted">{t("messages.deleted")}</i> : msgText(m, t)}</div>
      </div>
    </div>
  );
  return (
    <Sheet title={t("tools.threadTitle")} onClose={onClose} footer={
      <div className="row" style={{ gap: 8, width: "100%" }}>
        <textarea className="textarea grow" rows={1} value={text} maxLength={4000} placeholder={t("tools.replyPh")} aria-label={t("tools.replyPh")} dir="auto" data-testid="thread-input"
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} />
        <button className="btn btn-primary" onClick={() => void send()} disabled={!text.trim() || busy} aria-label={t("messages.send")} data-testid="thread-send"><Icon name="send" /></button>
      </div>}>
      <div ref={list} className="thread-sheet-body" data-testid="thread-sheet">
        {state === "loading" ? <Loading lines={3} /> : state === "error" ? <ErrorState error={err} onRetry={load} /> : root && <>
          <Line m={root} isRoot />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onJump(rootId); onClose(); }} data-testid="thread-jump"><Icon name="arrow" size={14} /> {t("tools.backToMsg")}</button>
          <div className="faint xs thread-count">{items.length === 1 ? t("tools.oneReply") : t("tools.replies", { n: items.length })}</div>
          {items.length === 0 ? <p className="muted small">{t("tools.threadEmpty")}</p> : items.map((m) => <Line key={m.id} m={m} />)}
        </>}
      </div>
    </Sheet>
  );
}

/** الرسائل المحفوظة: قائمة خاصة بالمستخدم، مع فتح المحادثة وإلغاء الحفظ */
export function SavedMessages() {
  const { t } = useI18n();
  const toast = useToast();
  const nav = useNavigate();
  const [items, setItems] = useState<M[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "more">("loading");
  const [err, setErr] = useState<unknown>(null);
  const load = (c: string | null) => {
    setState(c ? "more" : "loading");
    api<{ items: M[]; nextCursor: string | null }>("/me/saved-messages", { query: { cursor: c ?? undefined } })
      .then((r) => { setItems((x) => (c ? [...x, ...r.items] : r.items)); setCursor(r.nextCursor); setState("ready"); }, (e) => { setErr(e); setState("error"); });
  };
  useEffect(() => load(null), []);
  const unsave = async (m: M) => {
    try { await api(`/messages/${m.id}/bookmark`, { method: "DELETE" }); setItems((x) => x.filter((y) => y.id !== m.id)); toast(t("tools.unbookmarked")); }
    catch (e) { toast(errorText(e, t)); }
  };
  if (state === "loading") return <Loading lines={3} />;
  if (state === "error") return <ErrorState error={err} onRetry={() => load(null)} />;
  if (!items.length) return <Empty icon="bookmark" title={t("tools.savedEmpty")} />;
  return (
    <div className="stack" data-testid="saved-messages">
      {items.map((m) => (
        <div key={m.id} className="card saved-msg" data-testid="saved-msg">
          <div className="row between xs faint"><span className="ellipsis"><b>{m.sender?.displayName}</b>{m.conversation?.title ? ` · ${m.conversation.title}` : ""}</span><span>{timeAgo(m.createdAt, t)}</span></div>
          <div dir="auto" style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{msgText(m, t)}</div>
          {m.media?.kind === "image" && <img src={m.media.urls.sm ?? m.media.urls.md} alt="" style={{ maxHeight: 160, borderRadius: 10, maxWidth: "100%" }} />}
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-sm" onClick={() => nav(`/messages/${m.conversationId}`)} data-testid="saved-open"><Icon name="chat" size={14} /> {t("tools.openChat")}</button>
            <button className="btn btn-sm" onClick={() => void unsave(m)} data-testid="saved-remove"><Icon name="bookmark" size={14} /> {t("tools.unbookmark")}</button>
          </div>
        </div>
      ))}
      {cursor && <button className="btn btn-ghost btn-sm" disabled={state === "more"} onClick={() => load(cursor)}>{t("common.loadMore")}</button>}
    </div>
  );
}
