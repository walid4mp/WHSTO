/**
 * صفحة غرفة اللعب الدائمة: المباراة الجارية أو الانتظار، الطابور، الأعضاء والمشاهدون، الدردشة والرموز والهدايا،
 * الصوت مع طلبات الميكروفون، وأدوات المالك والمشرفين. كل ما يتغير يصل لحظياً عبر قناة الغرفة،
 * ويُعاد الاشتراك وقراءة الحالة بعد عودة الاتصال.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n, useLocalized } from "../lib/i18n";
import { timeAgo } from "../lib/format";
import { getSocket } from "../lib/realtime";
import { useVoiceRoom } from "../lib/voice";
import { MOD_PERMS, loadGames, type Card, type MatchView, type ModPerm, type RoomFor, type RoomMember, type RoomMessage, type RoomSettings, type RoomSnapshot } from "../lib/games";
import { Async, Avatar, Empty, ErrorState, Field, Loading, Modal, Tabs, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import GiftPicker, { type Gift } from "../components/Gifts";
import { useFx, type GiftEvent } from "../components/motion";
import { giftAsset } from "../lib/svga";
import { MatchBoard, useMatch } from "../components/games/MatchBoard";
import { Countdown, JoinByCode, RoomSettingsFields, UserSearch } from "../components/games/RoomBits";
import { siteUrl } from "../lib/base";

type Ctx = {
  data: RoomFor; uid: string; can: (p: ModPerm) => boolean; isOwner: boolean; isMember: boolean;
  names: Map<string, string>; setData: (d: RoomFor) => void; reload: () => void;
  /** طلب على مسار الغرفة مع عرض الخطأ؛ يعيد النتيجة أو null */
  call: <T = unknown>(path: string, o?: { body?: unknown; method?: string }) => Promise<T | null>;
};
const EMOJIS = ["👏", "🔥", "😂", "😮", "❤️", "👍", "🎉", "😢"];
const QUICK = ["gg", "nice", "wow", "hurry", "thanks", "oops", "again", "good_luck", "well_played", "brb"] as const;

export default function GameRoom() {
  const { id = "" } = useParams();
  const { t } = useI18n();
  const { user } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const s = useAsync(() => api<RoomFor>(`/game-rooms/${id}`), [id]);
  const [closed, setClosed] = useState(false);
  const [subErr, setSubErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"queue" | "chat" | "members" | "spectators" | "results">("queue");
  const [modal, setModal] = useState<null | "settings" | "invite" | "leave">(null);
  const data = s.data;
  const uid = user?.id ?? "";
  const isMember = data?.me.state === "member";
  const perms = data?.me.perms ?? [];

  // قناة الغرفة: الاشتراك (حضور + تحديثات) وإعادته بعد عودة الاتصال أو تغيّر العضوية
  useEffect(() => {
    const so = getSocket();
    if (!so || !data || closed) return;
    const sub = () => so.emit("game:subscribe", { roomId: id }, (r: { ok: boolean; error?: string }) => setSubErr(r?.ok ? null : r?.error ?? "error"));
    sub();
    const mine = (p: { roomId?: string }) => p?.roomId === id;
    const onUpdate = (snap: RoomSnapshot) => { if (snap.id === id) s.setData((p) => (p ? { ...p, room: snap } : p)); };
    const onMe = (p: { roomId: string }) => { if (mine(p)) s.reload(); };
    const onTurn = (p: { roomId: string }) => { if (mine(p)) toast(t("gr.yourTurnSoon")); };
    const onKicked = (p: { roomId: string; reason: string }) => { if (mine(p) && p.reason !== "left") { toast(p.reason === "banned" ? t("gr.banned") : t("gr.kicked")); nav("/games?tab=rooms"); } };
    const onClosed = (p: { roomId: string }) => { if (mine(p)) setClosed(true); };
    const back = () => { sub(); s.reload(); };
    so.on("groom:update", onUpdate);
    so.on("groom:me", onMe);
    so.on("groom:requests", onMe);
    so.on("groom:partner", onMe);
    so.on("groom:turn", onTurn);
    so.on("groom:kicked", onKicked);
    so.on("groom:closed", onClosed);
    so.on("connect", back);
    return () => {
      so.off("groom:update", onUpdate); so.off("groom:me", onMe); so.off("groom:requests", onMe); so.off("groom:partner", onMe);
      so.off("groom:turn", onTurn); so.off("groom:kicked", onKicked); so.off("groom:closed", onClosed); so.off("connect", back);
      so.emit("game:unsubscribe", { roomId: id });
    };
  }, [id, !!data, isMember, closed]); // eslint-disable-line react-hooks/exhaustive-deps

  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of data?.room.members ?? []) m.set(x.id, x.displayName);
    for (const x of data?.room.spectators ?? []) if (x.displayName) m.set(x.id, x.displayName);
    for (const q of data?.room.queue ?? []) { if (q.user) m.set(q.user.id, q.user.displayName); if (q.partner) m.set(q.partner.id, q.partner.displayName); }
    return m;
  }, [data?.room]);

  const call = useCallback(async <T,>(path: string, o: { body?: unknown; method?: string } = {}): Promise<T | null> => {
    try { return await api<T>(`/game-rooms/${id}${path}`, { body: o.body ?? (o.method ? undefined : {}), method: o.method }); }
    catch (e) { toast(errorText(e, t)); return null; }
  }, [id, t, toast]);

  if (s.loading && !data) return <main className="page page-wide"><Loading /></main>;
  if (s.error || !data) {
    const code = s.error instanceof ApiError ? s.error.code : "";
    return (
      <main className="page stack">
        <ErrorState error={s.error} onRetry={s.reload} />
        {(code === "private_room" || code === "forbidden") && <div className="card stack-1"><b className="small">{t("gr.joinByCode")}</b><JoinByCode /></div>}
        <Link to="/games?tab=rooms" className="btn btn-ghost btn-sm" style={{ justifySelf: "center" }}>{t("common.back")}</Link>
      </main>
    );
  }
  if (closed) return <main className="page"><Empty icon="lock" title={t("gr.closed")} action={<Link to="/games?tab=rooms" className="btn">{t("common.back")}</Link>} /></main>;

  const ctx: Ctx = { data, uid, can: (p) => perms.includes(p), isOwner: data.room.ownerId === uid, isMember, names, setData: (d) => s.setData(d), reload: s.reload, call };
  const { room, me } = data;
  const pendingCount = data.requests.length + room.members.filter((m) => m.mic === "requested").length;
  return (
    <main className="page page-wide">
      <RoomHeader ctx={ctx} onModal={setModal} />
      {subErr && subErr !== "members_only" && <div className="alert alert-error">{errorText(new ApiError(403, subErr, subErr), t)}</div>}
      <JoinBanner ctx={ctx} />
      <PartnerBanner ctx={ctx} />
      <div className="room-layout">
        <section className="stack" style={{ minWidth: 0 }}>
          <MatchArea ctx={ctx} />
          {room.settings.effects && <EffectsLayer ctx={ctx} />}
          <VoiceBar ctx={ctx} />
        </section>
        <aside className="stack" style={{ minWidth: 0 }}>
          <Tabs value={tab} onChange={setTab} items={[
            ["queue", `${t("gr.queue")} (${room.queue.length})`], ["chat", t("gr.chat")],
            ["members", `${t("gr.members")}${pendingCount && (ctx.can("requests") || ctx.can("mic")) ? ` •${pendingCount}` : ""}`],
            ["spectators", `${t("gr.spectators")} (${room.spectatorCount})`], ["results", t("gr.results")],
          ]} />
          {tab === "queue" && <QueuePanel ctx={ctx} />}
          {tab === "chat" && <ChatPanel ctx={ctx} />}
          {tab === "members" && <MembersPanel ctx={ctx} onInvite={() => setModal("invite")} />}
          {tab === "spectators" && <SpectatorsPanel ctx={ctx} />}
          {tab === "results" && <ResultsPanel ctx={ctx} />}
        </aside>
      </div>
      {modal === "settings" && <SettingsModal ctx={ctx} onClose={() => setModal(null)} />}
      {modal === "invite" && <InviteModal ctx={ctx} onClose={() => setModal(null)} />}
      {modal === "leave" && <LeaveModal ctx={ctx} onClose={() => setModal(null)} onLeft={() => nav("/games?tab=rooms")} />}
      {me.state === "banned" && <div className="alert alert-error">{t("gr.banned")}</div>}
    </main>
  );
}

