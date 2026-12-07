import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n, useLocalized } from "../lib/i18n";
import { fmtNum } from "../lib/format";
import { getSocket } from "../lib/realtime";
import { Async, Avatar, Empty, ErrorState, Field, Loading, Modal, UserLine, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import RtcRoom from "../components/RtcRoom";
import GiftPicker from "../components/Gifts";

type Host = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null };
type LiveT = { id: string; title: string; status: string; hostId: string; host: Host; viewers: number; likeCount: number; allowGifts: boolean; announcement: string | null; myRole?: string | null; isPrivate: boolean };
type Cmt = { id: string; body: string; createdAt: string; user: Host; role?: string };

export default function LiveList() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const s = useAsync(() => api<{ items: LiveT[] }>("/live"), []);
  const [open, setOpen] = useState(false);
  return (
    <main className="page page-wide">
      <div className="page-head"><h1 className="h2">{t("live.title")}</h1><button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}><Icon name="live" size={18} /> {t("live.goLive")}</button></div>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="live" title={t("live.empty")} /> : (
        <div className="grid-2">{d.items.map((l) => (
          <Link key={l.id} to={`/live/${l.id}`} className="card stack-1 live-card">
            <div className="live-thumb"><span className="badge badge-danger">● {t("live.nowLive")}</span><span className="badge"><Icon name="eye" size={14} /> {fmtNum(l.viewers, locale)}</span></div>
            <b className="ellipsis">{l.title}</b>
            <UserLine u={l.host} size={32} />
          </Link>
        ))}</div>
      )}</Async>
      {open && <GoLive onClose={() => setOpen(false)} onCreated={(id) => nav(`/live/${id}?host=1`)} />}
    </main>
  );
}

function GoLive({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useI18n();
  const [title, setTitle] = useState("");
  const [isPrivate, setPrivate] = useState(false);
  const [allowGifts, setGifts] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return setErr(t("common.required"));
    setBusy(true); setErr(null);
    try { const r = await api<{ live: LiveT }>("/live", { body: { title: title.trim(), isPrivate, allowGifts } }); onCreated(r.live.id); }
    catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Modal title={t("live.goLive")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label={t("live.titleField")} error={err}><input className="input" maxLength={140} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
        <label className="row between"><span>{t("communities.privateC")}</span><input type="checkbox" className="switch" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} /></label>
        <label className="row between"><span>{t("live.gifts")}</span><input type="checkbox" className="switch" checked={allowGifts} onChange={(e) => setGifts(e.target.checked)} /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? t("common.loading") : t("common.create")}</button>
      </form>
    </Modal>
  );
}

