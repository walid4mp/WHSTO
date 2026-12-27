import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api, ApiError } from "../lib/api";
import { unlockHeaders } from "../lib/chatLock";
import { errorText } from "../lib/errors";
import { timeAgo } from "../lib/format";
import { getSocket } from "../lib/realtime";
import { Avatar, Empty, ErrorState, Loading, Modal, Tabs, UserLine, Verified, useAsync, useToast } from "../components/ui";
import { useTabRefresh } from "../lib/tabRefresh";
import { Icon } from "../components/Icon";
import { useCalls } from "../components/Calls";
import { stagger, useFx, type GiftEvent } from "../components/motion";
import GiftPicker from "../components/Gifts";
import { giftAsset } from "../lib/svga";
import { useLocalized } from "../lib/i18n";
import { checkFile, isCancelled, uploadReady } from "../lib/uploads";
import { convName, isMuted, lastPreview, type Conv } from "../lib/chat";
import { chatBgStyle } from "../lib/chatBg";
import { VoicePlayer, VoiceRecorder } from "../components/chat/Voice";
import { ChatSettings, ForwardModal, MessageMenu, Reactions, Ticks, type MenuAction } from "../components/chat/ChatParts";
import { LiveMapSheet, LocationBubble, LocationSheet } from "../components/chat/Location";
import { ThreadChip, ThreadSheet, msgText } from "../components/chat/Threads";
import { ChatLockSection, DraftBanner, DraftSheet, LockScreen, NotesSheet, startDraft, type DraftStatus } from "../components/chat/Collab";
import { AttachMenu, ExpressionPanel, HeaderMenu, MessageInfoSheet, ReportSheet, type AttachItem } from "../components/chat/Composer";
import { PollBubble, PollSheet, ScheduleSheet, ScheduledListSheet, type Poll, type Scheduled } from "../components/chat/Tools";
import { activeHere, onLiveSharesChange, resumeLocal, stopLocal, stopShare } from "../lib/liveShare";
import { EphemeralBubble, MessageOptionsSheet, NO_OPTS, OptsChip, TtlBadge, hasOpts, optsPayload, type MsgOpts } from "../components/chat/Ephemeral";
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
      <div className="stack-1" style={{ marginTop: 12 }}>{res.data?.items.map((u) => <button key={u.id} className="chat-item" style={{ background: "none", border: 0, width: "100%", textAlign: "start" }} onClick={() => start(u.id)}><Avatar src={u.avatarUrl} name={u.displayName} userId={u.id} open={false} /><span className="grow"><b>{u.displayName}</b><div className="muted small">@{u.username}</div></span></button>)}</div>
    </Modal>
  );
}

/** حالة الطرف الآخر (مشغول/عدم الإزعاج/نص) كما يسمح بها الخادم */
function useStatusLine() {
  const { t } = useI18n();
  return (u?: { status?: { mode: "busy" | "dnd" | "calls" | null; text: string | null } }) => {
    const st = u?.status;
    if (!st) return "";
    return [st.mode === "dnd" ? `⛔ ${t("tools.dnd")}` : st.mode === "busy" ? `🟠 ${t("tools.busy")}` : st.mode === "calls" ? `📞 ${t("tools.calls")}` : "", st.text ?? ""].filter(Boolean).join(" · ");
  };
}

function SystemNote({ m, members = [] }: { m: Msg; members?: Array<{ id: string; displayName: string }> }) {
  const { t } = useI18n();
  const b: string = m.body ?? "";
  if (b === "loc_arrived" || b === "loc_left") {
    const name = members.find((u) => u.id === m.meta?.userId)?.displayName ?? m.sender?.displayName ?? "";
    return <div className="sys-note" role="note" data-testid="loc-note">📍 {t(b === "loc_arrived" ? "loc.arrived" : "loc.left", { name, place: m.meta?.label || t("loc.destDefault") })}</div>;
  }
  if (b === "screenshot") return <div className="sys-note" role="note">📸 {t("smart.screenshotTaken", { name: members.find((u) => u.id === m.meta?.userId)?.displayName ?? m.sender?.displayName ?? "" })}</div>;
  const txt = b.startsWith("disappearing:") ? `${t("chat.disappearing")}: ${Number(b.slice(13)) ? t(Number(b.slice(13)) <= 3600 ? "chat.dHour" : Number(b.slice(13)) <= 86400 ? "chat.dDay" : "chat.dWeek") : t("chat.dOff")}` : b.startsWith("theme:") || b === "updated" ? "⚙️" : b === "group_created" ? t("chat.groupCreated") : b;
  return <div className="sys-note" role="note">{txt}</div>;
}