function RoomHeader({ ctx, onModal }: { ctx: Ctx; onModal: (m: "settings" | "invite" | "leave") => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const { room, code } = ctx.data;
  const [shownCode, setShownCode] = useState(code);
  useEffect(() => setShownCode(code), [code]);
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); toast(t("common.copied")); } catch { toast(text); } };
  const rotate = async () => { if (!confirm(t("gr.rotateConfirm"))) return; const r = await ctx.call<{ code: string }>("/code/rotate"); if (r) setShownCode(r.code); };
  const lock = async () => { await ctx.call("/lock", { body: { locked: room.status !== "locked" } }); };
  const closeRoom = async () => { if (confirm(t("gr.closeConfirm"))) await ctx.call("/close"); };
  const report = async () => { try { await api("/reports", { body: { targetType: "game_room", targetId: room.id, reason: "other" } }); toast(t("gr.reported")); } catch (e) { toast(errorText(e, t)); } };
  const acting = room.actingManagerId && room.actingManagerId !== room.ownerId ? ctx.names.get(room.actingManagerId) : null;
  return (
    <div className="card stack-1" style={{ marginBottom: "var(--s2)" }}>
      <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
        <div className="stack-1" style={{ minWidth: 0 }}>
          <h1 className="h3 ellipsis" style={{ margin: 0 }}>{room.title}</h1>
          <div className="row xs muted" style={{ flexWrap: "wrap", gap: 6 }}>
            <span>{room.gameName ? L(room.gameName) : t(`games.names.${room.game}`)} · {t(`gr.modes.${room.settings.mode}`)}</span>
            <span className={`badge ${room.isPublic ? "badge-blue" : ""}`}><Icon name={room.isPublic ? "globe" : "lock"} size={12} /> {room.isPublic ? t("gr.public") : t("gr.private")}</span>
            {room.status === "locked" && <span className="badge badge-warning">{t("gr.locked")}</span>}
            <span className="badge">{t("gr.membersN", { n: room.members.length })}</span>
            <span className="badge">{t("gr.spectatorsN", { n: room.spectatorCount })}</span>
            <span className="badge">{t("gr.matchesPlayed", { n: room.matchesPlayed })}</span>
            <span className="row-2"><Avatar src={room.owner?.avatarUrl} name={room.owner?.displayName} size={18} />{room.owner?.displayName} · {t("gr.owner")}</span>
            {acting && <span className="badge badge-gold">{t("gr.actingManager")}: {acting}</span>}
          </div>
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          {ctx.can("requests") && <button className="btn btn-sm" onClick={() => onModal("invite")}><Icon name="plus" size={16} /> {t("gr.invite")}</button>}
          {ctx.can("manage") && <button className="btn btn-sm" onClick={() => onModal("settings")}><Icon name="settings" size={16} /> {t("gr.settings")}</button>}
          {ctx.can("manage") && <button className="btn btn-ghost btn-sm" onClick={lock}><Icon name="lock" size={16} /> {room.status === "locked" ? t("gr.unlock") : t("gr.lock")}</button>}
          {ctx.isOwner && <button className="btn btn-ghost btn-sm" onClick={closeRoom}>{t("gr.close")}</button>}
          {ctx.isMember && <button className="btn btn-ghost btn-sm" onClick={() => onModal("leave")}><Icon name="logout" size={16} /> {t("gr.leave")}</button>}
          {!ctx.isOwner && <button className="icon-btn" title={t("gr.reportRoom")} aria-label={t("gr.reportRoom")} onClick={report}><Icon name="flag" size={18} /></button>}
        </div>
      </div>
      {shownCode && (
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          <span className="small muted">{t("gr.code")}:</span><b dir="ltr" style={{ letterSpacing: 3 }}>{shownCode}</b>
          <button className="btn btn-ghost btn-sm" onClick={() => copy(shownCode)}><Icon name="link" size={14} /> {t("gr.copyCode")}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => copy(siteUrl(`/games/rooms/${room.id}`))}>{t("gr.copyLink")}</button>
          {ctx.isOwner && <button className="btn btn-ghost btn-sm" onClick={rotate}>{t("gr.rotateCode")}</button>}
        </div>
      )}
    </div>
  );
}

/** لغير الأعضاء: الانضمام أو طلبه، أو قبول الدعوة */
function JoinBanner({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const { me, room } = ctx.data;
  const [busy, setBusy] = useState(false);
  if (me.state === "member" || me.state === "banned") return null;
  const join = async () => { setBusy(true); const r = await ctx.call<RoomFor>("/join"); if (r) ctx.setData(r); setBusy(false); };
  const respond = async (accept: boolean) => { setBusy(true); const r = await ctx.call<RoomFor | { ok: true }>("/invite/respond", { body: { accept } }); if (r && "room" in r) ctx.setData(r); else ctx.reload(); setBusy(false); };
  if (me.state === "invited") return (
    <div className="alert alert-success row between" style={{ flexWrap: "wrap" }}><span>{t("gr.invitedYou")}</span>
      <span className="row"><button className="btn btn-primary btn-sm" disabled={busy} onClick={() => respond(true)}>{t("gr.acceptInvite")}</button><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => respond(false)}>{t("gr.decline")}</button></span>
    </div>
  );
  if (me.state === "requested") return <div className="alert alert-info">{t("gr.requested")}</div>;
  const policy = room.settings.joinPolicy;
  return (
    <div className="alert alert-info row between" style={{ flexWrap: "wrap" }}>
      <span>{t("gr.notMember")}{policy === "invite" ? ` · ${t("gr.inviteOnly")}` : ""}</span>
      {policy !== "invite" && room.status === "open" && <button className="btn btn-primary btn-sm" disabled={busy} onClick={join}>{policy === "open" ? t("gr.join") : t("gr.requestJoin")}</button>}
    </div>
  );
}

