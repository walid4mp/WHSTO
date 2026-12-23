import { useEffect, useMemo, useRef, useState } from "react";
import { giftAsset } from "../lib/svga";
import type { GiftEvent } from "../components/gifts/GiftStage";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n, useLocalized } from "../lib/i18n";
import { fmtNum } from "../lib/format";
import { getSocket } from "../lib/realtime";
import { useVoiceRoom } from "../lib/voice";
import { Async, Avatar, Empty, ErrorState, Field, Loading, Modal, Tabs, UserLine, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import GiftPicker from "../components/Gifts";
import { useFx } from "../components/motion";
import { GamePanel } from "./Games";

type Card = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null };
type Member = Card & { role: "host" | "moderator" | "member"; seat: number | null; handRaisedAt: string | null; mutedByMod: boolean };
type RoomT = { id: string; title: string; topic: string | null; isPrivate: boolean; status: "open" | "closed"; seatCount: number; seatMode: "request" | "free"; hostId: string; host: Card | null; present: number; closedReason: string | null };
type RoomGame = { id: string; game: string; status: string; players: Array<Card & { seat: number }> };
type Snap = { room: RoomT; members: Member[]; games: RoomGame[] };
type Me = { role: string | null; seat: number | null; handRaised: boolean; mutedByMod: boolean; present: boolean; canModerate: boolean; isHost: boolean; isAdmin: boolean };
type Detail = Snap & { me: Me | null };
type ListItem = RoomT & { speakers: Card[] };

export const REACTIONS = ["👏", "❤️", "😂", "🔥", "😮", "👍", "🎉", "💯"];
const TURN_GAMES = ["chess", "domino", "ludo", "tictactoe", "connect4"];

export default function RoomsList() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const [scope, setScope] = useState<"public" | "mine">("public");
  const s = useAsync(() => api<{ items: ListItem[] }>("/rooms", { query: { scope } }), [scope]);
  const [open, setOpen] = useState(false);
  useEffect(() => { const iv = setInterval(s.reload, 30_000); return () => clearInterval(iv); }, [scope]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <main className="page page-wide">
      <div className="page-head"><h1 className="h2">{t("rooms.title")}</h1><button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}><Icon name="mic" size={18} /> {t("rooms.create")}</button></div>
      <Tabs value={scope} onChange={setScope} items={[["public", t("rooms.public")], ["mine", t("rooms.mine")]]} />
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="mic" title={scope === "public" ? t("rooms.empty") : t("rooms.emptyMine")} action={<button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>{t("rooms.create")}</button>} /> : (
        <div className="grid-2">{d.items.map((r) => (
          <Link key={r.id} to={`/rooms/${r.id}`} className="card stack-1 live-card">
            <div className="row between">
              <b className="ellipsis">{r.title}</b>
              <span className="row" style={{ gap: 6 }}>{r.isPrivate && <span className="badge"><Icon name="lock" size={14} /> {t("rooms.private")}</span>}<span className="badge"><Icon name="headphones" size={14} /> {fmtNum(r.present, locale)}</span></span>
            </div>
            {r.topic && <p className="small muted" style={{ margin: 0 }}>{r.topic}</p>}
            <div className="row" style={{ gap: 4 }}>{r.speakers.map((u) => <Avatar key={u.id} src={u.avatarUrl} name={u.displayName} size={30} />)}</div>
            {r.host && <UserLine u={r.host} size={28} sub={t("rooms.roles.host")} />}
          </Link>
        ))}</div>
      )}</Async>
      {open && <CreateRoom onClose={() => setOpen(false)} onCreated={(id) => nav(`/rooms/${id}`)} />}
    </main>
  );
}