function Thread({ id, onRead }: { id: string; onRead: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const statusLine = useStatusLine();
  const conv = useAsync(() => api<{ conversation: any }>(`/conversations/${id}`), [id]);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "locked">("loading");
  const [err, setErr] = useState<unknown>(null);
  // نص الرسالة غير المرسل يُحفظ لكل محادثة في الجلسة: يبقى بعد تحديث القائمة أو الخروج والعودة
  const [text, setTextRaw] = useState(() => { try { return sessionStorage.getItem(`whsto.unsent.${id}`) ?? ""; } catch { return ""; } });
  const setText = useCallback((v: string) => {
    setTextRaw(v);
    try { if (v.trim()) sessionStorage.setItem(`whsto.unsent.${id}`, v); else sessionStorage.removeItem(`whsto.unsent.${id}`); } catch { /* تخزين الجلسة غير متاح */ }
  }, [id]);
  const [notesOpen, setNotesOpen] = useState(false);
  const [draftSt, setDraftSt] = useState<DraftStatus | null>(null);
  const [draftOpen, setDraftOpen] = useState<any>(null);
  // من يكتب الآن: المستخدم → وقت انتهاء الإشارة (تنتهي وحدها إن لم تتجدد)
  const [typers, setTypers] = useState<Record<string, number>>({});
  const [threadOf, setThreadOf] = useState<string | null>(null);
  const calls = useCalls();
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const [menu, setMenu] = useState<{ m: Msg; x: number; y: number } | null>(null);
  const [forward, setForward] = useState<string[] | null>(null);
  // أزرار شريط الكتابة والقوائم الجديدة
  const [attachOpen, setAttachOpen] = useState(false);
  const [exprOpen, setExprOpen] = useState(false);
  const [headMenu, setHeadMenu] = useState(false);
  const [infoOf, setInfoOf] = useState<Msg | null>(null);
  const [reportOf, setReportOf] = useState<Msg | null>(null);
  // وضع التحديد: معرّفات الرسائل المحددة (null = غير مفعّل)
  const [selected, setSelected] = useState<string[] | null>(null);
  const [caps, setCaps] = useState<{ gif: boolean; gifProvider: string | null }>({ gif: false, gifProvider: null });
  useEffect(() => { api<{ gif: boolean; gifProvider: string | null }>("/chat/capabilities").then(setCaps, () => {}); }, []);
  useEffect(() => { setSelected(null); }, [id]);
  const camera = useRef<HTMLInputElement>(null);
  const anyFile = useRef<HTMLInputElement>(null);
  const [settings, setSettings] = useState(false);
  const [pinnedMsg, setPinnedMsg] = useState<Msg | null>(null);
  const [search, setSearch] = useState<{ q: string; items: Msg[] | null; type?: string } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [readAt, setReadAt] = useState<Record<string, string | null>>({});
  const body = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const lastTyping = useRef(0);
  const press = useRef<number | null>(null);
  const fx = useFx();
  const [giftOpen, setGiftOpen] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [sched, setSched] = useState<{ edit?: Scheduled } | null>(null);
  const [schedList, setSchedList] = useState(false);
  const [scheduled, setScheduled] = useState<Scheduled[]>([]);
  const loadScheduled = () => api<{ items: Scheduled[] }>(`/conversations/${id}/scheduled`).then((r) => setScheduled(r.items)).catch(() => {});
  useEffect(() => { setScheduled([]); void loadScheduled(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  // القائمة الفارغة تُغلق تلقائياً (بعد «إرسال الآن» أو الإلغاء)
  useEffect(() => { if (schedList && !scheduled.length) setSchedList(false); }, [schedList, scheduled.length]);
  const [giftTo, setGiftTo] = useState<{ id: string; displayName: string } | null>(null);
  const membersRef = useRef<any[]>([]);
  // خيارات الرسالة التالية (حماية/حذف تلقائي) وساعة لإخفاء الرسائل المنتهية فور انتهائها
  const [opts, setOpts] = useState<MsgOpts>(NO_OPTS);
  const [optsOpen, setOptsOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [locOpen, setLocOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [, setShareTick] = useState(0);
  useEffect(() => onLiveSharesChange(() => setShareTick((x) => x + 1)), []);
  const liveActive = (m: Msg) => m.kind === "location" && m.location?.live && m.location.active && !m.deleted && (!m.location.expiresAt || new Date(m.location.expiresAt).getTime() > now);
  const anyLive = msgs.some(liveActive);
  const myLiveHere = msgs.filter((m) => liveActive(m) && m.mine && activeHere().includes(m.id));
  // استئناف مشاركاتي المباشرة التي بدأت من هذا المتصفح (إن ما زالت نشطة)
  useEffect(() => { resumeLocal(msgs.filter((m) => liveActive(m) && m.mine).map((m) => ({ id: m.id, expiresAt: m.location.expiresAt }))); }, [msgs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const timed = msgs.some((m) => m.expiresAt || liveActive(m));
  useEffect(() => { if (!timed) return; const tm = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(tm); }, [timed]);

  const stateRef = useRef(state);
  stateRef.current = state;
  const load = async (c: string | null) => {
    try {
      const r = await api<{ items: Msg[]; nextCursor: string | null }>(`/conversations/${id}/messages`, { query: { cursor: c ?? undefined }, headers: unlockHeaders(id) });
      setMsgs((m) => (c ? [...r.items.reverse(), ...m] : r.items.reverse())); setCursor(r.nextCursor); setState("ready");
      if (!c) { api(`/conversations/${id}/read`, { method: "POST" }).then(onRead).catch(() => {}); setTimeout(() => body.current?.scrollTo(0, 1e9), 0); }
    } catch (e) {
      // محادثة مقفلة (أو انتهى رمز فتحها): شاشة الرمز بدل الرسائل
      if (e instanceof ApiError && e.code === "conversation_locked") { setMsgs([]); setPinnedMsg(null); setState("locked"); return; }
      setErr(e); setState("error");
    }
  };
  const loadPinned = () => api<{ items: Msg[] }>(`/conversations/${id}/messages`, { query: { pinned: "true", limit: 1 }, headers: unlockHeaders(id) }).then((r) => setPinnedMsg(r.items[0] ?? null), () => {});
  // المسودة المشتركة: حالتها عند الفتح، وتحديثاتها لحظياً
  useEffect(() => {
    setDraftSt(null); setDraftOpen(null);
    api<{ draft: DraftStatus }>(`/conversations/${id}/draft`).then((r) => setDraftSt(r.draft), () => {});
    const s = getSocket();
    const h = (p: DraftStatus) => { if (p.conversationId === id) setDraftSt(p); };
    s?.on("draft:status", h);
    return () => { s?.off("draft:status", h); };
  }, [id]);
  const openDraft = async (join: boolean) => {
    try { const st = await startDraft(id, join); if (st.error) throw new Error(st.error); setDraftOpen(st); }
    catch (e) { toast(errorText(e, t)); }
  };
  useEffect(() => { setState("loading"); setMsgs([]); load(null); loadPinned(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const ms = conv.data?.conversation?.members; if (ms) setReadAt(Object.fromEntries(ms.map((m: any) => [m.id, m.lastReadAt ?? null]))); }, [conv.data]);
  useEffect(() => {
    const s = getSocket();
    const onMsg = (m: Msg) => { if (m.conversationId !== id || stateRef.current === "locked") return;
      setTypers((x) => { if (!m.sender?.id || !(m.sender.id in x)) return x; const n = { ...x }; delete n[m.sender.id]; return n; });
      // رد في سلسلة: لا يُضاف للمحادثة الرئيسية؛ يتحدث عدّاد الرسالة الأصلية فقط
      if (m.threadRootId) { setMsgs((x) => x.map((y) => (y.id === m.threadRootId ? { ...y, thread: { count: (y.thread?.count ?? 0) + 1, lastAt: m.createdAt, participants: [...new Set([...(y.thread?.participants ?? []), m.sender?.id])].slice(0, 3) } } : y))); return; }
      if (m.kind === "gift") { const ev = giftEventOf(m, membersRef.current); if (ev) fx.play(ev); } setMsgs((x) => (x.some((y) => y.id === m.id) ? x : [...x, { ...m, mine: m.sender?.id === user?.id }])); setTimeout(() => body.current?.scrollTo({ top: 1e9, behavior: "smooth" }), 0); if (m.sender?.id !== user?.id) api(`/conversations/${id}/read`, { method: "POST" }).catch(() => {}); };
    const onTyping = (p: { conversationId: string; typing: boolean; userId: string }) => {
      if (p.conversationId !== id || !p.userId) return;
      setTypers((x) => { const n = { ...x }; if (p.typing) n[p.userId] = Date.now() + 6000; else delete n[p.userId]; return n; });
    };
    const onUpd = (m: Msg) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, ...m, mine: y.mine } : y)));
    const onDel = (m: Msg) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null, media: null } : y)));
    const onReact = (p: { id: string; conversationId: string; userId: string; type: string | null }) => { if (p.conversationId !== id) return; setMsgs((x) => x.map((y) => (y.id === p.id ? { ...y, reactions: [...(y.reactions ?? []).filter((r: any) => r.userId !== p.userId), ...(p.type ? [{ userId: p.userId, type: p.type }] : [])] } : y))); };
    const onPin = (p: { id: string; conversationId: string; pinned: boolean }) => { if (p.conversationId !== id) return; setMsgs((x) => x.map((y) => (y.id === p.id ? { ...y, pinned: p.pinned } : y))); loadPinned(); };
    const onRead2 = (p: { conversationId: string; userId: string; at: string }) => { if (p.conversationId === id) setReadAt((r) => ({ ...r, [p.userId]: p.at })); };
    // فُتحت رسالة محمية: المرسل يرى من فتحها، والعدّاد يتحدّث على أجهزة الفاتح الأخرى
    const onOpened = (p: { id: string; conversationId: string; userId: string; opens: number; at: string }) => {
      if (p.conversationId !== id) return;
      setMsgs((x) => x.map((y) => {
        if (y.id !== p.id || !y.ephemeral) return y;
        const e = y.ephemeral;
        if (p.userId === user?.id) return { ...y, ephemeral: { ...e, myOpens: p.opens, remaining: e.viewLimit == null ? null : Math.max(0, e.viewLimit - p.opens) } };
        return e.openedBy ? { ...y, ephemeral: { ...e, openedBy: [...e.openedBy.filter((o: any) => o.userId !== p.userId), { userId: p.userId, opens: p.opens, at: p.at }] } } : y;
      }));
    };
    s?.on("message:opened", onOpened);
    const onLocUp = (p: { messageId: string; conversationId: string; lat: number; lng: number; accuracy: number | null; heading: number | null; updatedAt: string; atDest: boolean | null }) => {
      if (p.conversationId !== id) return;
      setMsgs((x) => x.map((y) => (y.id === p.messageId && y.location ? { ...y, location: { ...y.location, lat: p.lat, lng: p.lng, accuracy: p.accuracy, heading: p.heading, updatedAt: p.updatedAt, dest: y.location.dest ? { ...y.location.dest, atDest: p.atDest } : null } } : y)));
    };
    const onLocStop = (p: { messageId: string; conversationId: string }) => {
      if (p.conversationId !== id) return;
      stopLocal(p.messageId);
      setMsgs((x) => x.map((y) => (y.id === p.messageId && y.location ? { ...y, location: { ...y.location, active: false, lat: null, lng: null, dest: null } } : y)));
    };
    s?.on("location:update", onLocUp); s?.on("location:stopped", onLocStop);
    const onPoll = (p: { conversationId: string; messageId: string; poll: Poll }) => { if (p.conversationId === id) setMsgs((x) => x.map((y) => (y.id === p.messageId ? { ...y, poll: p.poll } : y))); };
    const onSched = (p: { conversationId: string }) => { if (p.conversationId === id) void loadScheduled(); };
    s?.on("poll:update", onPoll); s?.on("scheduled:update", onSched);
    s?.on("message:new", onMsg); s?.on("typing", onTyping); s?.on("message:updated", onUpd); s?.on("message:deleted", onDel); s?.on("message:reaction", onReact); s?.on("message:pinned", onPin); s?.on("message:read", onRead2);
    return () => { s?.off("poll:update", onPoll); s?.off("scheduled:update", onSched); s?.off("location:update", onLocUp); s?.off("location:stopped", onLocStop); s?.off("message:opened", onOpened); s?.off("message:new", onMsg); s?.off("typing", onTyping); s?.off("message:updated", onUpd); s?.off("message:deleted", onDel); s?.off("message:reaction", onReact); s?.off("message:pinned", onPin); s?.off("message:read", onRead2); };
  }, [id, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (extra: Record<string, unknown> = {}) => {
    if (editing && !extra.kind) {
      const m = editing, draft = text.trim();
      if (!draft) return;
      setEditing(null); setText("");
      try { const r = await api<{ message: Msg }>(`/messages/${m.id}`, { method: "PATCH", body: { body: draft } }); setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, ...r.message, mine: true } : y))); }
      catch (e) { setEditing(m); setText(draft); toast(errorText(e, t)); }
      return;
    }
    const clientId = crypto.randomUUID();
    const draft = extra.kind ? "" : text;
    const rep = replyTo;
    if (!extra.kind) setText("");
    setReplyTo(null);
    try {
      const o = opts;
      const r = await api<{ message: Msg }>(`/conversations/${id}/messages`, { body: { body: draft || undefined, clientId, replyToId: rep?.id, ...extra, ...optsPayload(o) } });
      // الحماية تخص رسالة واحدة: تُلغى بعد الإرسال
      if (hasOpts(o)) setOpts(NO_OPTS);
      setMsgs((x) => (x.some((y) => y.id === r.message.id) ? x : [...x, r.message]));
      setTimeout(() => body.current?.scrollTo({ top: 1e9, behavior: "smooth" }), 0);
    } catch (e) { if (!extra.kind) setText(draft); setReplyTo(rep); toast(errorText(e, t)); throw e; }
  };
  // ملف قيد الإرسال: نسبة التقدم، الإلغاء، وإعادة المحاولة بالملف نفسه
  const [upl, setUpl] = useState<{ file: File; p: number; state: "uploading" | "processing" | "error"; error?: unknown; voice?: { waveform: number[] } } | null>(null);
  const uplCtl = useRef<AbortController | null>(null);
  const sendFile = async (f?: File, voice?: { waveform: number[] }) => {
    if (!f) return;
    if (!voice) { const bad = await checkFile(f, "message"); if (bad) { toast(errorText(bad, t)); return; } }
    uplCtl.current?.abort();
    const c = new AbortController();
    uplCtl.current = c;
    setUpl({ file: f, p: 0, state: "uploading", voice });
    try {
      const m = await uploadReady(f, { purpose: voice ? "voice" : "message", private: "true" }, { signal: c.signal, onProgress: (p) => setUpl((u) => (u ? { ...u, p, state: p >= 1 ? "processing" : "uploading" } : u)) });
      if (voice) await send({ kind: "audio", mediaId: m.id, waveform: voice.waveform });
      else await send({ kind: m.kind === "image" ? "image" : m.kind === "video" ? "video" : m.kind === "audio" ? "audio" : "file", mediaId: m.id });
      setUpl(null);
    } catch (e) {
      if (isCancelled(e)) { setUpl(null); return; }
      setUpl({ file: f, p: 0, state: "error", error: e, voice });
      toast(errorText(e, t));
    }
  };
  const onType = (v: string) => { setText(v);
    // مسح النص يوقف المؤشر فوراً
    if (!v.trim()) { if (lastTyping.current) { lastTyping.current = 0; getSocket()?.emit("typing", { conversationId: id, typing: false }); } return; }
    if (Date.now() - lastTyping.current > 2500) { lastTyping.current = Date.now(); getSocket()?.emit("typing", { conversationId: id, typing: true }); } };
  const startCall = (video: boolean) => calls.start(id, video ? "video" : "voice");
  const del = async (m: Msg, scope: "me" | "everyone") => {
    try {
      await api(`/messages/${m.id}`, { method: "DELETE", query: { for: scope } });
      setMsgs((x) => (scope === "me" ? x.filter((y) => y.id !== m.id) : x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null, media: null } : y))));
    } catch (e) { toast(errorText(e, t)); }
  };
  const react = async (m: Msg, emoji: string) => {
    const mineR = (m.reactions ?? []).find((r: any) => r.userId === user?.id);
    try {
      if (mineR?.type === emoji) await api(`/messages/${m.id}/react`, { method: "DELETE" });
      else await api(`/messages/${m.id}/react`, { body: { emoji } });
    } catch (e) { toast(errorText(e, t)); }
  };
  const act = async (m: Msg, a: MenuAction) => {
    if (a === "reply") { setReplyTo(m); setEditing(null); input.current?.focus(); }
    else if (a === "thread") setThreadOf(m.threadRootId ?? m.id);
    else if (a === "bookmark") {
      try {
        await api(`/messages/${m.id}/bookmark`, { method: m.bookmarked ? "DELETE" : "POST" });
        setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, bookmarked: !m.bookmarked } : y)));
        toast(t(m.bookmarked ? "tools.unbookmarked" : "tools.bookmarked"));
      } catch (e) { toast(errorText(e, t)); }
    }
    else if (a === "copy") { try { await navigator.clipboard.writeText(m.body ?? ""); toast(t("chat.copied")); } catch { /* */ } }
    else if (a === "edit") { setEditing(m); setReplyTo(null); setText(m.body ?? ""); setTimeout(() => input.current?.focus(), 0); }
    else if (a === "pin") { try { await api(`/messages/${m.id}/pin`, { body: { pinned: !m.pinned } }); } catch (e) { toast(errorText(e, t)); } }
    else if (a === "forward") setForward([m.id]);
    else if (a === "select") setSelected([m.id]);
    else if (a === "info") setInfoOf(m);
    else if (a === "report") setReportOf(m);
    else if (a === "deleteMe") void del(m, "me");
    else if (a === "deleteAll") void del(m, "everyone");
  };
  const jump = (mid: string) => {
    const el = body.current?.querySelector<HTMLElement>(`[data-mid="${mid}"]`);
    if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); setFlash(mid); setTimeout(() => setFlash(null), 1600); return true; }
    return false;
  };
  useEffect(() => {
    if (!search || (search.q.trim().length < 2 && !search.type)) return;
    const tm = setTimeout(() => { api<{ items: Msg[] }>(`/conversations/${id}/messages`, { query: { q: search.q.trim().length >= 2 ? search.q.trim() : undefined, type: search.type, limit: 30 }, headers: unlockHeaders(id) }).then((r) => setSearch((s) => (s ? { ...s, items: r.items } : s)), () => {}); }, 300);
    return () => clearTimeout(tm);
  }, [search?.q, search?.type, id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const ids = Object.keys(typers);
    if (!ids.length) return;
    const next = Math.min(...Object.values(typers));
    const tm = setTimeout(() => setTypers((x) => Object.fromEntries(Object.entries(x).filter(([, v]) => v > Date.now()))), Math.max(50, next - Date.now()));
    return () => clearTimeout(tm);
  }, [typers]);
  const c = conv.data?.conversation;
  const others = c?.members?.filter((m: any) => m.id !== user?.id) ?? [];
  const typingIds = Object.keys(typers).filter((u) => u !== user?.id);
  const tname = (u: string) => others.find((m: any) => m.id === u)?.displayName ?? "";
  const typingLabel = !typingIds.length ? "" : others.length <= 1 ? t("messages.typing")
    : typingIds.length === 1 ? t("tools.typingOne", { name: tname(typingIds[0]) }) : typingIds.length === 2 ? t("tools.typingTwo", { a: tname(typingIds[0]), b: tname(typingIds[1]) }) : t("tools.typingMany", { n: typingIds.length });
  membersRef.current = c?.members ?? [];
  const readers = others.map((m: any) => readAt[m.id] ?? null);
  const bg = chatBgStyle(c?.me?.background, c?.me?.backgroundUrl);
  // صورة الخلفية في طبقة ثابتة بحجم المحادثة كلها: لا يتغير مقياسها عند ظهور شريط الرفع أو كبر مربع الكتابة
  const media = !!bg.style.backgroundImage && bg.style.backgroundSize === "cover";
  const openGift = () => { if (others.length === 1) setGiftTo(others[0]); else setGiftOpen(true); };
  const openMenu = (m: Msg, x: number, y: number) => { if (selected) return; if (!m.deleted && m.kind !== "system") setMenu({ m, x, y }); };
  const toggleSel = (mid: string) => setSelected((s) => (s ? (s.includes(mid) ? s.filter((x) => x !== mid) : [...s, mid]) : s));
  const selMsgs = selected ? msgs.filter((m) => selected.includes(m.id)) : [];
  const fwdable = (m: Msg) => !m.deleted && m.kind !== "system" && m.kind !== "gift" && m.kind !== "poll" && !m.ephemeral && !(m.kind === "location" && m.location?.live);
  const copySel = async () => { try { await navigator.clipboard.writeText(selMsgs.filter((m) => m.body).map((m) => m.body).join("\n")); toast(t("chat.copied")); setSelected(null); } catch { /* */ } };
  const deleteSel = async () => {
    for (const m of selMsgs) { try { await api(`/messages/${m.id}`, { method: "DELETE", query: { for: "me" } }); } catch (e) { toast(errorText(e, t)); return; } }
    setMsgs((x) => x.filter((y) => !selected?.includes(y.id))); setSelected(null);
  };
  const patchMe = async (b: Record<string, unknown>) => { try { await api(`/conversations/${id}/me`, { method: "PATCH", body: b }); conv.reload(); onRead(); } catch (e) { toast(errorText(e, t)); } };
  const canEdit = (m: Msg) => m.mine && m.kind === "text" && !m.deleted && Date.now() - new Date(m.createdAt).getTime() < 15 * 60_000;
  const voiceBusy = !!upl && upl.state !== "error";
  // قائمة (+): كل عنصر هنا يفتح وظيفة موجودة وتعمل؛ الهدية فقط حين يوجد طرف آخر
  const attachItems: AttachItem[] = [
    { key: "media", icon: "image", label: t("cmp.photos"), tone: "purple", onSelect: () => file.current?.click() },
    { key: "camera", icon: "camera", label: t("cmp.camera"), tone: "pink", onSelect: () => camera.current?.click() },
    { key: "file", icon: "file", label: t("cmp.file"), tone: "blue", onSelect: () => anyFile.current?.click() },
    { key: "location", icon: "location", label: t("cmp.location"), tone: "green", onSelect: () => setLocOpen(true) },
    { key: "poll", icon: "poll", label: t("cmp.poll"), tone: "amber", onSelect: () => setPollOpen(true) },
    ...(others.length > 0 ? [{ key: "gift", icon: "gift", label: t("cmp.gift"), tone: "gold", onSelect: openGift }] : []),
    { key: "schedule", icon: "clock", label: t("cmp.schedule"), tone: "teal", onSelect: () => setSched({}), badge: scheduled.length || undefined },
    { key: "once", icon: "eye", label: t("acct.viewOnce"), tone: "slate", onSelect: () => { setOpts({ ...NO_OPTS, viewLimit: 1 }); toast(t("acct.viewOnceOn")); }, badge: opts.viewLimit === 1 ? 1 : undefined },
    { key: "options", icon: "lock", label: t("cmp.privacy"), tone: "slate", onSelect: () => setOptsOpen(true), badge: hasOpts(opts) ? 1 : undefined },
    { key: "notes", icon: "edit", label: t("cmp.notes"), tone: "indigo", onSelect: () => setNotesOpen(true) },
    { key: "draft", icon: "users", label: draftSt?.active ? t("tools.draftJoin") : t("cmp.draft"), tone: "cyan", onSelect: () => void openDraft(!!draftSt?.active) },
  ];
  const muted = !!c?.me?.mutedUntil && new Date(c.me.mutedUntil).getTime() > Date.now();
  const headItems = [
    { key: "info", icon: "info", label: t("cmp.chatInfo"), onSelect: () => setSettings(true) },
    { key: "search", icon: "search", label: t("chat.searchIn"), onSelect: () => setSearch({ q: "", items: null }) },
    { key: "select", icon: "check", label: t("cmp.selectMessages"), onSelect: () => setSelected([]) },
    ...(scheduled.length ? [{ key: "scheduled", icon: "inbox", label: t("tools.pendingN", { n: scheduled.length }), onSelect: () => setSchedList(true) }] : []),
    { key: "mute", icon: muted ? "bell" : "bell-off", label: muted ? t("chat.unmute") : t("chat.mute"), on: muted, onSelect: () => void patchMe({ mutedUntil: muted ? null : new Date(Date.now() + 365 * 86400_000).toISOString() }) },
    { key: "pin", icon: "pin", label: c?.me?.pinned ? t("chat.unpinChat") : t("chat.pinChat"), on: !!c?.me?.pinned, onSelect: () => void patchMe({ pinned: !c?.me?.pinned }) },
    { key: "archive", icon: "archive", label: c?.me?.archived ? t("chat.unarchive") : t("chat.archive"), on: !!c?.me?.archived, onSelect: () => void patchMe({ archived: !c?.me?.archived }) },
  ];
  return (
    <section className={`thread${media ? " has-media-bg" : ""}`}>
      {media && <div className="thread-bg" style={bg.style} aria-hidden="true" data-testid="thread-bg" />}
      <header className="thread-head">
        <Link to="/messages" className="icon-btn" aria-label={t("common.back")}><Icon name="arrow" /></Link>
        {c && <><Avatar src={c.avatarUrl ?? others[0]?.avatarUrl} name={convName({ ...c, members: others })} online={others[0]?.online} userId={c.type === "direct" ? others[0]?.id : null} /><button type="button" className="grow thread-title" style={{ minWidth: 0 }} onClick={() => setSettings(true)} title={t("cmp.chatInfo")} data-testid="chat-title"><div className="bold ellipsis">{convName({ ...c, members: others })}</div><div className={`faint xs presence-status ${typingLabel ? "is-typing" : ""}`} data-testid="chat-status">{typingLabel ? <>{typingLabel}<span className="typing-dots" aria-hidden><i /><i /><i /></span></> : statusLine(others[0]) || (others[0]?.online ? t("messages.online") : "")}</div></button>
          {anyLive && <button className="icon-btn on" onClick={() => setMapOpen(true)} aria-label={t("loc.map")} title={t("loc.map")} data-testid="live-map-btn"><Icon name="location" /></button>}
          <button className="icon-btn head-call" onClick={() => startCall(false)} aria-label={t("messages.call")} title={t("messages.call")} data-testid="head-call"><Icon name="phone" /></button>
          <button className="icon-btn head-call" onClick={() => startCall(true)} aria-label={t("messages.video")} title={t("messages.video")} data-testid="head-video"><Icon name="video" /></button>
          <button className="icon-btn hide-sm" onClick={() => setSearch((s) => (s ? null : { q: "", items: null }))} aria-label={t("chat.searchIn")} title={t("chat.searchIn")} aria-pressed={!!search} data-testid="chat-search"><Icon name="search" /></button>
          <button className="icon-btn" onClick={() => setHeadMenu(true)} aria-label={t("cmp.more")} title={t("cmp.more")} aria-haspopup="menu" data-testid="chat-options"><Icon name="more" /></button></>}
      </header>
      {search && (
        <div className="chat-search" role="search">
          <div className="row" style={{ gap: 6 }}>
          <input className="input grow" autoFocus placeholder={t("chat.searchIn")} onKeyDown={(e) => { if (e.key === "Escape") setSearch(null); }} value={search.q} onChange={(e) => setSearch({ ...search, q: e.target.value, items: e.target.value.trim().length < 2 && !search.type ? null : search.items })} aria-label={t("chat.searchIn")} data-testid="chat-search-input" />
          <button type="button" className="icon-btn" onClick={() => setSearch(null)} aria-label={t("common.close")} title={t("common.close")} data-testid="chat-search-close"><Icon name="x" /></button>
          </div>
          <div className="chip-row" role="group" aria-label={t("tools.fAll")}>
            {([["", "fAll"], ["media", "fMedia"], ["audio", "fAudio"], ["file", "fFile"], ["link", "fLink"], ["location", "fLocation"], ["poll", "fPoll"]] as const).map(([v, k]) => (
              <button key={k} type="button" className={`chip ${(search.type ?? "") === v ? "active" : ""}`} aria-pressed={(search.type ?? "") === v}
                onClick={() => setSearch({ ...search, type: v || undefined, items: !v && search.q.trim().length < 2 ? null : search.items })} data-testid={`search-type-${v || "all"}`}>{t(`tools.${k}`)}</button>))}
          </div>
          {(search.q.trim().length >= 2 || search.type) && search.items && (
            <div className="chat-search-results" data-testid="chat-search-results">
              {search.items.length === 0 ? <div className="muted small" style={{ padding: 8 }}>{t("chat.noResults")}</div> : search.items.map((m) => (
                <button key={m.id} type="button" className="row between small" data-testid="search-result" onClick={() => { if (m.threadRootId) { setThreadOf(m.threadRootId); setSearch(null); } else if (jump(m.id)) setSearch(null); }}>
                  <span className="ellipsis" dir="auto">{m.threadRootId && <Icon name="chat" size={12} />} {msgText(m, t)}</span><span className="faint xs">{timeAgo(m.createdAt, t)}</span>
                </button>))}
            </div>
          )}
        </div>
      )}
      {myLiveHere.length > 0 && (
        <div className="live-banner" role="status" data-testid="live-banner">
          <Icon name="location" size={16} /><span className="grow">{t("loc.sharingNow")}</span>
          <button type="button" className="btn btn-sm btn-danger" onClick={() => myLiveHere.forEach((m) => void stopShare(m.id))}>{t("loc.stop")}</button>
        </div>
      )}
      {pinnedMsg && (
        <button type="button" className="pinned-bar" onClick={() => jump(pinnedMsg.id)} data-testid="pinned-bar">
          <Icon name="pin" size={16} /><span className="grow ellipsis" style={{ textAlign: "start" }}><b className="xs">{t("chat.pinnedMsg")}</b><br /><span className="small" dir="auto">{pinnedMsg.body ?? lastPreview({ body: null, kind: pinnedMsg.kind, voice: pinnedMsg.meta?.voice, durationMs: pinnedMsg.meta?.durationMs }, t)}</span></span>
        </button>
      )}
      {draftSt?.active && state !== "locked" && !draftOpen && <DraftBanner status={draftSt} members={c?.members ?? []} me={user?.id} onOpen={() => void openDraft(true)} />}
      <div className={`thread-body ${bg.className} ${bg.light ? "bg-light" : ""}`} style={media ? undefined : bg.style} ref={body} data-testid="thread-body">
        {cursor && <button className="btn btn-ghost btn-sm" style={{ alignSelf: "center" }} onClick={() => load(cursor)}>{t("common.loadMore")}</button>}
        {state === "locked" ? <LockScreen conversationId={id} onUnlocked={() => { setState("loading"); void load(null); loadPinned(); }} /> : state === "loading" ? <Loading lines={2} /> : state === "error" ? <ErrorState error={err} onRetry={() => load(null)} /> : msgs.length === 0 ? <Empty icon="chat" title={t("messages.emptySub")} /> : msgs.filter((m) => !m.expiresAt || new Date(m.expiresAt).getTime() > now).map((m) => m.kind === "system" ? <SystemNote key={m.id} m={m} members={c?.members ?? []} /> : (
          <div key={m.id} data-mid={m.id} className={`bubble-wrap ${m.mine ? "mine" : "theirs"} ${flash === m.id ? "flash" : ""} ${selected ? "selecting" : ""} ${selected?.includes(m.id) ? "is-selected" : ""}`}
            onClickCapture={selected ? (e) => { e.preventDefault(); e.stopPropagation(); if (!m.deleted) toggleSel(m.id); } : undefined}
            role={selected ? "checkbox" : undefined} aria-checked={selected ? selected.includes(m.id) : undefined} data-testid={selected ? "sel-item" : undefined}>
            {selected && <span className="sel-dot" aria-hidden><Icon name="check" size={14} /></span>}
            <div className={`bubble ${m.mine ? "mine" : "theirs"} ${m.meta?.voice ? "is-voice" : ""}`} data-testid="msg"
              onContextMenu={(e) => { e.preventDefault(); openMenu(m, e.clientX, e.clientY); }}
              onPointerDown={(e) => { if (e.pointerType !== "mouse") { const x = e.clientX, y = e.clientY; press.current = window.setTimeout(() => openMenu(m, x, y), 450); } }}
              onPointerUp={() => { if (press.current) clearTimeout(press.current); }} onPointerMove={() => { if (press.current) clearTimeout(press.current); }}
              onDoubleClick={() => !m.deleted && setReplyTo(m)}>
              {m.forwarded && !m.deleted && <div className="xs fwd-tag"><Icon name="forward" size={12} /> {t("chat.forwardedTag")}</div>}
              {m.replyTo && <button type="button" className="reply-quote xs" onClick={() => jump(m.replyTo.id)}>{m.replyTo.body ?? t(m.replyTo.protected ? "messages.preview.ephemeral" : `messages.preview.${m.replyTo.kind}`)}</button>}
              {m.deleted ? <i className="muted">{t("messages.deleted")}</i> : m.kind === "location" ? <LocationBubble m={m as any} now={now} mine={!!m.mine} /> : m.kind === "poll" ? <PollBubble m={m as any} mine={!!m.mine} now={now} names={(uid) => uid === user?.id ? t("loc.you") : (c?.members.find((u: { id: string }) => u.id === uid)?.displayName ?? "")} onPoll={(p) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, poll: p } : y)))} /> : m.ephemeral ? <EphemeralBubble m={m as any} onOpened={(r) => setMsgs((x) => x.map((y) => (y.id === m.id && y.ephemeral ? { ...y, expiresAt: r.expiresAt, ephemeral: { ...y.ephemeral, myOpens: r.opens, remaining: r.remaining } } : y)))} /> : <>
                {m.media?.kind === "image" && <img src={m.media.urls.md ?? m.media.urls.lg} alt="" style={{ borderRadius: 12, maxHeight: 320, maxWidth: "100%" }} />}
                {m.media?.kind === "video" && <video data-media="" src={m.media.urls.mp4} controls style={{ borderRadius: 12, maxHeight: 320, maxWidth: "100%" }} />}
                {m.media?.kind === "audio" && (m.meta?.voice
                  ? <VoicePlayer id={m.id} src={m.media.urls.audio ?? (Object.values(m.media.urls)[0] as string)} waveform={m.meta.waveform} durationMs={m.meta.durationMs ?? m.media.durationMs} />
                  : <audio src={m.media.urls.audio ?? (Object.values(m.media.urls)[0] as string)} controls />)}
                {m.media && !["image", "video", "audio"].includes(m.media.kind) && <a href={Object.values(m.media.urls)[0] as string} target="_blank" rel="noopener noreferrer" className="row"><Icon name="download" size={16} /> {t("messages.preview.file")}</a>}
                {m.sticker && <img src={giftAsset(m.sticker.url) ?? undefined} alt="" width={96} height={96} />}
                {m.kind === "gif" && m.meta?.gifUrl && <img src={m.meta.gifUrl} alt="GIF" style={{ borderRadius: 12, maxWidth: 240 }} />}
                {m.kind === "post_share" && <SharedPostCard p={m.post} />}
                {(m.kind === "story_share" || m.kind === "story_reply") && <SharedStoryCard st={m.story} reply={m.kind === "story_reply"} />}
                {m.kind === "gift" && <GiftBubble m={m} members={c?.members ?? []} onReplay={() => { const ev = giftEventOf(m, c?.members ?? [], true); if (ev) fx.play(ev); }} />}
                {m.body && m.kind !== "gift" && <span dir="auto">{m.body}</span>}
              </>}
              {m.thread?.count > 0 && <ThreadChip th={m.thread} onOpen={() => setThreadOf(m.id)} />}
              <div className="meta row">
                {m.bookmarked && <Icon name="bookmark" size={11} />}
                {m.pinned && <Icon name="pin" size={11} />}
                {m.expiresAt && !m.deleted && <TtlBadge expiresAt={m.expiresAt} now={now} />}
                {timeAgo(m.createdAt, t)}{m.editedAt && ` · ${t("messages.edited")}`}
                {m.mine && !m.deleted && <Ticks m={m} readers={readers} />}
              </div>
            </div>
            {!m.deleted && !selected && <button type="button" className="msg-more" aria-label={t("chat.actions")} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu(m, r.left, r.bottom); }} data-testid="msg-more"><Icon name="more" size={16} /></button>}
            <Reactions m={m} me={user?.id} onToggle={(e) => void react(m, e)} />
          </div>))}
      </div>
      {state !== "locked" && <div className="composer-wrap">
        {(replyTo || editing) && <div className="row between small muted composer-ctx" data-testid={editing ? "editing-bar" : "reply-bar"}><span className="ellipsis"><Icon name={editing ? "edit" : "reply"} size={14} /> {editing ? t("chat.editing") : (replyTo?.body ?? t(replyTo?.ephemeral ? "messages.preview.ephemeral" : `messages.preview.${replyTo?.kind}`))}</span><button className="btn btn-sm" onClick={() => { if (editing) setText(""); setReplyTo(null); setEditing(null); }} aria-label={t("common.cancel")}>×</button></div>}
        {upl && (
          <div className="row small" role="status" style={{ padding: "8px 16px", borderTop: "1px solid var(--border)", gap: 10 }}>
            <Icon name={upl.voice ? "mic" : upl.file.type.startsWith("video/") ? "video" : upl.file.type.startsWith("image/") ? "image" : "file"} size={18} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="ellipsis" style={{ color: upl.state === "error" ? "var(--danger)" : undefined }}>
                {upl.state === "error" ? errorText(upl.error, t) : upl.voice ? t("chat.voiceSending") : upl.state === "uploading" ? t("upload.uploading", { p: Math.round(upl.p * 100) }) : t("upload.processing")}
              </div>
              {upl.state !== "error" && <div style={{ height: 3, borderRadius: 2, background: "var(--surface-2)", marginTop: 4 }}><div style={{ height: 3, borderRadius: 2, width: `${upl.state === "processing" ? 100 : Math.max(4, Math.round(upl.p * 100))}%`, background: upl.state === "processing" ? "var(--gold)" : "var(--purple)" }} /></div>}
            </div>
            {upl.state === "error" && <button className="btn btn-sm" onClick={() => sendFile(upl.file, upl.voice)}><Icon name="refresh" size={14} /> {t("upload.retry")}</button>}
            <button className="btn btn-sm" onClick={() => { uplCtl.current?.abort(); setUpl(null); }} aria-label={upl.state === "error" ? t("common.delete") : t("upload.cancel")}>×</button>
          </div>
        )}
        {scheduled.length > 0 && !editing && <button type="button" className="sched-bar" data-testid="sched-bar" onClick={() => setSchedList(true)}><Icon name="clock" size={14} />{t("tools.pendingN", { n: scheduled.length })}{scheduled.some((x) => x.status === "failed") && <b style={{ color: "var(--danger)" }}> · {t("tools.failed")}</b>}</button>}
        {!editing && <OptsChip o={opts} onEdit={() => setOptsOpen(true)} onClear={() => setOpts(NO_OPTS)} />}
        {selected ? (
          <div className="select-bar" role="toolbar" aria-label={t("cmp.selected", { n: selected.length })} data-testid="select-bar">
            <button className="icon-btn" onClick={() => setSelected(null)} aria-label={t("cmp.cancelSelect")} title={t("cmp.cancelSelect")} data-testid="sel-cancel"><Icon name="x" /></button>
            <b className="grow" data-testid="sel-count">{t("cmp.selected", { n: selected.length })}</b>
            <button className="icon-btn" disabled={!selMsgs.some((m) => m.body)} onClick={() => void copySel()} aria-label={t("chat.copy")} title={t("chat.copy")} data-testid="sel-copy"><Icon name="copy" /></button>
            <button className="icon-btn" disabled={!selMsgs.length || !selMsgs.every(fwdable)} onClick={() => setForward(selMsgs.map((m) => m.id))} aria-label={t("chat.forward")} title={t("chat.forward")} data-testid="sel-forward"><Icon name="forward" /></button>
            <button className="icon-btn danger" disabled={!selMsgs.length} onClick={() => void deleteSel()} aria-label={t("chat.deleteMe")} title={t("chat.deleteMe")} data-testid="sel-delete"><Icon name="trash" /></button>
          </div>
        ) : (
        <div className="composer">
          <input ref={file} type="file" hidden accept="image/*,video/*" onChange={(e) => { void sendFile(e.target.files?.[0]); e.target.value = ""; }} data-testid="file-media" />
          <input ref={camera} type="file" hidden accept="image/*,video/*" capture="environment" onChange={(e) => { void sendFile(e.target.files?.[0]); e.target.value = ""; }} />
          <input ref={anyFile} type="file" hidden onChange={(e) => { void sendFile(e.target.files?.[0]); e.target.value = ""; }} data-testid="file-any" />
          {!editing && <button className={`icon-btn cmp-plus ${attachOpen ? "on" : ""}`} onClick={() => { setExprOpen(false); setAttachOpen((v) => !v); }} disabled={voiceBusy} aria-label={t("cmp.attach")} title={t("cmp.attach")} aria-haspopup="menu" aria-expanded={attachOpen} data-testid="attach-btn"><Icon name="plus" /></button>}
          <div className="cmp-field">
            <textarea ref={input} className="textarea" rows={1} placeholder={t("messages.typeMessage")} value={text} maxLength={4000} onChange={(e) => onType(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && text.trim()) { e.preventDefault(); void send().catch(() => {}); } if (e.key === "Escape" && (editing || replyTo)) { setEditing(null); setReplyTo(null); if (editing) setText(""); } }} dir="auto" aria-label={t("messages.typeMessage")} />
            <button type="button" className={`icon-btn sm cmp-emoji ${exprOpen ? "on" : ""}`} onClick={() => { setAttachOpen(false); setExprOpen((v) => !v); }} aria-label={t("cmp.expressions")} title={t("cmp.expressions")} aria-expanded={exprOpen} data-testid="expr-btn"><Icon name="smile" /></button>
          </div>
          {text.trim() || editing
            ? <button className="cmp-send" disabled={!text.trim()} onClick={() => void send().catch(() => {})} aria-label={editing ? t("chat.save") : t("common.send")} title={editing ? t("chat.save") : t("common.send")} data-testid="send"><Icon name={editing ? "check" : "send"} size={20} /></button>
            : <VoiceRecorder disabled={voiceBusy} onError={(msg) => toast(msg)} onSend={(r) => sendFile(r.file, { waveform: r.waveform })} />}
          {attachOpen && <AttachMenu onClose={() => setAttachOpen(false)} items={attachItems} />}
          {exprOpen && <ExpressionPanel gifProvider={caps.gif ? caps.gifProvider : null} onClose={() => setExprOpen(false)}
            onEmoji={(e) => { const el = input.current; const a = el?.selectionStart ?? text.length, b = el?.selectionEnd ?? text.length; const v = (text.slice(0, a) + e + text.slice(b)).slice(0, 4000); onType(v); setTimeout(() => { el?.focus(); el?.setSelectionRange(a + e.length, a + e.length); }, 0); }}
            onSticker={(st) => send({ kind: "sticker", stickerId: st.id })}
            onGif={(g) => send({ kind: "gif", gifUrl: g.url })} />}
        </div>
        )}
      </div>}
      {notesOpen && <NotesSheet conversationId={id} onClose={() => setNotesOpen(false)} />}
      {draftOpen && <DraftSheet conversationId={id} initial={draftOpen} members={c?.members ?? []} me={user?.id} onClose={() => setDraftOpen(null)}
        onSend={async (v) => { const r = await api<{ message: Msg }>(`/conversations/${id}/messages`, { body: { body: v, clientId: crypto.randomUUID() } }); setMsgs((x) => (x.some((y) => y.id === r.message.id) ? x : [...x, { ...r.message, mine: true }])); }} />}
      {threadOf && <ThreadSheet conversationId={id} rootId={threadOf} members={c?.members ?? []} me={user?.id} onClose={() => setThreadOf(null)} onJump={(mid) => { jump(mid); }} />}
      {menu && <MessageMenu m={menu.m} x={menu.x} y={menu.y} canEdit={canEdit(menu.m)} onReact={(e) => void react(menu.m, e)} onAction={(a) => void act(menu.m, a)} onClose={() => setMenu(null)} />}
      {locOpen && <LocationSheet conversationId={id} onClose={() => setLocOpen(false)} onSent={(m) => setMsgs((x) => (x.some((y) => y.id === m.id) ? x : [...x, { ...m, mine: true }]))} />}
      {pollOpen && <PollSheet conversationId={id} onClose={() => setPollOpen(false)} onSent={(m) => setMsgs((x) => (x.some((y) => y.id === m.id) ? x : [...x, { ...m, mine: true }]))} />}
      {sched && <ScheduleSheet conversationId={id} edit={sched.edit} initial={sched.edit ? undefined : text} onClose={() => setSched(null)} onSaved={() => { if (!sched.edit) setText(""); void loadScheduled(); }} />}
      {schedList && <ScheduledListSheet items={scheduled} onClose={() => setSchedList(false)} onChange={() => void loadScheduled()} onEdit={(x) => setSched({ edit: x })} />}
      {mapOpen && <LiveMapSheet conversationId={id} onClose={() => setMapOpen(false)} />}
      {optsOpen && <MessageOptionsSheet value={opts} onChange={setOpts} onClose={() => setOptsOpen(false)} />}
      {forward && <ForwardModal messageIds={forward} onClose={() => setForward(null)} onDone={() => setSelected(null)} />}
      {headMenu && <HeaderMenu items={headItems} onClose={() => setHeadMenu(false)} />}
      {infoOf && <MessageInfoSheet m={infoOf} members={c?.members ?? []} me={user?.id} onClose={() => setInfoOf(null)} />}
      {reportOf && <ReportSheet m={reportOf} onClose={() => setReportOf(null)} />}
      {settings && c && <ChatSettings conv={c} onClose={() => setSettings(false)} onSaved={() => conv.reload()} extra={<ChatLockSection conversationId={id} locked={!!c.me?.locked} onChange={() => { conv.reload(); onRead(); }} />} />}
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