function PartnerBanner({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const from = ctx.data.me.partnerRequestFrom;
  if (!from) return null;
  const answer = async (accept: boolean) => { const r = await ctx.call<RoomFor>("/queue/partner", { body: { accept } }); if (r) ctx.setData(r); };
  return (
    <div className="alert alert-success row between" style={{ flexWrap: "wrap" }}>
      <span>{t("gr.partnerRequest", { name: ctx.names.get(from) ?? "" })}</span>
      <span className="row"><button className="btn btn-primary btn-sm" onClick={() => answer(true)}>{t("gr.accept")}</button><button className="btn btn-ghost btn-sm" onClick={() => answer(false)}>{t("gr.decline")}</button></span>
    </div>
  );
}

/** المباراة الجارية (أو آخر مباراة حتى تبدأ التالية) مع أدوات الإيقاف والبديل */
function MatchArea({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const { room } = ctx.data;
  const live = room.match && (room.match.status === "playing" || room.match.status === "waiting") ? room.match : null;
  const [shown, setShown] = useState<string | null>(live?.id ?? null);
  useEffect(() => { if (live?.id) setShown(live.id); }, [live?.id]);
  const participant = !!live && live.players.some((p) => p.id === ctx.uid || p.controllerId === ctx.uid);
  const hidden = !!live && live.state === null && !participant;
  const m = useMatch(hidden ? null : shown, { roomId: room.id, initial: live });
  const [subFor, setSubFor] = useState<number | null>(null);
  const v = m.view;
  const start = async () => { await ctx.call<{ sessionId: string }>("/start"); };
  const pause = async () => { await ctx.call(v?.pausedAt ? "/resume" : "/pause"); };
  const away = live && v && v.status === "playing" ? v.players.filter((p) => !p.online && !p.controllerId) : [];
  const nextNames = room.nextUp.map((u) => (u === ctx.uid ? t("gr.you") : ctx.names.get(u) ?? "…"));
  return (
    <div className="card stack">
      <div className="row between" style={{ flexWrap: "wrap", gap: 6 }}>
        <b>{live ? t("gr.liveMatch") : t("gr.noMatch")}</b>
        <span className="row" style={{ gap: 6 }}>
          {live && v?.status === "playing" && ctx.can("manage") && <button className="btn btn-ghost btn-sm" onClick={pause}>{v.pausedAt ? t("gr.resume") : t("gr.pause")}</button>}
          {!live && ctx.can("queue") && <button className="btn btn-primary btn-sm" onClick={start}><Icon name="play" size={16} /> {t("gr.start")}</button>}
        </span>
      </div>
      {!live && (
        <div className="small muted stack-1">
          {room.nextStartAt && <b className="row" style={{ color: "var(--text)" }}><Icon name="clock" size={16} /> <Countdown at={room.nextStartAt} label={(s) => t("gr.startsIn", { s })} /></b>}
          {nextNames.length > 0 ? <span>{t("gr.next")}: {nextNames.join("، ")}</span> : <span>{t("gr.queueEmpty")}</span>}
        </div>
      )}
      {hidden ? <div className="alert alert-info">{t("gr.boardHidden")}</div> : shown ? <MatchBoard m={m} names={ctx.names} /> : null}
      {away && away.length > 0 && ctx.can("manage") && (
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          {away.map((p) => <button key={p.seat} className="btn btn-sm" onClick={() => setSubFor(p.seat)}>{t("gr.substitute")} · {p.displayName}</button>)}
        </div>
      )}
      {subFor !== null && v && <SubstituteModal ctx={ctx} seat={subFor} v={v} onClose={() => setSubFor(null)} />}
    </div>
  );
}

function SubstituteModal({ ctx, seat, v, onClose }: { ctx: Ctx; seat: number; v: MatchView; onClose: () => void }) {
  const { t } = useI18n();
  const playing = new Set(v.players.flatMap((p) => [p.id, p.controllerId ?? p.id]));
  const present = ctx.data.room.spectators.filter((s) => !playing.has(s.id) && s.displayName);
  const pick = async (userId: string) => { if (await ctx.call("/substitute", { body: { seat, userId } })) onClose(); };
  return (
    <Modal title={t("gr.chooseSubstitute")} onClose={onClose}>
      <div className="stack-1">
        {present.length === 0 ? <Empty icon="users" title={t("gr.noSubstitutes")} /> : present.map((s) => (
          <button key={s.id} className="card row between" style={{ cursor: "pointer", color: "inherit", textAlign: "start" }} onClick={() => pick(s.id)}>
            <span className="row-2"><Avatar src={s.avatarUrl} name={s.displayName} size={32} /><b className="small">{s.displayName}</b></span>
            {s.member ? <span className="badge">{t("gr.member")}</span> : <span className="badge">{t("gr.guest")}</span>}
          </button>
        ))}
      </div>
    </Modal>
  );
}

/** رموز عائمة فوق اللوحة (تصل لكل الحاضرين ولا تُخزن) والهدايا المتحركة */
function EffectsLayer({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const toast = useToast();
  const fx = useFx();
  const [items, setItems] = useState<Array<{ key: number; emoji?: string; icon?: string; x: number; label?: string }>>([]);
  useEffect(() => {
    const so = getSocket();
    const add = (it: { emoji?: string; icon?: string; label?: string }) => {
      const key = Date.now() + Math.random();
      setItems((x) => [...x.slice(-20), { ...it, key, x: 10 + Math.random() * 80 }]);
      window.setTimeout(() => setItems((x) => x.filter((i) => i.key !== key)), 2600);
    };
    const onEmoji = (p: { emoji: string }) => add({ emoji: p.emoji });
    // الهدية تمر بالمسرح المركزي (حركة SVGA + شريط المرسل/المستلم) مثل البث والغرف الصوتية
    const onGift = (p: GiftEvent) => fx.play(p);
    so?.on("groom:emoji", onEmoji);
    so?.on("groom:gift", onGift);
    return () => { so?.off("groom:emoji", onEmoji); so?.off("groom:gift", onGift); };
  }, [ctx.data.room.id]);
  const send = async (emoji: string) => {
    try { await api(`/game-rooms/${ctx.data.room.id}/emoji`, { body: { emoji } }); } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <div className="card" style={{ position: "relative", overflow: "visible" }}>
      <div className="float-layer" aria-hidden="true">
        {items.map((i) => <span key={i.key} className="float-item" style={{ insetInlineStart: `${i.x}%` }}>{i.emoji ?? <img src={i.icon} alt="" width={44} height={44} />}{i.label && <small>{i.label}</small>}</span>)}
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 4, justifyContent: "center" }}>
        {EMOJIS.map((e) => <button key={e} className="emoji-btn" aria-label={e} onClick={() => send(e)}>{e}</button>)}
      </div>
    </div>
  );
}

/** الصوت داخل الغرفة (LiveKit): الاستماع للجميع، والكلام حسب الإعدادات وموافقة المشرف */
function VoiceBar({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const toast = useToast();
  const { room, me } = ctx.data;
  const [rtc, setRtc] = useState<{ url: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const voice = useVoiceRoom(rtc);
  const off = room.settings.voice === "off";
  useEffect(() => { if (off) setRtc(null); }, [off]);
  if (off) return <div className="small muted"><Icon name="mic-off" size={14} /> {t("gr.voiceOff")}</div>;
  const join = async () => {
    setBusy(true);
    const r = await ctx.call<{ rtc: { url: string; token: string }; canSpeak: boolean }>("/voice");
    if (r) setRtc(r.rtc);
    setBusy(false);
  };
  const toggleMic = async () => { if (!(await voice.setMic(!voice.micOn))) toast(t("rtc.micDenied")); };
  const requestMic = async () => { await ctx.call("/mic/request"); ctx.reload(); };
  const connected = voice.state === "connected" || voice.state === "reconnecting";
  return (
    <div className="card row between" style={{ flexWrap: "wrap", gap: 8 }}>
      <div ref={voice.audioBox} style={{ display: "none" }} />
      <span className="row-2 small"><Icon name="headphones" size={18} /> <b>{t("gr.voice")}</b>
        {rtc && <span className={`badge ${connected ? "badge-success" : voice.state === "error" ? "badge-danger" : ""}`}>{connected ? (voice.canPublish ? (voice.micOn ? t("gr.micGranted") : t("gr.voice")) : t("gr.listening")) : voice.state === "error" ? t("rtc.failed") : t("common.loading")}</span>}
      </span>
      <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {!rtc ? <button className="btn btn-primary btn-sm" disabled={busy} onClick={join}><Icon name="headphones" size={16} /> {t("gr.joinVoice")}</button> : <>
          {voice.audioBlocked && <button className="btn btn-primary btn-sm" onClick={voice.unlockAudio}><Icon name="volume" size={16} /> {t("rtc.unmuteAudio")}</button>}
          {voice.canPublish ? <button className={`btn btn-sm ${voice.micOn ? "btn-primary" : ""}`} onClick={toggleMic} aria-pressed={voice.micOn}><Icon name={voice.micOn ? "mic" : "mic-off"} size={16} /></button>
            : ctx.isMember && room.settings.voice === "approval" && (me.mic === "requested" ? <span className="badge">{t("gr.micRequested")}</span> : <button className="btn btn-sm" onClick={requestMic}><Icon name="hand" size={16} /> {t("gr.requestMic")}</button>)}
          <button className="btn btn-ghost btn-sm" onClick={() => setRtc(null)}>{t("gr.leaveVoice")}</button>
        </>}
      </span>
      {connected && voice.speaking.size > 0 && <div className="xs muted" style={{ flexBasis: "100%" }}>{[...voice.speaking].map((u) => ctx.names.get(u) ?? "").filter(Boolean).join("، ")} 🔊</div>}
    </div>
  );
}

function QueuePanel({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const { room } = ctx.data;
  const st = room.settings;
  const [choose, setChoose] = useState(false);
  const mine = room.queue.find((q) => q.userId === ctx.uid || q.partnerId === ctx.uid);
  const join = async (partnerId?: string) => { const r = await ctx.call<RoomFor>("/queue", { body: partnerId ? { partnerId } : {} }); if (r) ctx.setData(r); setChoose(false); };
  const leave = async () => { const r = await ctx.call<RoomFor>("/queue", { method: "DELETE" }); if (r) ctx.setData(r); };
  const moveTo = (userId: string, toPos: number) => ctx.call(`/queue/${userId}`, { body: { toPos } });
  const remove = (userId: string) => ctx.call(`/queue/${userId}`, { method: "DELETE" });
  const others = room.members.filter((m) => m.id !== ctx.uid && !room.queue.some((q) => q.userId === m.id || q.partnerId === m.id));
  const canSolo = st.queueJoin !== "pair";
  const canPair = st.allowPartners && st.queueJoin !== "single";
  return (
    <div className="stack-1">
      {ctx.isMember && (mine ? (
        <div className="card row between" style={{ flexWrap: "wrap" }}>
          <span className="small">{t("gr.inQueue", { n: mine.pos })}{mine.partnerId && !mine.partnerAccepted && mine.userId === ctx.uid ? ` · ${t("gr.partnerPending", { name: mine.partner?.displayName ?? "" })}` : ""}</span>
          <button className="btn btn-ghost btn-sm" onClick={leave}>{t("gr.leaveQueue")}</button>
        </div>
      ) : (
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          {canSolo && <button className="btn btn-primary btn-sm" onClick={() => join()}>{t("gr.joinQueue")}</button>}
          {canPair && <button className="btn btn-sm" onClick={() => setChoose(!choose)} aria-expanded={choose}>{t("gr.joinWithPartner")}</button>}
        </div>
      ))}
      {choose && (
        <div className="card stack-1">
          <span className="xs muted">{t("gr.choosePartner")}</span>
          {others.length === 0 ? <span className="small muted">—</span> : others.map((m) => (
            <button key={m.id} className="row between" style={{ cursor: "pointer", color: "inherit", background: "none", border: 0, padding: 4 }} onClick={() => join(m.id)}>
              <span className="row-2"><Avatar src={m.avatarUrl} name={m.displayName} size={28} online={m.online} /><span className="small">{m.displayName}</span></span><Icon name="plus" size={16} />
            </button>
          ))}
        </div>
      )}
      {room.queue.length === 0 ? <p className="small muted">{t("gr.queueEmpty")}</p> : room.queue.map((q, i) => (
        <div key={q.userId} className={`card row between queue-row ${q.next ? "is-next" : ""}`}>
          <span className="row-2" style={{ minWidth: 0 }}>
            <b className="small" style={{ width: 22 }}>{q.pos}</b>
            <Avatar src={q.user?.avatarUrl} name={q.user?.displayName} size={28} />
            <span className="small ellipsis">{q.user?.displayName}{q.partner ? ` + ${q.partner.displayName}` : ""}{q.partnerId && !q.partnerAccepted ? " …" : ""}</span>
          </span>
          <span className="row" style={{ gap: 4 }}>
            {q.next && <span className="badge badge-success">{t("gr.next")}</span>}
            {!q.online && <span className="badge">{t("gr.offline")}</span>}
            {ctx.can("queue") && <>
              <button className="icon-btn" aria-label={t("gr.moveUp")} title={t("gr.moveUp")} disabled={i === 0} onClick={() => moveTo(q.userId, q.pos - 1)}>↑</button>
              <button className="icon-btn" aria-label={t("gr.moveDown")} title={t("gr.moveDown")} disabled={i === room.queue.length - 1} onClick={() => moveTo(q.userId, q.pos + 1)}>↓</button>
              <button className="icon-btn" aria-label={t("gr.remove")} title={t("gr.remove")} onClick={() => remove(q.userId)}><Icon name="x" size={16} /></button>
            </>}
          </span>
        </div>
      ))}
    </div>
  );
}

function useGiftNames() {
  const s = useAsync(() => api<{ items: Gift[] }>("/gifts"), []);
  return useMemo(() => new Map((s.data?.items ?? []).map((g) => [g.slug, g])), [s.data]);
}

function ChatPanel({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const roomId = ctx.data.room.id;
  const [items, setItems] = useState<RoomMessage[]>([]);
  const [state, setState] = useState<{ loading: boolean; error: unknown; more: boolean }>({ loading: true, error: null, more: true });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [giftTo, setGiftTo] = useState<string | null>(null);
  const [pickGift, setPickGift] = useState(false);
  const [reactFor, setReactFor] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const gifts = useGiftNames();
  const games = useAsync(loadGames, []);
  const game = games.data?.items.find((g) => g.slug === ctx.data.room.game);
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try { const r = await api<{ items: RoomMessage[] }>(`/game-rooms/${roomId}/messages`); setItems(r.items); setState({ loading: false, error: null, more: r.items.length >= 50 }); }
    catch (e) { setState({ loading: false, error: e, more: false }); }
  }, [roomId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const so = getSocket();
    const near = () => { const el = list.current; return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120; };
    const onMsg = (m: RoomMessage) => {
      if (m.roomId !== roomId) return;
      const stick = near();
      setItems((x) => (x.some((y) => y.id === m.id) ? x : [...x, m]));
      if (stick) requestAnimationFrame(() => list.current?.scrollTo({ top: list.current.scrollHeight }));
    };
    const onDel = (p: { messageId: string }) => setItems((x) => x.map((m) => (m.id === p.messageId ? { ...m, body: null, deletedAt: new Date().toISOString() } : m)));
    const onReact = (p: { messageId: string; reactions: Record<string, string[]> }) => setItems((x) => x.map((m) => (m.id === p.messageId ? { ...m, reactions: p.reactions } : m)));
    so?.on("groom:message", onMsg);
    so?.on("groom:message_deleted", onDel);
    so?.on("groom:reaction", onReact);
    so?.on("connect", load);
    return () => { so?.off("groom:message", onMsg); so?.off("groom:message_deleted", onDel); so?.off("groom:reaction", onReact); so?.off("connect", load); };
  }, [roomId, load]);
  useEffect(() => { if (!state.loading) list.current?.scrollTo({ top: list.current.scrollHeight }); }, [state.loading]);
  const earlier = async () => {
    if (!items.length) return;
    try {
      const r = await api<{ items: RoomMessage[] }>(`/game-rooms/${roomId}/messages`, { query: { before: items[0].createdAt } });
      setItems((x) => [...r.items.filter((m) => !x.some((y) => y.id === m.id)), ...x]);
      if (r.items.length < 50) setState((s) => ({ ...s, more: false }));
    } catch (e) { toast(errorText(e, t)); }
  };
  const post = async (kind: "text" | "quick" | "emoji", body: string) => {
    setBusy(true);
    try {
      const r = await api<{ message: RoomMessage }>(`/game-rooms/${roomId}/messages`, { body: { kind, body } });
      setItems((x) => (x.some((y) => y.id === r.message.id) ? x : [...x, r.message]));
      requestAnimationFrame(() => list.current?.scrollTo({ top: list.current.scrollHeight }));
      return true;
    } catch (e) { toast(errorText(e, t)); return false; }
    finally { setBusy(false); }
  };
  const sendText = async () => { const b = text.trim(); if (!b) return; if (await post("text", b)) setText(""); };
  const react = async (mid: string, emoji: string) => {
    setReactFor(null);
    try { const r = await api<{ reactions: Record<string, string[]> }>(`/game-rooms/${roomId}/messages/${mid}/react`, { body: { emoji } }); setItems((x) => x.map((m) => (m.id === mid ? { ...m, reactions: r.reactions } : m))); }
    catch (e) { toast(errorText(e, t)); }
  };
  const del = async (mid: string) => { if (confirm(`${t("gr.deleteMsg")}؟`)) await ctx.call(`/messages/${mid}`, { method: "DELETE" }); };
  const me = ctx.data.me;
  const muted = !!me.chatMutedUntil && new Date(me.chatMutedUntil).getTime() > Date.now();
  const st = ctx.data.room.settings;
  const giftsOn = st.gifts && game?.features?.gifts !== false;
  const body = (m: RoomMessage) => {
    if (m.deletedAt) return <i className="faint">{t("gr.msgDeleted")}</i>;
    if (m.kind === "system") return <i className="muted">{m.body === "joined" ? t("gr.sys.joined", { name: ctx.names.get(String(m.data.userId)) ?? "…" }) : m.body}</i>;
    if (m.kind === "quick") return <span className="badge badge-purple">{t(`gr.quick.${m.body}`)}</span>;
    if (m.kind === "emoji") return <span style={{ fontSize: 28 }}>{m.body}</span>;
    if (m.kind === "gift") {
      const g = gifts.get(m.body ?? "");
      return <span className="row-2">{g && <img src={giftAsset(g.iconUrl) ?? ""} alt="" width={28} height={28} />}<span>{t("gr.giftMsg", { gift: g ? L(g.name) : m.body ?? "", n: Number(m.data.quantity ?? 1), to: ctx.names.get(String(m.data.receiverId)) ?? "…" })}</span></span>;
    }
    return <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{m.body}</span>;
  };
  return (
    <div className="stack-1">
      <div ref={list} className="room-chat-list" aria-live="polite">
        {state.loading && !items.length ? <Loading lines={2} /> : state.error ? <ErrorState error={state.error} onRetry={load} /> : items.length === 0 ? <p className="small muted" style={{ textAlign: "center" }}>{t("gr.noMessages")}</p> : <>
          {state.more && <button className="btn btn-ghost btn-sm" style={{ justifySelf: "center" }} onClick={earlier}>{t("gr.earlier")}</button>}
          {items.map((m) => (
            <div key={m.id} className={`msg ${m.kind === "system" ? "msg-sys" : ""} ${m.userId === ctx.uid ? "msg-mine" : ""}`}>
              {m.user && <Avatar src={m.user.avatarUrl} name={m.user.displayName} size={28} />}
              <div className="grow" style={{ minWidth: 0 }}>
                {m.user && <div className="xs"><b>{m.user.displayName}</b> <span className="faint">{timeAgo(m.createdAt, t)}</span></div>}
                <div className="small">{body(m)}</div>
                {Object.keys(m.reactions ?? {}).length > 0 && (
                  <div className="row" style={{ gap: 4, flexWrap: "wrap", marginTop: 2 }}>
                    {Object.entries(m.reactions).map(([e, us]) => <button key={e} className={`react-chip ${us.includes(ctx.uid) ? "on" : ""}`} onClick={() => react(m.id, e)}>{e} {us.length}</button>)}
                  </div>
                )}
                {reactFor === m.id && <div className="row" style={{ gap: 2, flexWrap: "wrap" }}>{EMOJIS.map((e) => <button key={e} className="emoji-btn sm" onClick={() => react(m.id, e)}>{e}</button>)}</div>}
              </div>
              {m.kind !== "system" && !m.deletedAt && (
                <span className="msg-tools">
                  <button className="icon-btn" aria-label={t("gr.react")} title={t("gr.react")} onClick={() => setReactFor(reactFor === m.id ? null : m.id)}><Icon name="smile" size={16} /></button>
                  {(m.userId === ctx.uid || ctx.can("mute")) && <button className="icon-btn" aria-label={t("gr.deleteMsg")} title={t("gr.deleteMsg")} onClick={() => del(m.id)}><Icon name="trash" size={16} /></button>}
                </span>
              )}
            </div>
          ))}
        </>}
      </div>
      {muted ? <div className="alert alert-info">{t("gr.chatMuted")}</div> : st.chat === "off" && st.adminLocks?.chat ? <div className="alert alert-info">{t("errors.chat_locked")}</div> : st.chat === "off" && !ctx.can("mute") ? <div className="alert alert-info">{t("errors.chat_off")}</div> : <>
        <div className="row" style={{ gap: 4, overflowX: "auto", paddingBottom: 2 }}>
          {QUICK.map((k) => <button key={k} className="chip" style={{ flex: "none" }} disabled={busy} onClick={() => post("quick", k)}>{t(`gr.quick.${k}`)}</button>)}
        </div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); void sendText(); }}>
          <input className="input grow" value={text} maxLength={500} placeholder={t("gr.typeMessage")} aria-label={t("gr.typeMessage")} onChange={(e) => setText(e.target.value)} />
          {giftsOn && ctx.data.room.members.length > 1 && <button type="button" className="icon-btn" aria-label={t("gr.sendGift")} title={t("gr.sendGift")} onClick={() => setPickGift(true)}><Icon name="gift" /></button>}
          <button className="btn btn-primary" disabled={busy || !text.trim()} aria-label={t("common.send")}><Icon name="send" size={18} /></button>
        </form>
        <div className="row" style={{ gap: 2, flexWrap: "wrap" }}>{EMOJIS.map((e) => <button key={e} className="emoji-btn sm" disabled={busy} onClick={() => post("emoji", e)}>{e}</button>)}</div>
      </>}
      {pickGift && !giftTo && (
        <Modal title={t("gr.sendGift")} onClose={() => setPickGift(false)}>
          <div className="stack-1">{ctx.data.room.members.filter((m) => m.id !== ctx.uid).map((m) => (
            <button key={m.id} className="card row between" style={{ cursor: "pointer", color: "inherit", textAlign: "start" }} onClick={() => setGiftTo(m.id)}>
              <span className="row-2"><Avatar src={m.avatarUrl} name={m.displayName} size={32} online={m.present} /><b className="small">{m.displayName}</b></span><Icon name="gift" size={18} />
            </button>
          ))}</div>
        </Modal>
      )}
      {giftTo && <GiftPicker receiverId={giftTo} gameRoomId={roomId} onClose={() => { setGiftTo(null); setPickGift(false); }} />}
    </div>
  );
}

