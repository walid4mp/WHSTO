import { useEffect, useRef, useState } from "react";
import { typeOf, useVerificationTypes } from "../lib/verification";
import { giftAsset } from "../lib/svga";
import type { GiftEvent } from "../components/gifts/GiftStage";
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
import { useFx } from "../components/motion";

type Host = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null };
type LiveT = { id: string; title: string; status: string; hostId: string; host: Host; viewers: number; likeCount: number; allowGifts: boolean; announcement: string | null; myRole?: string | null; isPrivate: boolean; featured?: boolean; pinnedComment?: Pinned | null };
type Pinned = { id: string; body: string; user: { id: string; username: string; displayName: string } };
type Cmt = { id: string; body: string; createdAt: string; user: Host; role?: string; highlight?: boolean };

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
            <div className="live-thumb" style={{ position: "relative" }}>{l.featured && <span className="live-featured" data-testid="live-featured">{t("live.featured")}</span>}<span className="badge badge-danger">● {t("live.nowLive")}</span><span className="badge"><Icon name="eye" size={14} /> {fmtNum(l.viewers, locale)}</span></div>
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

type Viewer = Host & { role: string };
type Rtc = { url: string; token: string };

export function LiveWatch() {
  const { id = "" } = useParams();
  const { t, locale } = useI18n();
  const L = useLocalized();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const s = useAsync(() => api<{ live: LiveT }>(`/live/${id}`), [id]);
  const [rtc, setRtc] = useState<Rtc | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [joinErr, setJoinErr] = useState<unknown>(null);
  const [joined, setJoined] = useState(false);
  const [comments, setComments] = useState<Cmt[]>([]);
  const [viewers, setViewers] = useState<number | null>(null);
  const [people, setPeople] = useState<Viewer[]>([]);
  const [likes, setLikes] = useState<number | null>(null);
  const [ended, setEnded] = useState(false);
  const [gift, setGift] = useState(false);
  const [panel, setPanel] = useState<null | "viewers" | "invite">(null);
  const [invited, setInvited] = useState(false);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [pinned, setPinned] = useState<Pinned | null>(null);
  const [giftFeed, setGiftFeed] = useState<Array<{ id: string; text: string; icon: string }>>([]);
  const fx = useFx();
  const [body, setBody] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const live = s.data?.live;
  const isHost = !!live && live.hostId === user?.id;
  const canModerate = isHost || role === "moderator" || !!user?.adminRole;
  const publishing = isHost || role === "guest";
  // تثبيت التعليقات: للمضيف صاحب ميزة liveExclusive (التحقق النهائي في الخادم)
  useVerificationTypes();
  const canPin = isHost && !!typeOf(user?.verifiedType)?.benefits.liveExclusive;
  const pin = async (commentId: string | null) => { try { const r = await api<{ pinned: Pinned | null }>(`/live/${id}/pin`, { body: { commentId } }); setPinned(r.pinned); } catch (x) { toast(errorText(x, t)); } };

  const loadPeople = () => api<{ items: Viewer[] }>(`/live/${id}/viewers`).then((r) => setPeople(r.items), () => {});
  // الانضمام: المضيف يبدأ البث، والمشاهد ينضم (والضيف يحصل على رمز ناشر بعد القبول)
  const enter = async () => {
    if (!live) return;
    if (isHost) { const r = await api<{ rtc: Rtc }>(`/live/${id}/start`, { body: {} }); setRtc(r.rtc); setRole("host"); }
    else { const r = await api<{ rtc: Rtc | null; role: string }>(`/live/${id}/join`, { body: {} }); setRtc(r.rtc); setRole(r.role); setInvited(r.role === "invited"); }
  };
  useEffect(() => {
    if (!live || live.status === "ended") return;
    let cancelled = false;
    setAnnouncement(live.announcement);
    setPinned(live.pinnedComment ?? null);
    (async () => {
      try {
        if (!isHost && live.status !== "live") return;
        await enter();
        if (cancelled) return;
        setJoined(true);
        const c = await api<{ items: Cmt[] }>(`/live/${id}/comments`);
        if (!cancelled) setComments(c.items);
        loadPeople();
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
    const onV = (p: { count: number }) => { setViewers(p.count); loadPeople(); };
    const onL = (p: { total: number }) => setLikes(p.total);
    const onE = () => { setEnded(true); setRtc(null); };
    const onA = (p: { text: string | null }) => setAnnouncement(p.text);
    const onP = (p: { comment: Pinned | null }) => setPinned(p.comment);
    const onG = (p: { id: string; quantity: number; sender: Host; gift: { iconUrl: string; name: { ar: string; en: string; fr: string } } }) => {
      setGiftFeed((x) => [...x.slice(-4), { id: p.id, icon: giftAsset(p.gift.iconUrl) ?? "", text: `${p.sender.displayName} · ${L(p.gift.name)} ×${p.quantity}` }]);
      setTimeout(() => setGiftFeed((x) => x.filter((g) => g.id !== p.id)), 6000);
      fx.play(p as unknown as GiftEvent);
    };
    // تغيّر الأدوار: دعوة ضيف، إنهاء ظهوره، تعيين مشرف، حظر
    const onM = (p: { userId: string; role: string }) => {
      loadPeople();
      if (p.userId !== user?.id) return;
      const prev = role;
      setRole(p.role);
      if (p.role === "invited") setInvited(true);
      if (p.role === "banned") { setRtc(null); toast(t("live.bannedMsg")); nav("/live"); }
      if (p.role === "viewer" && prev === "guest") toast(t("live.removedAsGuest")); // الخادم يقطع اتصاله كناشر، فيعود مشاهداً عبر onRtcLeave
      if (p.role === "moderator" || (p.role === "viewer" && prev === "moderator")) toast(t("rooms.roleChanged"));
    };
    so.on("live:comment", onC); so.on("live:comment-removed", onR); so.on("live:viewers", onV); so.on("live:likes", onL); so.on("live:ended", onE); so.on("live:gift", onG); so.on("live:member", onM); so.on("live:announcement", onA); so.on("live:pinned", onP);
    return () => {
      so.emit("live:unsubscribe", { liveId: id });
      so.off("live:comment", onC); so.off("live:comment-removed", onR); so.off("live:viewers", onV); so.off("live:likes", onL); so.off("live:ended", onE); so.off("live:gift", onG); so.off("live:member", onM); so.off("live:announcement", onA); so.off("live:pinned", onP);
    };
  }, [joined, id, role]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [comments.length]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const b = body.trim(); if (!b) return;
    setBody("");
    try { const r = await api<{ comment: Cmt }>(`/live/${id}/comments`, { body: { body: b } }); setComments((x) => x.some((y) => y.id === r.comment.id) ? x : [...x, r.comment]); }
    catch (x) { toast(errorText(x, t)); setBody(b); }
  };
  const like = () => api<{ total: number }>(`/live/${id}/like`, { body: { count: 1 } }).then((r) => setLikes(r.total), (x) => toast(errorText(x, t)));
  const end = async () => { if (!confirm(t("live.endConfirm"))) return; await api(`/live/${id}/end`, { body: {} }).catch((x) => toast(errorText(x, t))); setEnded(true); setRtc(null); };
  const removeComment = (cid: string) => api(`/live/${id}/comments/${cid}`, { method: "DELETE" }).catch((x) => toast(errorText(x, t)));
  const acceptGuest = async () => {
    try { const r = await api<{ rtc: Rtc }>(`/live/${id}/guest/accept`, { body: {} }); setInvited(false); setRole("guest"); setRtc(r.rtc); toast(t("live.youAreGuest")); }
    catch (x) { toast(errorText(x, t)); setInvited(false); }
  };
  const member = async (userId: string, action: string, ok?: string) => {
    try { await api(`/live/${id}/members/${userId}/${action}`, { body: {} }); if (ok) toast(ok); loadPeople(); }
    catch (x) { toast(errorText(x, t)); }
  };
  const endedRef = useRef(false);
  useEffect(() => { endedRef.current = ended; }, [ended]);
  // مغادرة بزر المستخدم: الخروج من الصفحة. انقطاع من الخادم أثناء البث (إنهاء ظهور الضيف، شبكة): إعادة الدخول برمز جديد
  const onRtcLeave = (reason: "user" | "server") => {
    if (reason === "user") { nav("/live"); return; }
    setTimeout(() => { if (!endedRef.current) enter().catch(() => setRtc(null)); }, 1200);
  };

  if (s.loading && !s.data) return <main className="page"><Loading /></main>;
  if (s.error) return <main className="page"><ErrorState error={s.error} onRetry={s.reload} /></main>;
  if (!live) return null;
  const over = ended || live.status === "ended";
  const peopleMap = Object.fromEntries([[live.host.id, { name: live.host.displayName, avatarUrl: live.host.avatarUrl }], ...people.map((p) => [p.id, { name: p.displayName, avatarUrl: p.avatarUrl }] as const)]);
  const guests = people.filter((p) => p.role === "guest");
  return (
    <main className="page page-wide">
      <div className="page-head">
        <div className="row-2"><Avatar src={live.host.avatarUrl} name={live.host.displayName} size={44} /><div><h1 className="h3">{live.title} {live.isPrivate && <Icon name="lock" size={16} />}</h1><Link to={`/u/${live.host.username}`} className="small muted">@{live.host.username}</Link></div></div>
        <div className="row" style={{ flexWrap: "wrap" }}>
          {!over && <span className="badge badge-danger">● {t("live.nowLive")}</span>}
          <button className="badge" style={{ border: 0, cursor: canModerate ? "pointer" : "default" }} onClick={() => canModerate && setPanel("viewers")} aria-label={t("live.viewersList")}><Icon name="eye" size={14} /> {fmtNum(viewers ?? live.viewers, locale)}</button>
          <span className="badge"><Icon name="heart" size={14} /> {fmtNum(likes ?? live.likeCount, locale)}</span>
          {isHost && !over && live.isPrivate && <button className="btn btn-ghost btn-sm" onClick={() => setPanel("invite")}><Icon name="plus" size={16} /> {t("live.invite")}</button>}
          {canModerate && !over && <button className="btn btn-ghost btn-sm" onClick={() => setPanel("viewers")}><Icon name="users" size={16} /> {t("live.viewersList")}</button>}
          {isHost && !over && <button className="btn btn-danger btn-sm" onClick={end}>{t("live.end")}</button>}
        </div>
      </div>
      {over ? <Empty icon="live" title={t("live.ended")} action={<button className="btn btn-ghost btn-sm" onClick={() => nav("/live")}>{t("common.back")}</button>} /> : (
        <div className="live-layout">
          <section className="stack">
            {announcement && <div className="alert alert-info">{announcement}</div>}
            {invited && role === "invited" && (
              <div className="alert alert-info row between" role="alert">
                <span>{t("live.invitedAsGuest", { name: live.host.displayName })}</span>
                <span className="row"><button className="btn btn-ghost btn-sm" onClick={() => setInvited(false)}>{t("live.notNow")}</button><button className="btn btn-primary btn-sm" onClick={acceptGuest}><Icon name="video" size={16} /> {t("live.acceptGuest")}</button></span>
              </div>
            )}
            {joinErr ? <ErrorState error={joinErr} /> : rtc ? <RtcRoom key={rtc.token} url={rtc.url} token={rtc.token} video={publishing} publish={publishing} canScreenShare={publishing} mode="live" people={peopleMap} leaveLabel={t("common.close")} onLeave={onRtcLeave} />
              : joined ? <div className="state card"><span className="state-icon"><Icon name="video" /></span><div className="state-title">{t("errors.rtc_not_configured")}</div><div className="small">{t("live.chatOnly")}</div></div> : <Loading lines={1} />}
            {guests.length > 0 && <div className="row small muted" style={{ flexWrap: "wrap" }}><b>{t("live.guest")}:</b> {guests.map((g) => <span key={g.id} className="chip row" style={{ height: 28 }}><Avatar src={g.avatarUrl} name={g.displayName} size={20} /> {g.displayName}{isHost && <button className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => member(g.id, "remove_guest")} aria-label={t("live.removeGuest")} title={t("live.removeGuest")}><Icon name="x" size={12} /></button>}</span>)}</div>}
            <div className="gift-feed" aria-live="polite">{giftFeed.map((g) => <div key={g.id} className="chip row"><img src={g.icon} alt="" width={20} height={20} /> {g.text}</div>)}</div>
          </section>
          <aside className="card live-chat">
            {pinned && <div className="live-pinned" data-testid="live-pinned"><Icon name="pin" size={14} /><div className="grow"><b className="small">{t("live.pinned")} · {pinned.user.displayName}</b><div>{pinned.body}</div></div>{canPin && <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => pin(null)} aria-label={t("live.unpin")} title={t("live.unpin")}><Icon name="x" size={12} /></button>}</div>}
            <div ref={listRef} className="live-comments">
              {comments.length === 0 ? <p className="small faint" style={{ textAlign: "center" }}>{t("live.noComments")}</p> : comments.map((c) => (
                <div key={c.id} className={`row-2 live-comment${c.highlight ? " live-comment-hl" : ""}`} data-testid={c.highlight ? "live-comment-hl" : undefined}>
                  <Avatar src={c.user.avatarUrl} name={c.user.displayName} size={24} />
                  <div className="grow small"><b>{c.user.displayName}</b>{c.role && c.role !== "viewer" && <span className="badge" style={{ height: 18, marginInlineStart: 4 }}>{t(`live.${c.role === "host" ? "host" : c.role === "guest" ? "guest" : "moderator"}`)}</span>} {c.body}</div>
                  {canPin && <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => pin(c.id)} aria-label={t("live.pin")} title={t("live.pin")} data-testid="live-pin-btn"><Icon name="pin" size={14} /></button>}
                  {canModerate && <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => removeComment(c.id)} aria-label={t("common.delete")}><Icon name="trash" size={14} /></button>}
                </div>
              ))}
            </div>
            {joined && <form className="row" onSubmit={send}>
              <input className="input grow" maxLength={300} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t("live.comment")} aria-label={t("live.comment")} />
              <button className="icon-btn" type="button" onClick={like} aria-label={t("live.like")} title={t("live.like")}><Icon name="heart" /></button>
              {!isHost && live.allowGifts && <button className="icon-btn" type="button" onClick={() => setGift(true)} aria-label={t("live.gifts")}><Icon name="gift" /></button>}
              <button className="icon-btn" aria-label={t("common.send")}><Icon name="send" /></button>
            </form>}
          </aside>
        </div>
      )}
      {gift && <GiftPicker receiverId={live.hostId} liveId={live.id} onClose={() => setGift(false)} />}
      {panel === "viewers" && <ViewersModal people={people} isHost={isHost} onClose={() => setPanel(null)} act={member} />}
      {panel === "invite" && <InviteViewer onInvite={(uid) => member(uid, "invite_private", t("live.inviteSent"))} onClose={() => setPanel(null)} />}
    </main>
  );
}