/** قائمة خيارات المحادثة في القائمة الجانبية: تثبيت، كتم، أرشفة، قبول الطلب */
function ConvMenu({ c, onDone, onClose }: { c: Conv; onDone: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const patch = async (b: Record<string, unknown>) => { onClose(); try { await api(`/conversations/${c.id}/me`, { method: "PATCH", body: b }); onDone(); } catch (e) { toast(errorText(e, t)); } };
  const muted = isMuted(c);
  return (
    <div className="msg-menu-backdrop" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }}>
      <div className="msg-menu conv-menu" role="menu" onClick={(e) => { e.preventDefault(); e.stopPropagation(); }} data-testid="conv-menu">
        {c.isRequest && <button role="menuitem" onClick={() => patch({ acceptRequest: true })}><Icon name="check" size={18} /> {t("chat.accept")}</button>}
        <button role="menuitem" onClick={() => patch({ pinned: !c.pinned })} data-testid="conv-pin"><Icon name="pin" size={18} /> {c.pinned ? t("chat.unpinChat") : t("chat.pinChat")}</button>
        <button role="menuitem" onClick={() => patch({ mutedUntil: muted ? null : new Date(Date.now() + 365 * 86400_000).toISOString() })} data-testid="conv-mute"><Icon name={muted ? "bell" : "bell-off"} size={18} /> {muted ? t("chat.unmute") : t("chat.mute")}</button>
        <button role="menuitem" onClick={() => patch({ archived: !c.archived })} data-testid="conv-archive"><Icon name="archive" size={18} /> {c.archived ? t("chat.unarchive") : t("chat.archive")}</button>
      </div>
    </div>
  );
}