function roleBadge(t: (k: string) => string, role: RoomMember["role"]) {
  return role === "owner" ? <span className="badge badge-gold"><Icon name="crown" size={12} /> {t("gr.owner")}</span> : role === "moderator" ? <span className="badge badge-gold">{t("gr.moderator")}</span> : null;
}

function MembersPanel({ ctx, onInvite }: { ctx: Ctx; onInvite: () => void }) {
  const { t } = useI18n();
  const { room, requests, invites } = ctx.data;
  const [sel, setSel] = useState<RoomMember | null>(null);
  const answer = async (userId: string, accept: boolean) => { if (await ctx.call(`/requests/${userId}`, { body: { accept } })) ctx.reload(); };
  const micReqs = room.members.filter((m) => m.mic === "requested");
  const grant = async (userId: string, grant: boolean) => { await ctx.call(`/mic/${userId}`, { body: { grant } }); };
  return (
    <div className="stack-1">
      {ctx.can("requests") && <button className="btn btn-sm" style={{ justifySelf: "start" }} onClick={onInvite}><Icon name="plus" size={16} /> {t("gr.invite")}</button>}
      {ctx.can("requests") && requests.length > 0 && (
        <div className="card stack-1">
          <b className="small">{t("gr.requests")}</b>
          {requests.map((u) => (
            <div key={u.id} className="row between">
              <span className="row-2"><Avatar src={u.avatarUrl} name={u.displayName} size={28} /><span className="small">{u.displayName}</span></span>
              <span className="row" style={{ gap: 4 }}><button className="btn btn-primary btn-sm" onClick={() => answer(u.id, true)}>{t("gr.accept")}</button><button className="btn btn-ghost btn-sm" onClick={() => answer(u.id, false)}>{t("gr.reject")}</button></span>
            </div>
          ))}
        </div>
      )}
      {ctx.can("mic") && micReqs.length > 0 && (
        <div className="card stack-1">
          <b className="small">{t("gr.micRequests")}</b>
          {micReqs.map((u) => (
            <div key={u.id} className="row between">
              <span className="row-2"><Avatar src={u.avatarUrl} name={u.displayName} size={28} /><span className="small">{u.displayName}</span></span>
              <span className="row" style={{ gap: 4 }}><button className="btn btn-primary btn-sm" onClick={() => grant(u.id, true)}>{t("gr.grantMic")}</button><button className="btn btn-ghost btn-sm" onClick={() => grant(u.id, false)}>{t("gr.reject")}</button></span>
            </div>
          ))}
        </div>
      )}
      {ctx.can("requests") && invites.length > 0 && <p className="xs muted">{t("gr.pendingInvites")}: {invites.map((u) => u.displayName).join("، ")}</p>}
      {room.members.map((m) => (
        <div key={m.id} className="card row between">
          <span className="row-2" style={{ minWidth: 0 }}>
            <Avatar src={m.avatarUrl} name={m.displayName} size={32} online={m.present} />
            <span style={{ minWidth: 0 }}>
              <b className="small ellipsis" style={{ display: "block" }}>{m.displayName}{m.id === ctx.uid && <span className="faint"> · {t("gr.you")}</span>}</b>
              <span className="row xs muted" style={{ gap: 4, flexWrap: "wrap" }}>
                {roleBadge(t, m.role)}
                {m.id === room.actingManagerId && m.role !== "owner" && <span className="badge badge-gold">{t("gr.actingManager")}</span>}
                {m.id === room.settings.successorId && <span className="badge">{t("gr.successor")}</span>}
                <span>{t("gr.wins", { n: m.wins })}</span>
                {m.mic === "granted" && !m.micMuted && <Icon name="mic" size={14} />}
                {m.micMuted && <Icon name="mic-off" size={14} />}
                {m.chatMuted && <span className="badge">{t("gr.chatMuted")}</span>}
                {!m.online && <span>{t("gr.offline")}</span>}
              </span>
            </span>
          </span>
          {m.id !== ctx.uid && (ctx.isOwner || MOD_PERMS.some((p) => ctx.can(p))) && <button className="icon-btn" aria-label={t("gr.manage")} title={t("gr.manage")} onClick={() => setSel(m)}><Icon name="more" size={18} /></button>}
        </div>
      ))}
      {sel && <MemberActions ctx={ctx} m={room.members.find((x) => x.id === sel.id) ?? sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function MemberActions({ ctx, m, onClose }: { ctx: Ctx; m: RoomMember; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { room } = ctx.data;
  const [perms, setPerms] = useState<ModPerm[] | null>(null);
  const done = () => { toast(t("common.done")); };
  const isOwnerTarget = m.id === room.ownerId;
  const canKick = ctx.can("kick") && !isOwnerTarget && (m.role !== "moderator" || ctx.isOwner);
  const run = async (path: string, body: unknown, after?: () => void) => { if (await ctx.call(path, { body })) { done(); after?.(); } };
  const kick = (ban: boolean) => { if (confirm(t(ban ? "gr.banConfirm" : "gr.kickConfirm", { name: m.displayName }))) void run(`/members/${m.id}/kick`, { ban }, onClose); };
  const transfer = () => { if (confirm(t("gr.transferConfirm", { name: m.displayName }))) void run("/transfer", { userId: m.id }, () => { ctx.reload(); onClose(); }); };
  return (
    <Modal title={m.displayName} onClose={onClose}>
      <div className="stack-1">
        {ctx.can("mic") && !isOwnerTarget && <>
          <button className="btn btn-sm" onClick={() => run(`/mic/${m.id}`, { grant: m.mic !== "granted" })}>{m.mic === "granted" ? t("gr.revokeMic") : t("gr.grantMic")}</button>
          <button className="btn btn-sm" onClick={() => run(`/mic/${m.id}`, { muted: !m.micMuted })}>{m.micMuted ? t("gr.unmuteMic") : t("gr.muteMic")}</button>
        </>}
        {ctx.can("mute") && !isOwnerTarget && <button className="btn btn-sm" onClick={() => run(`/members/${m.id}/mute`, { minutes: m.chatMuted ? 0 : 10 })}>{m.chatMuted ? t("gr.unmuteChat") : t("gr.muteChat")}</button>}
        {ctx.can("queue") && !room.queue.some((q) => q.userId === m.id || q.partnerId === m.id) && <button className="btn btn-sm" onClick={() => run(`/queue/${m.id}`, {})}>{t("gr.joinQueue")}</button>}
        {ctx.isOwner && !isOwnerTarget && (perms === null ? (
          m.role === "moderator"
            ? <button className="btn btn-sm" onClick={() => run(`/members/${m.id}/role`, { role: "member", perms: [] })}>{t("gr.removeModerator")}</button>
            : <button className="btn btn-sm" onClick={() => setPerms(["requests", "spectators", "queue", "mute", "mic"])}>{t("gr.makeModerator")}</button>
        ) : (
          <div className="card stack-1">
            <b className="small">{t("gr.perms")}</b>
            {MOD_PERMS.map((p) => <label key={p} className="row between small" style={{ cursor: "pointer" }}><span>{t(`gr.perm.${p}`)}</span><input type="checkbox" checked={perms.includes(p)} onChange={(e) => setPerms(e.target.checked ? [...perms, p] : perms.filter((x) => x !== p))} /></label>)}
            <button className="btn btn-primary btn-sm" onClick={() => run(`/members/${m.id}/role`, { role: "moderator", perms }, () => setPerms(null))}>{t("gr.makeModerator")}</button>
          </div>
        ))}
        {ctx.isOwner && m.role === "moderator" && perms === null && <button className="btn btn-ghost btn-sm" onClick={() => setPerms([])}>{t("gr.perms")}</button>}
        {ctx.isOwner && !isOwnerTarget && room.settings.successorId !== m.id && <button className="btn btn-sm" onClick={() => api(`/game-rooms/${room.id}`, { method: "PATCH", body: { settings: { successorId: m.id } } }).then(() => { done(); onClose(); }, (e) => toast(errorText(e, t)))}>{t("gr.makeSuccessor")}</button>}
        {ctx.isOwner && !isOwnerTarget && <button className="btn btn-sm" onClick={transfer}><Icon name="crown" size={16} /> {t("gr.transfer")}</button>}
        {canKick && <>
          <button className="btn btn-ghost btn-sm" onClick={() => kick(false)}>{t("gr.kick")}</button>
          <button className="btn btn-ghost btn-sm" style={{ color: "var(--danger)" }} onClick={() => kick(true)}>{t("gr.ban")}</button>
        </>}
      </div>
    </Modal>
  );
}

function SpectatorsPanel({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const { room } = ctx.data;
  const remove = async (id: string) => { if (confirm(t("gr.kickConfirm", { name: ctx.names.get(id) ?? "" }))) await ctx.call(`/members/${id}/kick`, { body: { ban: false } }); };
  if (room.settings.spectators === "off") return <p className="small muted">{t("gr.spectatorPolicies.off")}</p>;
  return (
    <div className="stack-1">
      {room.spectators.length === 0 ? <p className="small muted">{t("common.empty")}</p> : room.spectators.map((s) => (
        <div key={s.id} className="card row between">
          <span className="row-2"><Avatar src={s.avatarUrl} name={s.displayName} size={28} /><span className="small">{s.displayName ?? "…"}{s.id === ctx.uid && <span className="faint"> · {t("gr.you")}</span>}</span></span>
          <span className="row" style={{ gap: 4 }}>
            <span className="badge">{s.member ? t("gr.member") : t("gr.guest")}</span>
            {s.id !== ctx.uid && s.id !== room.ownerId && (s.member ? ctx.can("kick") : ctx.can("spectators")) && <button className="icon-btn" aria-label={t("gr.kick")} title={t("gr.kick")} onClick={() => remove(s.id)}><Icon name="x" size={16} /></button>}
          </span>
        </div>
      ))}
    </div>
  );
}

type PastMatch = { id: string; mode: string; finishedAt: string; ai: Record<string, string> | null; players: Array<Card & { seat: number; team: number | null; result: "win" | "loss" | "draw" | null; score: number }> };
function ResultsPanel({ ctx }: { ctx: Ctx }) {
  const { t } = useI18n();
  const s = useAsync(() => api<{ items: PastMatch[] }>(`/game-rooms/${ctx.data.room.id}/matches`), [ctx.data.room.id, ctx.data.room.matchesPlayed]);
  return (
    <Async s={s}>{(d) => d.items.length === 0 ? <p className="small muted">{t("common.empty")}</p> : (
      <div className="stack-1">
        <b className="small">{t("gr.lastMatches")}</b>
        {d.items.map((m) => (
          <Link key={m.id} to={`/games/session/${m.id}`} className="card stack-1" style={{ color: "inherit" }}>
            <span className="xs faint">{timeAgo(m.finishedAt, t)} · {t(`gr.modes.${m.mode}`)}</span>
            {[...m.players].sort((a, b) => a.seat - b.seat).map((p) => (
              <span key={p.id} className="row between small">
                <span>{p.displayName}{p.team !== null ? ` · ${t("gr.teamN", { n: p.team + 1 })}` : ""}</span>
                <span className={`badge ${p.result === "win" ? "badge-success" : p.result === "loss" ? "badge-danger" : ""}`}>{p.result === "win" ? t("games.won") : p.result === "loss" ? t("games.lost") : t("games.draw")}</span>
              </span>
            ))}
            {m.ai && Object.keys(m.ai).length > 0 && <span className="xs muted">{Object.values(m.ai).map((l) => t("gr.aiPlayer", { level: t(`gr.levels.${l}`) })).join("، ")}</span>}
          </Link>
        ))}
      </div>
    )}</Async>
  );
}

function SettingsModal({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const { t } = useI18n();
  const { room } = ctx.data;
  const games = useAsync(loadGames, []);
  const [title, setTitle] = useState(room.title);
  const [isPublic, setPublic] = useState(room.isPublic);
  const [settings, setSettings] = useState<RoomSettings>(room.settings);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const game = games.data?.items.find((g) => g.slug === room.game);
  const inMatch = !!room.match && (room.match.status === "playing" || room.match.status === "waiting");
  const save = async () => {
    setBusy(true); setErr(null);
    const patch: Partial<RoomSettings> = {};
    for (const k of Object.keys(settings) as Array<keyof RoomSettings>) if (settings[k] !== room.settings[k]) (patch as Record<string, unknown>)[k] = settings[k];
    try {
      const r = await api<RoomFor>(`/game-rooms/${room.id}`, { method: "PATCH", body: { title: title.trim() !== room.title ? title.trim() : undefined, isPublic: isPublic !== room.isPublic ? isPublic : undefined, settings: patch } });
      ctx.setData(r);
      onClose();
    } catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  return (
    <Modal title={t("gr.settings")} onClose={onClose}>
      <Async s={games}>{() => !game ? null : (
        <div className="stack">
          <Field label={t("gr.title")}><input className="input" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></Field>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className={`chip ${!isPublic ? "active" : ""}`} aria-pressed={!isPublic} onClick={() => setPublic(false)}><Icon name="lock" size={14} /> {t("gr.private")}</button>
            <button type="button" className={`chip ${isPublic ? "active" : ""}`} aria-pressed={isPublic} onClick={() => setPublic(true)}><Icon name="globe" size={14} /> {t("gr.public")}</button>
          </div>
          <RoomSettingsFields game={game} value={settings} onChange={setSettings} lockShape={inMatch} owner={ctx.isOwner} members={room.members.filter((m) => m.id !== room.ownerId)} />
          {err && <div className="alert alert-error">{err}</div>}
          <button className="btn btn-primary btn-block" disabled={busy || !title.trim()} onClick={save}>{busy ? t("common.loading") : t("common.save")}</button>
        </div>
      )}</Async>
    </Modal>
  );
}

function InviteModal({ ctx, onClose }: { ctx: Ctx; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [sent, setSent] = useState<string[]>([]);
  const invite = async (u: Card) => { if (await ctx.call("/invite", { body: { userId: u.id } })) { setSent((x) => [...x, u.id]); toast(t("gr.inviteSent")); } };
  return (
    <Modal title={t("gr.invite")} onClose={onClose}>
      <UserSearch label={t("gr.searchUsers")} onPick={invite} exclude={[ctx.uid, ...sent, ...ctx.data.room.members.map((m) => m.id)]} />
    </Modal>
  );
}

/** المغادرة: العضو يغادر مباشرة؛ المالك يختار نقل الملكية أو تسليمها للبديل أو إغلاق الغرفة */
function LeaveModal({ ctx, onClose, onLeft }: { ctx: Ctx; onClose: () => void; onLeft: () => void }) {
  const { t } = useI18n();
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const leave = async (body: Record<string, unknown>) => { setBusy(true); if (await ctx.call("/leave", { body })) onLeft(); else setBusy(false); };
  const others = ctx.data.room.members.filter((m) => m.id !== ctx.uid);
  if (!ctx.isOwner) return (
    <Modal title={t("gr.leave")} onClose={onClose}>
      <div className="stack"><p className="small">{t("gr.leaveConfirm")}</p><button className="btn btn-primary" disabled={busy} onClick={() => leave({})}>{t("gr.leave")}</button></div>
    </Modal>
  );
  return (
    <Modal title={t("gr.leave")} onClose={onClose}>
      <div className="stack">
        <p className="small">{t("gr.ownerLeave")}</p>
        {others.length > 0 && <button className="btn" disabled={busy} onClick={() => leave({ ownerAction: "successor" })}>{t("gr.ownerLeaveSuccessor")}</button>}
        {others.length > 0 && (
          <div className="card stack-1">
            <Field label={t("gr.ownerLeaveTransfer")}><select className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="">—</option>{others.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}</select></Field>
            <button className="btn btn-sm" disabled={!to || busy} onClick={() => leave({ ownerAction: "transfer", userId: to })}>{t("gr.transfer")}</button>
          </div>
        )}
        <button className="btn btn-ghost" style={{ color: "var(--danger)" }} disabled={busy} onClick={() => confirm(t("gr.closeConfirm")) && leave({ ownerAction: "close" })}>{t("gr.ownerLeaveClose")}</button>
      </div>
    </Modal>
  );
}