function CreateRoom({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useI18n();
  const [title, setTitle] = useState("");
  const [topic, setTopic] = useState("");
  const [isPrivate, setPrivate] = useState(false);
  const [seatCount, setSeats] = useState(8);
  const [seatMode, setMode] = useState<"request" | "free">("request");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return setErr(t("common.required"));
    setBusy(true); setErr(null);
    try { const r = await api<{ room: RoomT }>("/rooms", { body: { title: title.trim(), topic: topic.trim() || undefined, isPrivate, seatCount, seatMode } }); onCreated(r.room.id); }
    catch (x) {
      const d = (x as { code?: string; details?: { roomId?: string } });
      if (d.code === "room_already_open" && d.details?.roomId) return onCreated(d.details.roomId);
      setErr(errorText(x, t)); setBusy(false);
    }
  };
  return (
    <Modal title={t("rooms.create")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label={t("rooms.titleField")} error={err}><input className="input" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
        <Field label={t("rooms.topic")}><input className="input" maxLength={300} value={topic} onChange={(e) => setTopic(e.target.value)} /></Field>
        <Field label={t("rooms.seats")}><select className="select" value={seatCount} onChange={(e) => setSeats(Number(e.target.value))}>{[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
        <Field label={t("rooms.seatMode")}><select className="select" value={seatMode} onChange={(e) => setMode(e.target.value as "request" | "free")}><option value="request">{t("rooms.modeRequest")}</option><option value="free">{t("rooms.modeFree")}</option></select></Field>
        <label className="row between"><span>{t("rooms.private")}</span><input type="checkbox" className="switch" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? t("common.loading") : t("common.create")}</button>
      </form>
    </Modal>
  );
}

export function RoomView() {
  const { id = "" } = useParams();
  const { t } = useI18n();
  const L = useLocalized();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const first = useAsync(() => api<Detail>(`/rooms/${id}`), [id]);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [rtc, setRtc] = useState<{ url: string; token: string } | null>(null);
  const [rtcMissing, setRtcMissing] = useState(false);
  const [joinErr, setJoinErr] = useState<unknown>(null);
  const [closed, setClosed] = useState(false);
  const [menu, setMenu] = useState<Member | null>(null);
  const [modal, setModal] = useState<null | "invite" | "settings" | "banned" | "game">(null);
  const [watching, setWatching] = useState<string | null>(null);
  const [giftTo, setGiftTo] = useState<Member | null>(null);
  const [floats, setFloats] = useState<Array<{ k: number; emoji: string; x: number }>>([]);
  const [giftFeed, setGiftFeed] = useState<Array<{ id: string; text: string; icon: string }>>([]);
  const fx = useFx();
  const voice = useVoiceRoom(rtc);
  const joinedRef = useRef(false);

  const join = async () => {
    try {
      const r = await api<Detail & { rtc: { url: string; token: string } | null }>(`/rooms/${id}/join`, { body: {} });
      joinedRef.current = true;
      setSnap({ room: r.room, members: r.members, games: r.games }); setMe(r.me);
      // رمز جديد عند كل انضمام؛ لا نعيد الاتصال الصوتي إن كان قائماً
      setRtc((prev) => prev ?? r.rtc);
      setRtcMissing(!r.rtc);
      setJoinErr(null);
    } catch (e) { setJoinErr(e); }
  };
  // بعد فشل الاتصال الصوتي: انضمام جديد يعطي رمزاً جديداً (صلاحية رمز الغرفة 10 دقائق) فيُعاد الاتصال به
  const retryVoice = async () => {
    try {
      const r = await api<Detail & { rtc: { url: string; token: string } | null }>(`/rooms/${id}/join`, { body: {} });
      setSnap({ room: r.room, members: r.members, games: r.games }); setMe(r.me);
      setRtc(r.rtc); setRtcMissing(!r.rtc);
    } catch (e) { toast(errorText(e, t)); }
  };

  useEffect(() => {
    if (!first.data) return;
    setSnap({ room: first.data.room, members: first.data.members, games: first.data.games });
    setMe(first.data.me);
    if (first.data.room.status === "closed") { setClosed(true); return; }
    join();
    return () => {
      if (joinedRef.current) api(`/rooms/${id}/leave`, { body: {} }).catch(() => {});
      joinedRef.current = false;
    };
  }, [first.data?.room.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const myId = user?.id;
  const members = snap?.members ?? [];
  const mine = members.find((m) => m.id === myId);
  const canModerate = !!me?.isAdmin || mine?.role === "host" || mine?.role === "moderator";
  const isHost = snap?.room.hostId === myId || !!me?.isAdmin;
  // مستمعو الأحداث يُسجَّلون مرة واحدة: نقرأ الأعضاء من مرجع محدَّث وإلا ظهر اسم المستلم فارغاً لمن انضم لاحقاً
  const membersRef = useRef(members);
  useEffect(() => { membersRef.current = members; }, [members]);
  const nameOf = (uid: string) => membersRef.current.find((m) => m.id === uid)?.displayName ?? "";

  useEffect(() => {
    const so = getSocket();
    if (!so || !snap || closed) return;
    so.emit("voice:subscribe", { roomId: id });
    const onUpdate = (p: Snap) => { if (p.room.id === id) setSnap(p); };
    const onPresence = (p: { userId: string; username?: string; action: string }) => {
      if (p.userId === myId) return;
      const name = p.username ?? nameOf(p.userId);
      if (name) toast(t(p.action === "joined" ? "rooms.joined" : "rooms.left", { name }));
    };
    const onHand = (p: { userId: string; username: string }) => { if (canModerate && p.userId !== myId) toast(t("rooms.handUp", { name: p.username })); };
    const onStage = (p: { roomId: string; seat: number | null }) => { if (p.roomId === id) toast(t(p.seat === null ? "rooms.youLeftStage" : "rooms.youAreSpeaker")); };
    const onMuted = (p: { roomId: string; muted: boolean }) => { if (p.roomId !== id) return; toast(t(p.muted ? "rooms.youWereMuted" : "rooms.youWereUnmuted")); if (p.muted) voice.setMic(false); };
    const onRole = (p: { roomId: string; role: string }) => { if (p.roomId === id) { toast(t("rooms.roleChanged")); setMe((m) => m && { ...m, role: p.role }); } };
    const onKicked = (p: { roomId: string; banned: boolean }) => { if (p.roomId !== id) return; joinedRef.current = false; voice.disconnect(); toast(t(p.banned ? "rooms.bannedMsg" : "rooms.kicked")); nav("/rooms"); };
    const onClosed = (p: { roomId: string }) => { if (p.roomId === id) { joinedRef.current = false; voice.disconnect(); setClosed(true); } };
    const onReaction = (p: { emoji: string }) => {
      const k = Date.now() + Math.random();
      setFloats((f) => [...f.slice(-20), { k, emoji: p.emoji, x: 10 + Math.random() * 80 }]);
      setTimeout(() => setFloats((f) => f.filter((x) => x.k !== k)), 2600);
    };
    const onGift = (p: { id: string; quantity: number; sender: Card; receiverId: string; gift: { iconUrl: string; name: { ar: string; en: string; fr: string } } }) => {
      const to = nameOf(p.receiverId);
      setGiftFeed((x) => [...x.slice(-4), { id: p.id, icon: giftAsset(p.gift.iconUrl) ?? "", text: to ? `${p.sender.displayName} → ${to} · ${L(p.gift.name)} ×${p.quantity}` : `${p.sender.displayName} · ${L(p.gift.name)} ×${p.quantity}` }]);
      setTimeout(() => setGiftFeed((x) => x.filter((g) => g.id !== p.id)), 6000);
      fx.play(p as unknown as GiftEvent);
    };
    // بعد انقطاع الاتصال: إعادة الاشتراك وتأكيد الحضور
    const onReconnect = () => { so.emit("voice:subscribe", { roomId: id }); if (joinedRef.current) join(); };
    so.on("voice:update", onUpdate); so.on("voice:presence", onPresence); so.on("voice:hand", onHand); so.on("voice:stage", onStage); so.on("voice:muted", onMuted);
    so.on("voice:role", onRole); so.on("voice:kicked", onKicked); so.on("voice:closed", onClosed); so.on("voice:reaction", onReaction); so.on("voice:gift", onGift); so.io.on("reconnect", onReconnect);
    return () => {
      so.emit("voice:unsubscribe", { roomId: id });
      so.off("voice:update", onUpdate); so.off("voice:presence", onPresence); so.off("voice:hand", onHand); so.off("voice:stage", onStage); so.off("voice:muted", onMuted);
      so.off("voice:role", onRole); so.off("voice:kicked", onKicked); so.off("voice:closed", onClosed); so.off("voice:reaction", onReaction); so.off("voice:gift", onGift); so.io.off("reconnect", onReconnect);
    };
  }, [!!snap, closed, id, canModerate, myId]); // eslint-disable-line react-hooks/exhaustive-deps

  const call = async (path: string, body: object = {}, ok?: string) => {
    try { await api(`/rooms/${id}/${path}`, { body }); if (ok) toast(ok); return true; }
    catch (x) { toast(errorText(x, t)); return false; }
  };
  const toggleMic = async () => {
    if (!(await voice.setMic(!voice.micOn))) toast(t("rooms.micDenied"));
  };
  const leave = async () => { voice.disconnect(); joinedRef.current = false; await api(`/rooms/${id}/leave`, { body: {} }).catch(() => {}); nav("/rooms"); };
  const closeRoom = async () => { if (!confirm(t("rooms.closeConfirm"))) return; if (await call("close")) { voice.disconnect(); setClosed(true); } };

  const seats = useMemo(() => {
    const arr: Array<Member | null> = Array(snap?.room.seatCount ?? 0).fill(null);
    for (const m of members) if (m.seat !== null && m.seat < arr.length) arr[m.seat] = m;
    return arr;
  }, [snap, members]);
  const audience = members.filter((m) => m.seat === null).sort((a, b) => (a.handRaisedAt ? 0 : 1) - (b.handRaisedAt ? 0 : 1));

  if (first.loading && !first.data) return <main className="page"><Loading /></main>;
  if (first.error) return <main className="page"><ErrorState error={first.error} onRetry={first.reload} /></main>;
  if (!snap) return null;
  const r = snap.room;
  if (closed || r.status === "closed") return <main className="page"><Empty icon="mic" title={t("rooms.closed")} action={<Link className="btn btn-ghost btn-sm" to="/rooms">{t("common.back")}</Link>} /></main>;

  const onStage = mine?.seat !== null && mine?.seat !== undefined;
  const micState = (m: Member) => m.mutedByMod ? "mod" : voice.liveMics.has(m.id) ? "on" : "off";
  return (
    <main className="page page-wide">
      <div className="page-head">
        <div>
          <h1 className="h3" style={{ margin: 0 }}>{r.title} {r.isPrivate && <Icon name="lock" size={16} />}</h1>
          {r.topic && <p className="small muted" style={{ margin: "4px 0 0" }}>{r.topic}</p>}
        </div>
        <div className="row">
          <span className="badge"><Icon name="headphones" size={14} /> {t("rooms.present", { n: r.present })}</span>
          {(!r.isPrivate || canModerate) && <button className="btn btn-ghost btn-sm" onClick={() => setModal("invite")}><Icon name="plus" size={16} /> {t("rooms.inviteFriend")}</button>}
          {canModerate && <button className="icon-btn" onClick={() => setModal("settings")} aria-label={t("rooms.settings")} title={t("rooms.settings")}><Icon name="settings" /></button>}
          {isHost && <button className="btn btn-danger btn-sm" onClick={closeRoom}>{t("rooms.close")}</button>}
          <button className="btn btn-ghost btn-sm" onClick={leave}><Icon name="logout" size={16} /> {t("rooms.leave")}</button>
        </div>
      </div>

      {joinErr ? <ErrorState error={joinErr} onRetry={join} /> : (
        <div className="row" role="status" style={{ marginBottom: 12, gap: 8 }}>
          {rtcMissing ? <span className="badge badge-warning">{t("errors.rtc_not_configured")}</span>
            : <span className={`badge ${voice.state === "connected" ? "badge-success" : voice.state === "error" ? "badge-danger" : ""}`}>{voice.state === "connected" ? t("rooms.connected") : voice.state === "reconnecting" ? t("rooms.reconnecting") : voice.state === "error" ? t("rtc.failed") : t("rooms.connecting")}</span>}
          {!rtcMissing && voice.state === "error" && <button className="btn btn-ghost btn-sm" onClick={retryVoice}><Icon name="refresh" size={16} /> {t("common.retry")}</button>}
          {voice.audioBlocked && <button className="btn btn-primary btn-sm" onClick={voice.unlockAudio}><Icon name="volume" size={16} /> {t("rtc.unmuteAudio")}</button>}
        </div>
      )}
      <div ref={voice.audioBox} hidden />

      <section className="card stack" style={{ position: "relative", overflow: "hidden" }}>
        <b>{t("rooms.stage")}</b>
        <div className="vr-stage">
          {seats.map((m, i) => m ? (
            <button key={i} className={`vr-seat ${voice.speaking.has(m.id) && micState(m) === "on" ? "speaking" : ""}`} onClick={() => m.id !== myId && setMenu(m)} aria-label={m.displayName}>
              <span className="vr-avatar"><Avatar src={m.avatarUrl} name={m.displayName} size={64} /></span>
              <span className="small ellipsis" style={{ maxWidth: 96 }}>{m.role === "host" && <Icon name="crown" size={12} />} {m.displayName}</span>
              <span className={`xs ${micState(m) === "mod" ? "text-danger" : "muted"}`}><Icon name={micState(m) === "on" ? "mic" : "mic-off"} size={12} /> {micState(m) === "mod" ? t("rooms.mutedTag") : m.role !== "member" ? t(`rooms.roles.${m.role}`) : ""}</span>
            </button>
          ) : (
            <button key={i} className="vr-seat empty" disabled={i === 0 ? !isHost || !mine : !(r.seatMode === "free" || canModerate) || !mine}
              onClick={() => call("seat", { action: "take", seat: i })} aria-label={i === 0 ? t("rooms.hostSeat") : t("rooms.emptySeat")}>
              <span className="vr-avatar vr-empty"><Icon name={i === 0 ? "crown" : "plus"} /></span>
              <span className="xs muted">{i === 0 ? t("rooms.hostSeat") : t("rooms.emptySeat")}</span>
            </button>
          ))}
        </div>
        <div className="vr-floats" aria-hidden>{floats.map((f) => <span key={f.k} style={{ insetInlineStart: `${f.x}%` }}>{f.emoji}</span>)}</div>
      </section>

      <div className="gift-feed" aria-live="polite" style={{ margin: "8px 0" }}>{giftFeed.map((g) => <div key={g.id} className="chip row"><img src={g.icon} alt="" width={20} height={20} /> {g.text}</div>)}</div>

      <div className="card row" style={{ justifyContent: "center", flexWrap: "wrap", gap: 8 }}>
        {onStage ? <>
          <button className={`btn btn-sm ${voice.micOn ? "btn-primary" : ""}`} disabled={!!mine?.mutedByMod || !voice.canPublish || voice.state !== "connected"} onClick={toggleMic} aria-pressed={voice.micOn}>
            <Icon name={voice.micOn ? "mic" : "mic-off"} size={16} /> {mine?.mutedByMod ? t("rooms.youWereMuted") : voice.micOn ? t("rooms.micOn") : t("rooms.micOff")}
          </button>
          <button className="btn btn-ghost btn-sm" onClick={async () => { await voice.setMic(false); await call("seat", { action: "leave" }); }}>{t("rooms.leaveStage")}</button>
        </> : mine && (r.seatMode === "free"
          ? <button className="btn btn-primary btn-sm" onClick={() => call("seat", { action: "take" })}>{t("rooms.takeSeat")}</button>
          : <button className={`btn btn-sm ${mine.handRaisedAt ? "btn-primary" : ""}`} onClick={() => call("hand", { raised: !mine.handRaisedAt })}><Icon name="hand" size={16} /> {mine.handRaisedAt ? t("rooms.lowerHand") : t("rooms.raiseHand")}</button>)}
        <span className="row" style={{ gap: 2 }}>{REACTIONS.map((e) => <button key={e} className="icon-btn" style={{ fontSize: 18 }} onClick={() => call("react", { emoji: e })} aria-label={e}>{e}</button>)}</span>
        {mine && <button className="btn btn-ghost btn-sm" onClick={() => setModal("game")}><Icon name="game" size={16} /> {t("rooms.startGame")}</button>}
      </div>

      {snap.games.length > 0 && (
        <section className="card stack-1" style={{ marginTop: 12 }}>
          <b>{t("rooms.games")}</b>
          {snap.games.map((g) => (
            <div key={g.id} className="row between">
              <span className="small"><b>{t(`games.names.${g.game}`)}</b> · {t("rooms.vs", { a: g.players[0]?.displayName ?? "", b: g.players[1]?.displayName ?? "" })} · <span className="muted">{t(`games.status.${g.status}`)}</span></span>
              <button className="btn btn-sm" onClick={() => setWatching(g.id)}>{g.players.some((p) => p.id === myId) ? t("rooms.play") : t("rooms.watch")}</button>
            </div>
          ))}
        </section>
      )}

      <section className="card stack-1" style={{ marginTop: 12 }}>
        <b>{t("rooms.audience")} · {audience.length}</b>
        <div className="vr-audience">
          {audience.map((m) => (
            <button key={m.id} className="vr-person" onClick={() => m.id !== myId && setMenu(m)}>
              <Avatar src={m.avatarUrl} name={m.displayName} size={44} />
              <span className="xs ellipsis" style={{ maxWidth: 80 }}>{m.handRaisedAt && <Icon name="hand" size={12} />} {m.displayName}</span>
              {m.role === "moderator" && <span className="xs muted">{t("rooms.roles.moderator")}</span>}
              {canModerate && m.handRaisedAt && <span className="btn btn-primary btn-sm" role="button" onClick={(e) => { e.stopPropagation(); call("stage", { userId: m.id, action: "invite" }); }}>{t("rooms.bringUp")}</span>}
            </button>
          ))}
        </div>
      </section>

      {menu && <MemberMenu m={menu} room={r} myRole={me?.isAdmin ? "admin" : mine?.role ?? "member"} onClose={() => setMenu(null)} call={call} onGift={() => { setGiftTo(menu); setMenu(null); }} />}
      {modal === "invite" && <InviteModal roomId={id} onClose={() => setModal(null)} />}
      {modal === "settings" && <SettingsModal room={r} onClose={() => setModal(null)} onBanned={() => setModal("banned")} />}
      {modal === "banned" && <BannedModal roomId={id} onClose={() => setModal(null)} />}
      {modal === "game" && <GameModal roomId={id} others={members.filter((m) => m.id !== myId)} onClose={() => setModal(null)} onStarted={(sid) => { setModal(null); setWatching(sid); }} />}
      {watching && <Modal title={t("rooms.games")} onClose={() => setWatching(null)}><GamePanel id={watching} /></Modal>}
      {giftTo && <GiftPicker receiverId={giftTo.id} voiceRoomId={id} onClose={() => setGiftTo(null)} />}
    </main>
  );
}

function MemberMenu({ m, room, myRole, onClose, call, onGift }: { m: Member; room: RoomT; myRole: string; onClose: () => void; call: (path: string, body?: object, ok?: string) => Promise<boolean>; onGift: () => void }) {
  const { t } = useI18n();
  const rank = (r: string) => (r === "admin" ? 4 : r === "host" ? 3 : r === "moderator" ? 2 : 1);
  const mine = rank(myRole), theirs = rank(m.role);
  const isMod = mine >= 2, outranks = mine > theirs;
  const run = async (path: string, body: object, ok?: string) => { if (await call(path, body, ok)) onClose(); };
  return (
    <Modal title={m.displayName} onClose={onClose}>
      <div className="stack">
        <UserLine u={m} sub={t(`rooms.roles.${m.role}`)} />
        <Link to={`/u/${m.username}`} className="btn btn-ghost btn-block">{t("nav.profile")}</Link>
        {(m.seat !== null || m.id === room.hostId) && <button className="btn btn-block" onClick={onGift}><Icon name="gift" size={16} /> {t("rooms.gift")}</button>}
        {isMod && (m.seat === null
          ? <button className="btn btn-block" onClick={() => run("stage", { userId: m.id, action: "invite" })}>{t("rooms.bringUp")}</button>
          : outranks && <button className="btn btn-block" onClick={() => run("stage", { userId: m.id, action: "remove" })}>{t("rooms.moveDown")}</button>)}
        {isMod && outranks && <button className="btn btn-block" onClick={() => run("mute", { userId: m.id, muted: !m.mutedByMod })}><Icon name={m.mutedByMod ? "mic" : "mic-off"} size={16} /> {m.mutedByMod ? t("rooms.unmute") : t("rooms.mute")}</button>}
        {mine >= 3 && m.role !== "host" && <button className="btn btn-block" onClick={() => run("role", { userId: m.id, role: m.role === "moderator" ? "member" : "moderator" })}><Icon name="shield" size={16} /> {m.role === "moderator" ? t("rooms.removeMod") : t("rooms.makeMod")}</button>}
        {isMod && outranks && <div className="row">
          <button className="btn btn-ghost grow" onClick={() => run("kick", { userId: m.id, ban: false })}>{t("rooms.kick")}</button>
          <button className="btn btn-danger grow" onClick={() => confirm(`${t("rooms.ban")} ${m.displayName}?`) && run("kick", { userId: m.id, ban: true })}>{t("rooms.ban")}</button>
        </div>}
      </div>
    </Modal>
  );
}

function InviteModal({ roomId, onClose }: { roomId: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Card[]>([]);
  const [sent, setSent] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (q.trim().length < 2) { setItems([]); return; }
    const c = new AbortController();
    const h = setTimeout(() => api<{ items: Card[] }>("/search/users", { query: { q: q.trim(), limit: 8 }, signal: c.signal }).then((r) => setItems(r.items), () => {}), 250);
    return () => { clearTimeout(h); c.abort(); };
  }, [q]);
  const invite = async (u: Card) => {
    try { await api(`/rooms/${roomId}/invite`, { body: { userId: u.id } }); setSent((s) => new Set(s).add(u.id)); toast(t("rooms.inviteSent")); }
    catch (x) { toast(errorText(x, t)); }
  };
  return (
    <Modal title={t("rooms.inviteFriend")} onClose={onClose}>
      <div className="stack">
        <Field label={t("rooms.inviteUser")}><input className="input" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></Field>
        {items.map((u) => <div key={u.id} className="row between"><UserLine u={u} size={32} /><button className="btn btn-sm btn-primary" disabled={sent.has(u.id)} onClick={() => invite(u)}>{sent.has(u.id) ? <Icon name="check" size={16} /> : t("rooms.inviteFriend")}</button></div>)}
      </div>
    </Modal>
  );
}

function SettingsModal({ room, onClose, onBanned }: { room: RoomT; onClose: () => void; onBanned: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [title, setTitle] = useState(room.title);
  const [topic, setTopic] = useState(room.topic ?? "");
  const [isPrivate, setPrivate] = useState(room.isPrivate);
  const [seatCount, setSeats] = useState(room.seatCount);
  const [seatMode, setMode] = useState(room.seatMode);
  const [err, setErr] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api(`/rooms/${room.id}`, { method: "PATCH", body: { title: title.trim(), topic: topic.trim() || null, isPrivate, seatCount, seatMode } }); toast(t("rooms.saved")); onClose(); }
    catch (x) { setErr(errorText(x, t)); }
  };
  return (
    <Modal title={t("rooms.settings")} onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <Field label={t("rooms.titleField")} error={err}><input className="input" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label={t("rooms.topic")}><input className="input" maxLength={300} value={topic} onChange={(e) => setTopic(e.target.value)} /></Field>
        <Field label={t("rooms.seats")}><select className="select" value={seatCount} onChange={(e) => setSeats(Number(e.target.value))}>{[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
        <Field label={t("rooms.seatMode")}><select className="select" value={seatMode} onChange={(e) => setMode(e.target.value as "request" | "free")}><option value="request">{t("rooms.modeRequest")}</option><option value="free">{t("rooms.modeFree")}</option></select></Field>
        <label className="row between"><span>{t("rooms.private")}</span><input type="checkbox" className="switch" checked={isPrivate} onChange={(e) => setPrivate(e.target.checked)} /></label>
        <button className="btn btn-primary btn-block">{t("common.save")}</button>
        <button type="button" className="btn btn-ghost btn-block" onClick={onBanned}>{t("rooms.banned")}</button>
      </form>
    </Modal>
  );
}

function BannedModal({ roomId, onClose }: { roomId: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Card[] }>(`/rooms/${roomId}/banned`), [roomId]);
  const unban = (u: Card) => api(`/rooms/${roomId}/unban`, { body: { userId: u.id } }).then(s.reload, (x) => toast(errorText(x, t)));
  return (
    <Modal title={t("rooms.banned")} onClose={onClose}>
      <Async s={s}>{(d) => d.items.length === 0 ? <p className="muted small">{t("rooms.noBanned")}</p> : (
        <div className="stack-1">{d.items.map((u) => <div key={u.id} className="row between"><UserLine u={u} size={32} /><button className="btn btn-sm" onClick={() => unban(u)}>{t("rooms.unban")}</button></div>)}</div>
      )}</Async>
    </Modal>
  );
}

function GameModal({ roomId, others, onClose, onStarted }: { roomId: string; others: Member[]; onClose: () => void; onStarted: (sessionId: string) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [game, setGame] = useState("chess");
  const [busy, setBusy] = useState(false);
  const start = async (opponentId: string) => {
    setBusy(true);
    try { const r = await api<{ session: { id: string } }>(`/rooms/${roomId}/games`, { body: { slug: game, opponentId } }); onStarted(r.session.id); }
    catch (x) { toast(errorText(x, t)); setBusy(false); }
  };
  return (
    <Modal title={t("rooms.startGame")} onClose={onClose}>
      <div className="stack">
        <Field label={t("rooms.chooseGame")}><select className="select" value={game} onChange={(e) => setGame(e.target.value)}>{TURN_GAMES.map((g) => <option key={g} value={g}>{t(`games.names.${g}`)}</option>)}</select></Field>
        <b className="small">{t("rooms.chooseOpponent")}</b>
        {others.length === 0 ? <p className="muted small">{t("rooms.noOpponents")}</p> : others.map((m) => (
          <div key={m.id} className="row between"><UserLine u={m} size={32} /><button className="btn btn-sm btn-primary" disabled={busy} onClick={() => start(m.id)}>{t("games.challenge")}</button></div>
        ))}
      </div>
    </Modal>
  );
}