export default function Messages() {
  const { id } = useParams();
  const { t } = useI18n();
  const [filter, setFilter] = useState<"inbox" | "requests" | "archived">("inbox");
  const [view, setView] = useState<"all" | "unread" | "groups">("all");
  const [q, setQ] = useState("");
  const [newChat, setNewChat] = useState(false);
  const [menuFor, setMenuFor] = useState<Conv | null>(null);
  const list = useAsync(() => api<{ items: Conv[] }>("/conversations", { query: { filter } }), [filter]);
  // ضغطتان على زر الرسائل: تحديث القائمة وعدد غير المقروء فقط؛ المحادثة المفتوحة ونصها غير المرسل لا يُمسّان
  useTabRefresh("/messages", () => { if (!list.loading) list.reload(); });
  useEffect(() => {
    const s = getSocket();
    const h = () => list.reload();
    s?.on("message:new", h); s?.on("conversation:new", h);
    return () => { s?.off("message:new", h); s?.off("conversation:new", h); };
  }, [list.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  // إعادة الرسم عند انتهاء آخر رسالة مؤقتة في القائمة (حتى لا يبقى نصها ظاهراً)
  const [, setTick] = useState(0);
  useEffect(() => {
    const next = Math.min(...(list.data?.items ?? []).map((c) => (c.lastMessage?.expiresAt ? new Date(c.lastMessage.expiresAt).getTime() : Infinity)).filter((x) => x > Date.now()));
    if (!Number.isFinite(next)) return;
    const tm = setTimeout(() => setTick((x) => x + 1), Math.min(next - Date.now() + 50, 2 ** 31 - 1));
    return () => clearTimeout(tm);
  });
  const needle = q.trim().toLowerCase();
  const items = (list.data?.items ?? []).filter((c) => (view === "unread" ? c.unread > 0 : view === "groups" ? c.type === "group" : true)
    && (!needle || convName(c).toLowerCase().includes(needle) || c.members.some((m) => m.username?.toLowerCase().includes(needle))));
  return (
    <main className={`chat ${id ? "has-thread" : ""}`}>
      <aside className="chat-list">
        <div className="row between" style={{ padding: 16 }}><h1 className="h2">{t("messages.title")}</h1><button className="icon-btn" onClick={() => setNewChat(true)} aria-label={t("messages.newChat")}><Icon name="plus" /></button></div>
        <div style={{ padding: "0 16px" }} className="stack-1">
          <input className="input" type="search" placeholder={t("messages.search")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("messages.search")} data-testid="conv-search" />
          <Tabs value={filter} onChange={setFilter} items={[["inbox", t("messages.inbox")], ["requests", t("messages.requests")], ["archived", t("chat.archived")]]} />
          <div className="chip-row" style={{ marginBottom: 0 }}>{(["all", "unread", "groups"] as const).map((v) => <button key={v} className={`chip ${view === v ? "active" : ""}`} onClick={() => setView(v)} aria-pressed={view === v}>{t(`chat.${v}`)}</button>)}</div>
        </div>
        {list.loading && !list.data ? <div style={{ padding: 16 }}><Loading /></div> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data?.items.length ? <Empty icon="chat" title={t("messages.empty")} sub={t("messages.emptySub")} action={<button className="btn btn-primary btn-sm" onClick={() => setNewChat(true)}>{t("messages.newChat")}</button>} /> :
          !items.length ? <Empty icon="search" title={t("chat.noMatch")} /> :
          items.map((c, i) => (
            <Link key={c.id} to={`/messages/${c.id}`} className={`chat-item appear ${c.id === id ? "active" : ""}`} style={stagger(i)} data-testid="conv-item"
              onContextMenu={(e) => { e.preventDefault(); setMenuFor(c); }}>
              <Avatar src={c.avatarUrl ?? c.members[0]?.avatarUrl} name={convName(c)} online={c.members[0]?.online} size={48} userId={c.type === "direct" ? c.members[0]?.id : null} />
              <div className="grow" style={{ minWidth: 0 }}><div className="row between"><b className="ellipsis">{convName(c)}</b><span className="row" style={{ gap: 4 }}>{c.locked && <Icon name="lock" size={13} className="faint" />}{c.pinned && <Icon name="pin" size={13} className="faint" />}{isMuted(c) && <Icon name="bell-off" size={13} className="faint" />}{c.lastMessageAt && <span className="faint xs">{timeAgo(c.lastMessageAt, t)}</span>}</span></div>
                <div className="row between"><span className={`small ellipsis ${c.unread ? "" : "muted"}`}>{lastPreview(c.lastMessage, t)}</span>{c.unread > 0 && <span className="count" style={{ background: isMuted(c) ? "var(--surface-3, #555)" : "var(--purple)", borderRadius: 10, padding: "0 6px", fontSize: 11 }}>{c.unread}</span>}</div></div>
              <button type="button" className="icon-btn conv-more" aria-label={t("chat.chatOptions")} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setMenuFor(c); }} data-testid="conv-more"><Icon name="more" size={18} /></button>
            </Link>))}
      </aside>
      {id ? <Thread key={id} id={id} onRead={list.reload} /> : <section className="thread thread-empty"><Empty icon="chat" title={t("messages.pick")} /></section>}
      {newChat && <NewChat onClose={() => setNewChat(false)} />}
      {menuFor && <ConvMenu c={menuFor} onDone={list.reload} onClose={() => setMenuFor(null)} />}
    </main>
  );
}
void UserLine;