/** المشاهدون مع إجراءات حسب الصلاحية: المضيف يدعو الضيوف ويعيّن المشرفين، والمشرف يحظر */
function ViewersModal({ people, isHost, onClose, act }: { people: Viewer[]; isHost: boolean; onClose: () => void; act: (userId: string, action: string, ok?: string) => Promise<void> }) {
  const { t } = useI18n();
  const roleLabel = (r: string) => (r === "guest" ? t("live.guest") : r === "moderator" ? t("live.moderator") : r === "invited" ? t("live.guestInvited") : "");
  return (
    <Modal title={t("live.viewersList")} onClose={onClose}>
      {people.length === 0 ? <p className="muted small">{t("live.noViewers")}</p> : (
        <div className="stack-1">{people.map((v) => (
          <div key={v.id} className="row between" style={{ flexWrap: "wrap", gap: 6 }}>
            <UserLine u={v} size={32} sub={roleLabel(v.role)} />
            <span className="row" style={{ gap: 4, flexWrap: "wrap" }}>
              {isHost && v.role === "viewer" && <button className="btn btn-sm btn-primary" onClick={() => act(v.id, "invite_guest", t("live.guestInvited"))}><Icon name="video" size={14} /> {t("live.inviteGuest")}</button>}
              {isHost && (v.role === "guest" || v.role === "invited") && <button className="btn btn-sm" onClick={() => act(v.id, "remove_guest")}>{t("live.removeGuest")}</button>}
              {isHost && v.role !== "moderator" && <button className="btn btn-sm" onClick={() => act(v.id, "make_moderator")}><Icon name="shield" size={14} /> {t("live.makeMod")}</button>}
              {isHost && v.role === "moderator" && <button className="btn btn-sm" onClick={() => act(v.id, "remove_moderator")}>{t("live.removeMod")}</button>}
              {(isHost || v.role !== "moderator") && <button className="btn btn-sm btn-danger" onClick={() => confirm(`${t("live.ban")} — ${v.displayName}?`) && act(v.id, "ban")}>{t("live.ban")}</button>}
            </span>
          </div>
        ))}</div>
      )}
    </Modal>
  );
}

function InviteViewer({ onInvite, onClose }: { onInvite: (userId: string) => Promise<void>; onClose: () => void }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Host[]>([]);
  const [sent, setSent] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (q.trim().length < 2) return;
    const c = new AbortController();
    const h = setTimeout(() => api<{ items: Host[] }>("/search/users", { query: { q: q.trim(), limit: 8 }, signal: c.signal }).then((r) => setItems(r.items), () => {}), 250);
    return () => { clearTimeout(h); c.abort(); };
  }, [q]);
  return (
    <Modal title={t("live.invite")} onClose={onClose}>
      <div className="stack">
        <Field label={t("rooms.inviteUser")}><input className="input" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></Field>
        {q.trim().length >= 2 && items.map((u) => <div key={u.id} className="row between"><UserLine u={u} size={32} /><button className="btn btn-sm btn-primary" disabled={sent.has(u.id)} onClick={() => onInvite(u.id).then(() => setSent((x) => new Set(x).add(u.id)))}>{sent.has(u.id) ? <Icon name="check" size={16} /> : t("live.invite")}</button></div>)}
      </div>
    </Modal>
  );
}