export function LiveWatch() {
  const { id = "" } = useParams();
  const { t, locale } = useI18n();
  const L = useLocalized();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const s = useAsync(() => api<{ live: LiveT }>(`/live/${id}`), [id]);
  const [rtc, setRtc] = useState<{ url: string; token: string } | null>(null);
  const [joinErr, setJoinErr] = useState<unknown>(null);
  const [joined, setJoined] = useState(false);
  const [comments, setComments] = useState<Cmt[]>([]);
  const [viewers, setViewers] = useState<number | null>(null);
  const [likes, setLikes] = useState<number | null>(null);
  const [ended, setEnded] = useState(false);
  const [gift, setGift] = useState(false);
  const [giftFeed, setGiftFeed] = useState<Array<{ id: string; text: string; icon: string }>>([]);
  const [body, setBody] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const live = s.data?.live;
  const isHost = !!live && live.hostId === user?.id;

  // الانضمام: المضيف يبدأ البث، والمشاهد ينضم
  useEffect(() => {
    if (!live || live.status === "ended") return;
    let cancelled = false;
    (async () => {
      try {
        if (isHost) { const r = await api<{ rtc: { url: string; token: string } }>(`/live/${id}/start`, { body: {} }); if (!cancelled) setRtc(r.rtc); }
        else if (live.status === "live") { const r = await api<{ rtc: { url: string; token: string } | null }>(`/live/${id}/join`, { body: {} }); if (!cancelled) setRtc(r.rtc); }
        if (cancelled) return;
        setJoined(true);
        const c = await api<{ items: Cmt[] }>(`/live/${id}/comments`);
        if (!cancelled) setComments(c.items);
      } catch (e) { if (!cancelled) setJoinErr(e); }
    })();
    return () => { cancelled = true; if (!isHost) api(`/live/${id}/leave`, { body: {} }).catch(() => {}); };
  }, [live?.id, live?.status, isHost]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const so = getSocket();
    if (!so || !joined) return;
    so.emit("live:subscribe", { liveId: id });
    const onC = (c: Cmt) => setComments((x) => x.some((y) => y.id === c.id) ? x : [...x.slice(-199), c]);
    const onR = (p: { id: string }) => setComments((x) => x.filter((c) => c.id !== p.id));
    const onV = (p: { count: number }) => setViewers(p.count);
    const onL = (p: { total: number }) => setLikes(p.total);
    const onE = () => setEnded(true);
    const onG = (p: { id: string; quantity: number; sender: Host; gift: { iconUrl: string; name: { ar: string; en: string; fr: string } } }) => {
      setGiftFeed((x) => [...x.slice(-4), { id: p.id, icon: p.gift.iconUrl, text: `${p.sender.displayName} · ${L(p.gift.name)} ×${p.quantity}` }]);
      setTimeout(() => setGiftFeed((x) => x.filter((g) => g.id !== p.id)), 6000);
    };
    so.on("live:comment", onC); so.on("live:comment-removed", onR); so.on("live:viewers", onV); so.on("live:likes", onL); so.on("live:ended", onE); so.on("live:gift", onG);
    return () => { so.emit("live:unsubscribe", { liveId: id }); so.off("live:comment", onC); so.off("live:comment-removed", onR); so.off("live:viewers", onV); so.off("live:likes", onL); so.off("live:ended", onE); so.off("live:gift", onG); };
  }, [joined, id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [comments.length]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const b = body.trim(); if (!b) return;
    setBody("");
    try { const r = await api<{ comment: Cmt }>(`/live/${id}/comments`, { body: { body: b } }); setComments((x) => x.some((y) => y.id === r.comment.id) ? x : [...x, r.comment]); }
    catch (x) { toast(errorText(x, t)); setBody(b); }
  };
  const like = () => api<{ total: number }>(`/live/${id}/like`, { body: { count: 1 } }).then((r) => setLikes(r.total), (x) => toast(errorText(x, t)));
  const end = async () => { if (!confirm(t("live.end") + "؟")) return; await api(`/live/${id}/end`, { body: {} }).catch((x) => toast(errorText(x, t))); setEnded(true); };
  const removeComment = (cid: string) => api(`/live/${id}/comments/${cid}`, { method: "DELETE" }).catch((x) => toast(errorText(x, t)));

  if (s.loading && !s.data) return <main className="page"><Loading /></main>;
  if (s.error) return <main className="page"><ErrorState error={s.error} onRetry={s.reload} /></main>;
  if (!live) return null;
  const over = ended || live.status === "ended";
  return (
    <main className="page page-wide">
      <div className="page-head">
        <div className="row-2"><Avatar src={live.host.avatarUrl} name={live.host.displayName} size={44} /><div><h1 className="h3">{live.title}</h1><Link to={`/u/${live.host.username}`} className="small muted">@{live.host.username}</Link></div></div>
        <div className="row">
          {!over && <span className="badge badge-danger">● {t("live.nowLive")}</span>}
          <span className="badge"><Icon name="eye" size={14} /> {fmtNum(viewers ?? live.viewers, locale)}</span>
          <span className="badge"><Icon name="heart" size={14} /> {fmtNum(likes ?? live.likeCount, locale)}</span>
          {isHost && !over && <button className="btn btn-danger btn-sm" onClick={end}>{t("live.end")}</button>}
        </div>
      </div>
      {over ? <Empty icon="live" title={t("live.ended")} action={<button className="btn btn-ghost btn-sm" onClick={() => nav("/live")}>{t("common.back")}</button>} /> : (
        <div className="live-layout">
          <section className="stack">
            {live.announcement && <div className="alert alert-info">{live.announcement}</div>}
            {joinErr ? <ErrorState error={joinErr} /> : rtc ? <RtcRoom url={rtc.url} token={rtc.token} video={isHost} publish={isHost} canScreenShare={isHost} leaveLabel={t("common.close")} onLeave={() => nav("/live")} />
              : joined ? <div className="state card"><span className="state-icon"><Icon name="video" /></span><div className="state-title">{t("errors.rtc_not_configured")}</div><div className="small">{t("live.chatOnly")}</div></div> : <Loading lines={1} />}
            <div className="gift-feed" aria-live="polite">{giftFeed.map((g) => <div key={g.id} className="chip row"><img src={g.icon} alt="" width={20} height={20} /> {g.text}</div>)}</div>
          </section>
          <aside className="card live-chat">
            <div ref={listRef} className="live-comments">
              {comments.length === 0 ? <p className="small faint" style={{ textAlign: "center" }}>{t("live.noComments")}</p> : comments.map((c) => (
                <div key={c.id} className="row-2 live-comment">
                  <Avatar src={c.user.avatarUrl} name={c.user.displayName} size={24} />
                  <div className="grow small"><b>{c.user.displayName}</b> {c.body}</div>
                  {isHost && <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => removeComment(c.id)} aria-label={t("common.delete")}><Icon name="trash" size={14} /></button>}
                </div>
              ))}
            </div>
            {joined && <form className="row" onSubmit={send}>
              <input className="input grow" maxLength={300} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t("live.comment")} aria-label={t("live.comment")} />
              <button className="icon-btn" type="button" onClick={like} aria-label="like"><Icon name="heart" /></button>
              {!isHost && live.allowGifts && <button className="icon-btn" type="button" onClick={() => setGift(true)} aria-label={t("live.gifts")}><Icon name="gift" /></button>}
              <button className="icon-btn" aria-label={t("common.send")}><Icon name="send" /></button>
            </form>}
          </aside>
        </div>
      )}
      {gift && <GiftPicker receiverId={live.hostId} liveId={live.id} onClose={() => setGift(false)} />}
    </main>
  );
}
