import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api, upload } from "../lib/api";
import { errorText } from "../lib/errors";
import { timeAgo } from "../lib/format";
import { getSocket } from "../lib/realtime";
import { Avatar, Empty, ErrorState, Loading, Modal, Tabs, UserLine, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import RtcRoom from "../components/RtcRoom";
import { waitReady } from "../components/Composer";

type Conv = { id: string; type: string; title: string | null; avatarUrl: string | null; unread: number; lastMessage: any; members: any[]; lastMessageAt: string | null };
type Msg = Record<string, any>;
const convName = (c: { type: string; title: string | null; members: any[] }) => c.title || c.members.map((m) => m.displayName).join("، ") || "—";

function NewChat({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const nav = useNavigate();
  const toast = useToast();
  const [q, setQ] = useState("");
  const res = useAsync(() => (q.trim().length >= 2 ? api<{ items: any[] }>("/search/users", { query: { q } }) : Promise.resolve({ items: [] })), [q]);
  const start = async (id: string) => {
    try { const r = await api<{ conversation: { id: string } }>("/conversations", { body: { type: "direct", userIds: [id] } }); onClose(); nav(`/messages/${r.conversation.id}`); }
    catch (e) { toast(errorText(e, t)); }
  };
  return (
    <Modal title={t("messages.newChat")} onClose={onClose}>
      <input className="input" placeholder={t("messages.findUser")} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div className="stack-1" style={{ marginTop: 12 }}>{res.data?.items.map((u) => <button key={u.id} className="chat-item" style={{ background: "none", border: 0, width: "100%", textAlign: "start" }} onClick={() => start(u.id)}><Avatar src={u.avatarUrl} name={u.displayName} /><span className="grow"><b>{u.displayName}</b><div className="muted small">@{u.username}</div></span></button>)}</div>
    </Modal>
  );
}

function Thread({ id, onRead }: { id: string; onRead: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const conv = useAsync(() => api<{ conversation: any }>(`/conversations/${id}`), [id]);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [err, setErr] = useState<unknown>(null);
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  const [call, setCall] = useState<{ url: string; token: string; video: boolean; id: string } | null>(null);
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const lastTyping = useRef(0);

  const load = async (c: string | null) => {
    try {
      const r = await api<{ items: Msg[]; nextCursor: string | null }>(`/conversations/${id}/messages`, { query: { cursor: c ?? undefined } });
      setMsgs((m) => (c ? [...r.items.reverse(), ...m] : r.items.reverse())); setCursor(r.nextCursor); setState("ready");
      if (!c) { api(`/conversations/${id}/read`, { method: "POST" }).then(onRead).catch(() => {}); setTimeout(() => body.current?.scrollTo(0, 1e9), 0); }
    } catch (e) { setErr(e); setState("error"); }
  };
  useEffect(() => { setState("loading"); setMsgs([]); load(null); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const s = getSocket();
    const onMsg = (m: Msg) => { if (m.conversationId !== id) return; setMsgs((x) => (x.some((y) => y.id === m.id) ? x : [...x, { ...m, mine: m.sender?.id === user?.id }])); setTimeout(() => body.current?.scrollTo({ top: 1e9, behavior: "smooth" }), 0); if (m.sender?.id !== user?.id) api(`/conversations/${id}/read`, { method: "POST" }).catch(() => {}); };
    const onTyping = (p: { conversationId: string; typing: boolean }) => { if (p.conversationId === id) { setTyping(p.typing); if (p.typing) setTimeout(() => setTyping(false), 4000); } };
    const onUpd = (m: Msg) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, ...m, mine: y.mine } : y)));
    const onDel = (m: Msg) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null, media: null } : y)));
    s?.on("message:new", onMsg); s?.on("typing", onTyping); s?.on("message:updated", onUpd); s?.on("message:deleted", onDel);
    return () => { s?.off("message:new", onMsg); s?.off("typing", onTyping); s?.off("message:updated", onUpd); s?.off("message:deleted", onDel); };
  }, [id, user?.id]);

  const send = async (extra: Record<string, unknown> = {}) => {
    const clientId = crypto.randomUUID();
    const draft = text;
    setText(""); setReplyTo(null);
    try {
      const r = await api<{ message: Msg }>(`/conversations/${id}/messages`, { body: { body: draft || undefined, clientId, replyToId: replyTo?.id, ...extra } });
      setMsgs((x) => (x.some((y) => y.id === r.message.id) ? x : [...x, r.message]));
      setTimeout(() => body.current?.scrollTo({ top: 1e9, behavior: "smooth" }), 0);
    } catch (e) { setText(draft); toast(errorText(e, t)); }
  };
  const sendFile = async (f?: File) => {
    if (!f) return;
    try { const u = await upload(f, { purpose: "message", private: "true" }); await waitReady(u.media.id); await send({ kind: u.media.kind === "image" ? "image" : u.media.kind === "video" ? "video" : u.media.kind === "audio" ? "audio" : "file", mediaId: u.media.id }); }
    catch (e) { toast(errorText(e, t)); }
  };
  const onType = (v: string) => { setText(v); if (Date.now() - lastTyping.current > 2500) { lastTyping.current = Date.now(); getSocket()?.emit("typing", { conversationId: id, typing: true }); } };
  const startCall = async (video: boolean) => {
    try { const r = await api<{ call: { id: string }; rtc: { url: string; token: string } }>("/calls", { body: { conversationId: id, media: video ? "video" : "voice" } }); setCall({ ...r.rtc, video, id: r.call.id }); }
    catch (e) { toast(errorText(e, t)); }
  };
  const endCall = () => { if (call) api(`/calls/${call.id}/leave`, { method: "POST" }).catch(() => {}); setCall(null); };
  const del = async (m: Msg) => { try { await api(`/messages/${m.id}`, { method: "DELETE", query: { for: "everyone" } }); setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null, media: null } : y))); } catch (e) { toast(errorText(e, t)); } };
  const c = conv.data?.conversation;
  const others = c?.members?.filter((m: any) => m.id !== user?.id) ?? [];
  return (
    <section className="thread">
      <header className="thread-head">
        <Link to="/messages" className="icon-btn" aria-label={t("common.back")}><Icon name="arrow" /></Link>
        {c && <><Avatar src={c.avatarUrl ?? others[0]?.avatarUrl} name={convName({ ...c, members: others })} online={others[0]?.online} /><div className="grow"><div className="bold ellipsis">{convName({ ...c, members: others })}</div><div className="faint xs">{typing ? t("messages.typing") : others[0]?.online ? t("messages.online") : ""}</div></div>
          <button className="icon-btn" onClick={() => startCall(false)} aria-label={t("messages.call")}><Icon name="phone" /></button>
          <button className="icon-btn" onClick={() => startCall(true)} aria-label={t("messages.video")}><Icon name="video" /></button></>}
      </header>
      <div className="thread-body" ref={body}>
        {call && <RtcRoom url={call.url} token={call.token} video={call.video} onLeave={endCall} />}
        {cursor && <button className="btn btn-ghost btn-sm" style={{ alignSelf: "center" }} onClick={() => load(cursor)}>{t("common.loadMore")}</button>}
        {state === "loading" ? <Loading lines={2} /> : state === "error" ? <ErrorState error={err} onRetry={() => load(null)} /> : msgs.length === 0 ? <Empty icon="chat" title={t("messages.emptySub")} /> : msgs.map((m) => (
          <div key={m.id} className={`bubble ${m.mine ? "mine" : "theirs"}`} onDoubleClick={() => setReplyTo(m)}>
            {m.replyTo && <div className="xs" style={{ opacity: .7, borderInlineStart: "2px solid currentColor", paddingInlineStart: 6, marginBottom: 4 }}>{m.replyTo.body ?? "…"}</div>}
            {m.deleted ? <i className="muted">{t("messages.deleted")}</i> : <>
              {m.media?.kind === "image" && <img src={m.media.urls.md ?? m.media.urls.lg} alt="" style={{ borderRadius: 12, maxHeight: 320 }} />}
              {m.media?.kind === "video" && <video src={m.media.urls.mp4} controls style={{ borderRadius: 12, maxHeight: 320 }} />}
              {m.media?.kind === "audio" && <audio src={m.media.urls.m4a ?? Object.values(m.media.urls)[0] as string} controls />}
              {m.media && !["image", "video", "audio"].includes(m.media.kind) && <a href={Object.values(m.media.urls)[0] as string} target="_blank" rel="noopener noreferrer" className="row"><Icon name="download" size={16} /> file</a>}
              {m.sticker && <img src={m.sticker.url} alt="" width={96} height={96} />}
              {m.body && <span dir="auto">{m.body}</span>}
            </>}
            <div className="meta row">{timeAgo(m.createdAt, t)}{m.editedAt && ` · ${t("messages.edited")}`}{m.mine && !m.deleted && <button onClick={() => del(m)} style={{ background: "none", border: 0, color: "inherit", cursor: "pointer", padding: 0, marginInlineStart: 6 }} aria-label={t("common.delete")}>×</button>}</div>
          </div>))}
      </div>
      <div>
        {replyTo && <div className="row between small muted" style={{ padding: "8px 16px", borderTop: "1px solid var(--border)" }}><span className="ellipsis">↩ {replyTo.body ?? "…"}</span><button className="btn btn-sm" onClick={() => setReplyTo(null)}>×</button></div>}
        <div className="composer">
          <input ref={file} type="file" hidden onChange={(e) => sendFile(e.target.files?.[0])} />
          <button className="icon-btn" onClick={() => file.current?.click()} aria-label={t("feed.addMedia")}><Icon name="image" /></button>
          <textarea className="textarea" rows={1} placeholder={t("messages.typeMessage")} value={text} maxLength={4000} onChange={(e) => onType(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && text.trim()) { e.preventDefault(); send(); } }} dir="auto" aria-label={t("messages.typeMessage")} />
          <button className="btn btn-primary" style={{ width: 44, padding: 0 }} disabled={!text.trim()} onClick={() => send()} aria-label={t("common.send")}><Icon name="send" size={18} /></button>
        </div>
      </div>
    </section>
  );
}

