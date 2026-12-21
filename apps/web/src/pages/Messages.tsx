import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { timeAgo } from "../lib/format";
import { getSocket } from "../lib/realtime";
import { Avatar, Empty, ErrorState, Loading, Modal, Tabs, UserLine, Verified, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { useCalls } from "../components/Calls";
import { stagger, useFx, type GiftEvent } from "../components/motion";
import GiftPicker from "../components/Gifts";
import { giftAsset } from "../lib/svga";
import { useLocalized } from "../lib/i18n";
import { checkFile, isCancelled, uploadReady } from "../lib/uploads";
import { convName, lastPreview, type Conv } from "../lib/chat";
import { StoryThumb } from "../components/stories/Highlights";
import { StoryViewer, type StoryAuthor } from "../components/stories/StoryViewer";
import type { StoryData } from "../components/stories/StoryCanvas";

type Msg = Record<string, any>;

/** رسالة هدية داخل المحادثة؛ النقر يعيد تشغيل التأثير */
function giftEventOf(m: Msg, members: Array<{ id: string; displayName: string; avatarUrl?: string | null }>, replay = false): GiftEvent | null {
  const meta = m.meta;
  if (!meta?.gift) return null;
  const receiver = members.find((u) => u.id === meta.receiverId);
  return { id: replay ? `replay:${crypto.randomUUID()}` : String(meta.giftTxId ?? m.id), gift: meta.gift, quantity: Number(meta.quantity ?? 1), coins: Number(meta.coins ?? 0), sender: m.sender, receiver: receiver ? { id: receiver.id, displayName: receiver.displayName, avatarUrl: receiver.avatarUrl } : undefined, receiverId: meta.receiverId };
}
function GiftBubble({ m, members, onReplay }: { m: Msg; members: Array<{ id: string; displayName: string }>; onReplay: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const g = m.meta?.gift;
  if (!g) return <span>{t("messages.preview.gift")}</span>;
  const to = members.find((u) => u.id === m.meta.receiverId)?.displayName;
  return (
    <button type="button" className={`gift-msg r-${g.rarity ?? "common"}`} onClick={onReplay} title={t("gifts.replay")} data-testid="gift-msg">
      <img src={giftAsset(g.iconUrl) ?? ""} alt="" width={64} height={64} />
      <span className="stack-1" style={{ gap: 2 }}>
        <b dir="auto">{L(g.name)} ×{Number(m.meta.quantity ?? 1)}</b>
        {to && <span className="xs" dir="auto">{t("gifts.to", { name: to })}</span>}
        <span className="xs row"><Icon name="play" size={12} /> {t("gifts.replay")}</span>
      </span>
    </button>
  );
}

/** منشور مُشارك داخل المحادثة: معاينة (صورة، صاحب المنشور، الوصف) تفتح المنشور الأصلي؛ وما لم يعد متاحاً يظهر كذلك */
/** قصة مُشارَكة أو ردّ على قصة: معاينة صغيرة تفتح القصة إن كانت ما تزال متاحة لك */
function SharedStoryCard({ st, reply }: { st: Record<string, any> | null | undefined; reply?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [open, setOpen] = useState<null | { story: StoryData; author: StoryAuthor }>(null);
  if (!st || st.unavailable) return <div className="shared-post unavailable" data-testid="shared-story"><Icon name="clock" size={18} /><span>{t("stories.unavailable")}</span></div>;
  const a = st.author;
  const show = async () => {
    try { const r = await api<{ story: StoryData; author: StoryAuthor }>(`/stories/${st.id}`); setOpen(r); } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <>
      <button type="button" className="shared-story" onClick={show} data-testid="shared-story" aria-label={`${reply ? t("stories.repliedToStory") : t("stories.sharedStory")}: ${a?.displayName ?? ""}`}>
        <StoryThumb story={st as StoryData} size={64} />
        <span className="stack" style={{ gap: 2, minWidth: 0, textAlign: "start" }}>
          <span className="xs faint">{reply ? t("stories.repliedToStory") : t("stories.sharedStory")}</span>
          {a && <span className="row" style={{ gap: 4 }}><Avatar src={a.avatarUrl} name={a.displayName} size={20} /><b className="ellipsis small">{a.displayName}</b></span>}
        </span>
      </button>
      {open && <StoryViewer groups={[{ author: open.author, stories: [open.story], isSelf: false }]} start={0} startStory={0} onClose={() => setOpen(null)} />}
    </>
  );
}

function SharedPostCard({ p }: { p: Record<string, any> | null | undefined }) {
  const { t } = useI18n();
  if (!p || p.unavailable) return <div className="shared-post unavailable" data-testid="shared-post"><Icon name="eye" size={18} /><span>{t("share.unavailable")}</span></div>;
  const m = p.media?.[0];
  const thumb: string | undefined = m ? m.urls.poster ?? m.urls.md ?? m.urls.sm ?? m.urls.lg : undefined;
  const a = p.author;
  return (
    <Link to={`/post/${p.id}`} className="shared-post" data-testid="shared-post" aria-label={`${t("share.sharedPost")}: ${a?.displayName ?? ""}`}>
      <span className="row" style={{ gap: 6, padding: 8 }}><Avatar src={a?.avatarUrl} name={a?.displayName} size={28} /><b className="ellipsis">{a?.displayName}</b><Verified type={a?.verifiedType} /></span>
      {thumb && (
        <span className={`shared-thumb${m?.kind === "video" ? " video" : ""}`}>
          <img src={thumb} alt="" loading="lazy" />
          {m?.kind === "video" && <span className="shared-play" aria-hidden="true"><Icon name="play" size={22} fill /></span>}
          {(p.mediaCount ?? 0) > 1 && <span className="shared-multi" aria-hidden="true"><Icon name="layers" size={16} /></span>}
        </span>
      )}
      {p.body && <span className="clamp-3 small" style={{ padding: "8px 8px 0" }} dir="auto">{p.body}</span>}
      <span className="row xs shared-open"><Icon name="share" size={14} />{t("share.open")}</span>
    </Link>
  );
}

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
  const calls = useCalls();
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const lastTyping = useRef(0);
  const fx = useFx();
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftTo, setGiftTo] = useState<{ id: string; displayName: string } | null>(null);
  const membersRef = useRef<any[]>([]);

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
    const onMsg = (m: Msg) => { if (m.conversationId !== id) return; if (m.kind === "gift") { const ev = giftEventOf(m, membersRef.current); if (ev) fx.play(ev); } setMsgs((x) => (x.some((y) => y.id === m.id) ? x : [...x, { ...m, mine: m.sender?.id === user?.id }])); setTimeout(() => body.current?.scrollTo({ top: 1e9, behavior: "smooth" }), 0); if (m.sender?.id !== user?.id) api(`/conversations/${id}/read`, { method: "POST" }).catch(() => {}); };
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
  // ملف قيد الإرسال: نسبة التقدم، الإلغاء، وإعادة المحاولة بالملف نفسه
  const [upl, setUpl] = useState<{ file: File; p: number; state: "uploading" | "processing" | "error"; error?: unknown } | null>(null);
  const uplCtl = useRef<AbortController | null>(null);
  const sendFile = async (f?: File) => {
    if (!f) return;
    const bad = await checkFile(f, "message");
    if (bad) { toast(errorText(bad, t)); return; }
    uplCtl.current?.abort();
    const c = new AbortController();
    uplCtl.current = c;
    setUpl({ file: f, p: 0, state: "uploading" });
    try {
      const m = await uploadReady(f, { purpose: "message", private: "true" }, { signal: c.signal, onProgress: (p) => setUpl((u) => (u ? { ...u, p, state: p >= 1 ? "processing" : "uploading" } : u)) });
      await send({ kind: m.kind === "image" ? "image" : m.kind === "video" ? "video" : m.kind === "audio" ? "audio" : "file", mediaId: m.id });
      setUpl(null);
    } catch (e) {
      if (isCancelled(e)) { setUpl(null); return; }
      setUpl({ file: f, p: 0, state: "error", error: e });
      toast(errorText(e, t));
    }
  };
  const onType = (v: string) => { setText(v); if (Date.now() - lastTyping.current > 2500) { lastTyping.current = Date.now(); getSocket()?.emit("typing", { conversationId: id, typing: true }); } };
  const startCall = (video: boolean) => calls.start(id, video ? "video" : "voice");
  const del = async (m: Msg) => { try { await api(`/messages/${m.id}`, { method: "DELETE", query: { for: "everyone" } }); setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null, media: null } : y))); } catch (e) { toast(errorText(e, t)); } };
  const c = conv.data?.conversation;
  const others = c?.members?.filter((m: any) => m.id !== user?.id) ?? [];
  membersRef.current = c?.members ?? [];
  const openGift = () => { if (others.length === 1) setGiftTo(others[0]); else setGiftOpen(true); };
  return (
    <section className="thread">
      <header className="thread-head">
        <Link to="/messages" className="icon-btn" aria-label={t("common.back")}><Icon name="arrow" /></Link>
        {c && <><Avatar src={c.avatarUrl ?? others[0]?.avatarUrl} name={convName({ ...c, members: others })} online={others[0]?.online} /><div className="grow"><div className="bold ellipsis">{convName({ ...c, members: others })}</div><div className="faint xs">{typing ? t("messages.typing") : others[0]?.online ? t("messages.online") : ""}</div></div>
          <button className="icon-btn" onClick={() => startCall(false)} aria-label={t("messages.call")}><Icon name="phone" /></button>
          <button className="icon-btn" onClick={() => startCall(true)} aria-label={t("messages.video")}><Icon name="video" /></button></>}
      </header>
      <div className="thread-body" ref={body}>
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
              {m.kind === "post_share" && <SharedPostCard p={m.post} />}
              {(m.kind === "story_share" || m.kind === "story_reply") && <SharedStoryCard st={m.story} reply={m.kind === "story_reply"} />}
              {m.kind === "gift" && <GiftBubble m={m} members={c?.members ?? []} onReplay={() => { const ev = giftEventOf(m, c?.members ?? [], true); if (ev) fx.play(ev); }} />}
              {m.body && m.kind !== "gift" && <span dir="auto">{m.body}</span>}
            </>}
            <div className="meta row">{timeAgo(m.createdAt, t)}{m.editedAt && ` · ${t("messages.edited")}`}{m.mine && !m.deleted && <button onClick={() => del(m)} style={{ background: "none", border: 0, color: "inherit", cursor: "pointer", padding: 0, marginInlineStart: 6 }} aria-label={t("common.delete")}>×</button>}</div>
          </div>))}
      </div>
      <div>
        {replyTo && <div className="row between small muted" style={{ padding: "8px 16px", borderTop: "1px solid var(--border)" }}><span className="ellipsis">↩ {replyTo.body ?? "…"}</span><button className="btn btn-sm" onClick={() => setReplyTo(null)}>×</button></div>}
        {upl && (
          <div className="row small" role="status" style={{ padding: "8px 16px", borderTop: "1px solid var(--border)", gap: 10 }}>
            <Icon name={upl.file.type.startsWith("video/") ? "video" : upl.file.type.startsWith("image/") ? "image" : "file"} size={18} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="ellipsis" style={{ color: upl.state === "error" ? "var(--danger)" : undefined }}>
                {upl.state === "uploading" ? t("upload.uploading", { p: Math.round(upl.p * 100) }) : upl.state === "processing" ? t("upload.processing") : errorText(upl.error, t)}
              </div>
              {upl.state !== "error" && <div style={{ height: 3, borderRadius: 2, background: "var(--surface-2)", marginTop: 4 }}><div style={{ height: 3, borderRadius: 2, width: `${upl.state === "processing" ? 100 : Math.max(4, Math.round(upl.p * 100))}%`, background: upl.state === "processing" ? "var(--gold)" : "var(--purple)" }} /></div>}
            </div>
            {upl.state === "error" && <button className="btn btn-sm" onClick={() => sendFile(upl.file)}><Icon name="refresh" size={14} /> {t("upload.retry")}</button>}
            <button className="btn btn-sm" onClick={() => { uplCtl.current?.abort(); setUpl(null); }} aria-label={upl.state === "error" ? t("common.delete") : t("upload.cancel")}>×</button>
          </div>
        )}
        <div className="composer">
          <input ref={file} type="file" hidden onChange={(e) => { void sendFile(e.target.files?.[0]); e.target.value = ""; }} />
          <button className="icon-btn" onClick={() => file.current?.click()} disabled={!!upl && upl.state !== "error"} aria-label={t("feed.addMedia")}><Icon name="image" /></button>
          {others.length > 0 && <button className="icon-btn" onClick={openGift} aria-label={t("gifts.send")} title={t("gifts.send")} data-testid="chat-gift"><Icon name="gift" /></button>}
          <textarea className="textarea" rows={1} placeholder={t("messages.typeMessage")} value={text} maxLength={4000} onChange={(e) => onType(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && text.trim()) { e.preventDefault(); send(); } }} dir="auto" aria-label={t("messages.typeMessage")} />
          <button className="btn btn-primary" style={{ width: 44, padding: 0 }} disabled={!text.trim()} onClick={() => send()} aria-label={t("common.send")}><Icon name="send" size={18} /></button>
        </div>
      </div>
      {giftOpen && (
        <Modal title={t("gifts.send")} onClose={() => setGiftOpen(false)}>
          <div className="stack-1">
            {others.map((u: any) => <button key={u.id} className="row-2 card" style={{ padding: 8 }} onClick={() => { setGiftOpen(false); setGiftTo(u); }}><Avatar src={u.avatarUrl} name={u.displayName} size={36} /><b className="ellipsis">{u.displayName}</b></button>)}
          </div>
        </Modal>
      )}
      {giftTo && <GiftPicker receiverId={giftTo.id} receiverName={giftTo.displayName} conversationId={id} onClose={() => setGiftTo(null)} />}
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
          list.data.items.map((c, i) => (
            <Link key={c.id} to={`/messages/${c.id}`} className={`chat-item appear ${c.id === id ? "active" : ""}`} style={stagger(i)}>
              <Avatar src={c.avatarUrl ?? c.members[0]?.avatarUrl} name={convName(c)} online={c.members[0]?.online} size={48} />
              <div className="grow"><div className="row between"><b className="ellipsis">{convName(c)}</b>{c.lastMessageAt && <span className="faint xs">{timeAgo(c.lastMessageAt, t)}</span>}</div>
                <div className="row between"><span className={`small ellipsis ${c.unread ? "" : "muted"}`}>{lastPreview(c.lastMessage, t)}</span>{c.unread > 0 && <span className="count" style={{ background: "var(--purple)", borderRadius: 10, padding: "0 6px", fontSize: 11 }}>{c.unread}</span>}</div></div>
            </Link>))}
      </aside>
      {id ? <Thread key={id} id={id} onRead={list.reload} /> : <section className="thread" style={{ display: "grid", placeItems: "center" }}><Empty icon="chat" title={t("messages.pick")} /></section>}
      {newChat && <NewChat onClose={() => setNewChat(false)} />}
    </main>
  );
}
void UserLine;