export default function Messages() {
  const { id } = useParams();
  const { t } = useI18n();
  const [filter, setFilter] = useState<"inbox" | "requests">("inbox");
  const [newChat, setNewChat] = useState(false);
  const list = useAsync(() => api<{ items: Conv[] }>("/conversations", { query: { filter } }), [filter]);
  useEffect(() => {
    const s = getSocket();
    const h = () => list.reload();
    s?.on("message:new", h); s?.on("conversation:new", h);
    return () => { s?.off("message:new", h); s?.off("conversation:new", h); };
  }, [list.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <main className={`chat ${id ? "has-thread" : ""}`}>
      <aside className="chat-list">
        <div className="row between" style={{ padding: 16 }}><h1 className="h2">{t("messages.title")}</h1><button className="icon-btn" onClick={() => setNewChat(true)} aria-label={t("messages.newChat")}><Icon name="plus" /></button></div>
        <div style={{ padding: "0 16px" }}><Tabs value={filter} onChange={setFilter} items={[["inbox", t("messages.inbox")], ["requests", t("messages.requests")]]} /></div>
        {list.loading && !list.data ? <div style={{ padding: 16 }}><Loading /></div> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data?.items.length ? <Empty icon="chat" title={t("messages.empty")} sub={t("messages.emptySub")} action={<button className="btn btn-primary btn-sm" onClick={() => setNewChat(true)}>{t("messages.newChat")}</button>} /> :
          list.data.items.map((c) => (
            <Link key={c.id} to={`/messages/${c.id}`} className={`chat-item ${c.id === id ? "active" : ""}`}>
              <Avatar src={c.avatarUrl ?? c.members[0]?.avatarUrl} name={convName(c)} online={c.members[0]?.online} size={48} />
              <div className="grow"><div className="row between"><b className="ellipsis">{convName(c)}</b>{c.lastMessageAt && <span className="faint xs">{timeAgo(c.lastMessageAt, t)}</span>}</div>
                <div className="row between"><span className={`small ellipsis ${c.unread ? "" : "muted"}`}>{c.lastMessage?.body ?? (c.lastMessage ? "📎" : "")}</span>{c.unread > 0 && <span className="count" style={{ background: "var(--purple)", borderRadius: 10, padding: "0 6px", fontSize: 11 }}>{c.unread}</span>}</div></div>
            </Link>))}
      </aside>
      {id ? <Thread key={id} id={id} onRead={list.reload} /> : <section className="thread" style={{ display: "grid", placeItems: "center" }}><Empty icon="chat" title={t("messages.pick")} /></section>}
      {newChat && <NewChat onClose={() => setNewChat(false)} />}
    </main>
  );
}
void UserLine;
