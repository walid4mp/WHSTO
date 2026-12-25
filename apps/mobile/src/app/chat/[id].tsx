import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import { api, abs, ApiError, isCancelled, uploadUri, waitReady, type MediaRef } from "../../lib/api";
import { checkFile, fileFromAsset, getLimits, type PickedFile } from "../../lib/media";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { focusConversation, getSocket } from "../../lib/realtime";
import { discard, enqueue, onOutbox, pendingFor, retry, type OutItem } from "../../lib/outbox";
import { textDir } from "../../lib/textDir";
import { useAsync } from "../../lib/useAsync";
import { uuid } from "../../lib/uuid";
import { timeAgo } from "@whsto/i18n";
import { Avatar, Button, Empty, ErrorState, IconButton, Loading, Row, Screen, Txt, Verified, useToast } from "../../components/ui";
import { VideoBlock } from "../../components/Post";
import { Icon } from "../../components/Icon";
import { convName, lastPreview } from "../../lib/chat";
import { ChatBackground, isLightBg } from "../../lib/chatBg";
import { ChatSettings, ForwardSheet, MessageMenu, Reactions, Ticks, type MenuAction } from "../../components/chat/ChatParts";
import { VoicePlayer, VoiceRecorder, type VoiceResult } from "../../components/chat/Voice";
import { LiveMapSheet, LocationBubble, LocationSheet, type Loc } from "../../components/chat/Location";
import { ChatLockSection, DraftBanner, DraftSheet, LockScreen, NotesSheet, startDraft, type DraftState, type DraftStatus } from "../../components/chat/Collab";
import { unlockHeaders } from "../../lib/chatLock";
import { ThreadChip, ThreadSheet, msgText, type ThreadInfo } from "../../components/chat/Threads";
import { PollBubble, PollSheet, ScheduleSheet, ScheduledListSheet, ToolsSheet, statusLine, type Poll, type Scheduled } from "../../components/chat/Tools";
import { activeHere, onLiveSharesChange, resumeLocal, stopLocal, stopShare } from "../../lib/liveShare";
import { EphemeralBubble, MessageOptionsSheet, NO_OPTS, OptsChip, TtlBadge, hasOpts, optsPayload, type Eph, type MsgOpts } from "../../components/chat/Ephemeral";
import { useCalls } from "../../components/Calls";
import { C, R, S } from "../../lib/theme";
import { StoryThumb } from "../../components/stories/Highlights";
import { GiftPicker } from "../../components/Gifts";
import { useFx, type GiftEvent } from "../../components/motion";
import { giftAsset } from "../../lib/svga";
import { Sheet } from "../../components/ui";
import { viewerStore } from "../../components/stories/viewerStore";
import type { StoryAuthor, StoryData } from "../../components/stories/model";

type Msg = { id: string; clientId?: string | null; pending?: boolean; failed?: string | null; profile?: { id: string; username?: string; displayName?: string; avatarUrl?: string | null; verifiedType?: string | null; unavailable?: boolean } | null; conversationId: string; kind?: string; post?: SharedPost | null; story?: SharedStory | null; body: string | null; createdAt: string; editedAt?: string | null; deleted?: boolean; mine?: boolean; media?: { kind: string; urls: Record<string, string>; durationMs?: number | null } | null; sticker?: { url: string } | null; replyTo?: { id?: string; body: string | null; kind?: string } | null; meta?: Record<string, any> | null; reactions?: { userId: string; type: string }[]; pinned?: boolean; forwarded?: boolean; sender?: { id: string; displayName: string; avatarUrl?: string | null }; ephemeral?: Eph; expiresAt?: string | null; location?: Loc | null; poll?: Poll | null; threadRootId?: string | null; thread?: ThreadInfo | null; bookmarked?: boolean };

type Member = { id: string; displayName: string; avatarUrl?: string | null };
/** رسالة هدية → حدث للمسرح المركزي (المعرّف = رقم معاملة الهدية، فلا تُعرض مرتين) */
function giftEventOf(m: Msg, members: Member[], replay = false): GiftEvent | null {
  const meta = m.meta;
  if (!meta?.gift) return null;
  const receiver = members.find((u) => u.id === meta.receiverId);
  const sender = members.find((u) => u.id === m.sender?.id) ?? m.sender;
  return { id: replay ? `replay:${uuid()}` : String(meta.giftTxId ?? m.id), gift: meta.gift, quantity: Number(meta.quantity ?? 1), coins: Number(meta.coins ?? 0), sender: sender ? { id: sender.id, displayName: sender.displayName, avatarUrl: sender.avatarUrl } : undefined, receiver: receiver ? { id: receiver.id, displayName: receiver.displayName, avatarUrl: receiver.avatarUrl } : undefined, receiverId: meta.receiverId };
}
function GiftBubble({ m, members, onReplay }: { m: Msg; members: Member[]; onReplay: () => void }) {
  const { t, locale } = useI18n();
  const g = m.meta?.gift;
  if (!g) return <Txt>{t("messages.preview.gift")}</Txt>;
  const to = members.find((u) => u.id === m.meta?.receiverId)?.displayName;
  return (
    <Pressable testID="gift-msg" onPress={onReplay} accessibilityRole="button" accessibilityLabel={t("gifts.replay")} style={{ flexDirection: "row", alignItems: "center", gap: S(1) }}>
      <Image source={{ uri: giftAsset(g.iconUrl) }} style={{ width: 60, height: 60 }} contentFit="contain" />
      <View style={{ gap: 2, flexShrink: 1 }}>
        <Txt variant="bold">{g.name?.[locale] ?? g.name?.en} ×{Number(m.meta?.quantity ?? 1)}</Txt>
        {!!to && <Txt variant="small">{t("gifts.to", { name: to })}</Txt>}
        <Row gap={0.5}><Icon name="play" size={12} color={C.gold} /><Txt variant="faint">{t("gifts.replay")}</Txt></Row>
      </View>
    </Pressable>
  );
}

type SharedPost = { id: string; unavailable?: boolean; type?: string; body?: string; mediaCount?: number; author?: { displayName: string; username: string; avatarUrl: string | null; verifiedType?: string | null }; media?: { kind: string; urls: Record<string, string> }[] };

/** منشور مُشارك داخل المحادثة: معاينة (صورة، صاحب المنشور، الوصف) تفتح المنشور الأصلي؛ وما لم يعد متاحاً يظهر كذلك */
type SharedStory = StoryData & { unavailable?: boolean; author?: StoryAuthor };
/** قصة مُشارَكة أو رد على قصة: تُفتح في العارض إن كانت ما تزال متاحة للمستخدم (الخادم يتحقق من الصلاحية) */
function SharedStoryCard({ st, reply }: { st: SharedStory | null | undefined; reply?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  if (!st || st.unavailable) return (
    <Row gap={1} testID="shared-story" style={{ padding: S(1.25), borderRadius: R.md, backgroundColor: C.surface2, marginBottom: 4 }}>
      <Icon name="clock" size={18} color={C.muted} /><Txt variant="muted">{t("stories.unavailable")}</Txt>
    </Row>
  );
  const a = st.author;
  const show = async () => {
    try {
      const r = await api<{ story: StoryData; author: StoryAuthor }>(`/stories/${st.id}`);
      viewerStore.open({ groups: [{ author: r.author, stories: [r.story], isSelf: false }], start: 0, startStory: 0 });
    } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <Pressable onPress={show} accessibilityRole="button" testID="shared-story" accessibilityLabel={`${reply ? t("stories.repliedToStory") : t("stories.sharedStory")}: ${a?.displayName ?? ""}`}
      style={{ flexDirection: "row", alignItems: "center", gap: S(1), padding: S(1), borderRadius: R.md, backgroundColor: C.surface2, marginBottom: 4, maxWidth: 260 }}>
      <StoryThumb story={st} size={56} />
      <View style={{ flexShrink: 1, gap: 2 }}>
        <Txt variant="faint">{reply ? t("stories.repliedToStory") : t("stories.sharedStory")}</Txt>
        {a && <Row gap={0.5}><Avatar uri={a.avatarUrl} name={a.displayName} size={20} /><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{a.displayName}</Txt></Row>}
      </View>
    </Pressable>
  );
}

function SharedPostCard({ p }: { p: SharedPost | null | undefined }) {
  const { t } = useI18n();
  if (!p || p.unavailable) {
    return (
      <View style={{ width: 240, flexDirection: "row", alignItems: "center", gap: S(1), padding: S(1.5), borderRadius: R.md, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border }}>
        <Icon name="eye" size={18} color={C.muted} /><Txt variant="muted" style={{ flex: 1 }}>{t("share.unavailable")}</Txt>
      </View>
    );
  }
  const m = p.media?.[0];
  const thumb = m ? m.urls.poster ?? m.urls.md ?? m.urls.sm ?? m.urls.lg : undefined;
  const a = p.author;
  return (
    <Pressable onPress={() => router.push(`/post/${p.id}`)} accessibilityRole="link" accessibilityLabel={`${t("share.sharedPost")}: ${a?.displayName ?? ""}`}
      style={({ pressed }) => ({ width: 240, borderRadius: R.md, overflow: "hidden", backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, opacity: pressed ? 0.85 : 1 })}>
      <Row gap={0.75} style={{ padding: S(1) }}>
        <Avatar uri={a?.avatarUrl} name={a?.displayName} size={28} />
        <Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{a?.displayName}</Txt>
        <Verified type={a?.verifiedType} size={14} />
      </Row>
      {thumb && (
        <View>
          <Image source={{ uri: abs(thumb) }} style={{ width: 240, height: m?.kind === "video" ? 300 : 220 }} contentFit="cover" />
          {m?.kind === "video" && <View style={{ position: "absolute", inset: 0, alignItems: "center", justifyContent: "center" }}><View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center" }}><Icon name="play" size={24} color="#fff" fill /></View></View>}
          {(p.mediaCount ?? 0) > 1 && <View style={{ position: "absolute", top: 6, end: 6 }}><Icon name="layers" size={18} color="#fff" /></View>}
        </View>
      )}
      {!!p.body && <Txt numberOfLines={3} style={{ paddingHorizontal: S(1), paddingTop: S(1) }}>{p.body}</Txt>}
      <Row gap={0.5} style={{ padding: S(1) }}><Icon name="share" size={14} color={C.violet} /><Txt variant="small" style={{ color: C.violet }}>{t("share.open")}</Txt></Row>
    </Pressable>
  );
}

/** دمج صفحة جديدة من الخادم مع ما في الشاشة دون تكرار (بالمعرّف أو بمعرّف العميل) */
function mergeMsgs(fresh: Msg[], old: Msg[]): Msg[] {
  const ids = new Set(fresh.map((m) => m.id)), cids = new Set(fresh.map((m) => m.clientId).filter(Boolean));
  const keep = old.filter((m) => !ids.has(m.id) && !(m.clientId && cids.has(m.clientId)));
  return [...fresh, ...keep].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}
const localMsg = (it: OutItem, me?: string): Msg => ({ id: `local:${it.clientId}`, clientId: it.clientId, conversationId: it.conversationId, kind: "text", body: it.body, createdAt: it.createdAt, mine: true, pending: it.state === "pending", failed: it.state === "failed" ? it.error ?? "network" : null, sender: me ? { id: me, displayName: "" } : undefined });

const fmtDur = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
/** بطاقة مكالمة داخل المحادثة: الاتجاه والنوع والحالة والمدة، وزر معاودة الاتصال */
function CallCard({ m, me, onCall }: { m: Msg; me?: string; onCall: (media: "voice" | "video") => void }) {
  const { t } = useI18n();
  const meta = m.meta ?? {};
  const video = meta.media === "video", out = meta.initiatorId === me;
  const reason: string | undefined = meta.reason;
  const missed = !out && !meta.answered && (reason === "no_answer" || reason === "cancelled");
  const status = meta.status === "ringing" ? t("chat.callRinging") : meta.status === "active" ? t("chat.callActive")
    : missed ? t("chat.callMissed") : reason === "declined" ? t("chat.callDeclined") : reason === "no_answer" ? t("chat.callNoAnswer")
    : reason === "cancelled" ? t("chat.callCancelled") : reason === "disconnected" ? t("chat.callDisconnected") : "";
  const dur = Number(meta.durationSec ?? 0);
  const color = missed || reason === "declined" ? C.danger : C.text;
  return (
    <View testID="call-card" style={{ flexDirection: "row", alignItems: "center", gap: S(1.25), minWidth: 200 }}>
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: missed ? "rgba(255,80,80,0.15)" : "rgba(255,255,255,0.12)", alignItems: "center", justifyContent: "center" }}>
        <Icon name={video ? "video" : "phone"} size={20} color={missed ? C.danger : C.gold} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant="bold" style={{ color: m.mine ? "#fff" : color }}>{t(out ? (video ? "chat.callOutVideo" : "chat.callOutVoice") : (video ? "chat.callInVideo" : "chat.callInVoice"))}</Txt>
        <Txt variant="faint" style={{ color: m.mine ? "#E8E0FF" : C.muted }}>{[status, dur > 0 ? fmtDur(dur) : ""].filter(Boolean).join(" · ")}</Txt>
      </View>
      {meta.status !== "ringing" && meta.status !== "active" && (
        <IconButton testID="call-back" name={video ? "video" : "phone"} size={18} label={t("chat.callBack")} color={m.mine ? "#fff" : C.purple} onPress={() => onCall(video ? "video" : "voice")} />
      )}
    </View>
  );
}
/** حساب مُشارَك: يفتح الملف الشخصي بالمعرّف الثابت فيبقى صحيحاً حتى بعد تغيير اسم المستخدم */
function ProfileCard({ p }: { p: Msg["profile"] }) {
  const { t } = useI18n();
  if (!p || p.unavailable) return <Row gap={1}><Icon name="user" size={18} color={C.muted} /><Txt variant="muted">{t("chat.profileUnavailable")}</Txt></Row>;
  return (
    <Pressable testID="profile-card" onPress={() => router.push(`/u/${p.username ?? p.id}`)} accessibilityRole="link" accessibilityLabel={`${t("chat.profileShared")}: ${p.displayName}`}
      style={{ width: 230, borderRadius: R.md, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: S(1.25), gap: S(1) }}>
      <Txt variant="faint">{t("chat.profileShared")}</Txt>
      <Row gap={1}>
        <Avatar uri={p.avatarUrl} name={p.displayName} size={44} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Row gap={0.5}><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{p.displayName}</Txt><Verified type={p.verifiedType} size={14} /></Row>
          {!!p.username && <Txt variant="faint" numberOfLines={1}>@{p.username}</Txt>}
        </View>
      </Row>
      <Txt variant="small" style={{ color: C.violet }}>{t("chat.viewProfile")}</Txt>
    </Pressable>
  );
}

/** ملاحظة نظام داخل المحادثة (تغيير الرسائل المؤقتة…) */
function SystemNote({ m, members }: { m: Msg; members: Member[] }) {
  const { t } = useI18n();
  const b = m.body ?? "";
  if (b === "loc_arrived" || b === "loc_left") {
    const name = members.find((u) => u.id === m.meta?.userId)?.displayName ?? m.sender?.displayName ?? "";
    return <View testID="loc-note" style={{ alignSelf: "center", backgroundColor: "rgba(0,0,0,0.35)", borderRadius: R.pill, paddingHorizontal: S(1.5), paddingVertical: 4 }}><Txt variant="faint" style={{ color: "#ddd" }}>📍 {t(b === "loc_arrived" ? "loc.arrived" : "loc.left", { name, place: (m.meta?.label as string) || t("loc.destDefault") })}</Txt></View>;
  }
  if (b === "screenshot") {
    const who = members.find((u) => u.id === m.meta?.userId)?.displayName ?? m.sender?.displayName ?? "";
    return <View style={{ alignSelf: "center", backgroundColor: "rgba(0,0,0,0.35)", borderRadius: R.pill, paddingHorizontal: S(1.5), paddingVertical: 4 }}><Txt variant="faint" style={{ color: "#ddd" }}>📸 {t("smart.screenshotTaken", { name: who })}</Txt></View>;
  }
  const n = Number(b.slice(13));
  const txt = b.startsWith("disappearing:") ? `${t("chat.disappearing")}: ${n ? t(n <= 3600 ? "chat.dHour" : n <= 86400 ? "chat.dDay" : "chat.dWeek") : t("chat.dOff")}` : b.startsWith("theme:") || b === "updated" ? "⚙️" : b === "group_created" ? t("chat.groupCreated") : b;
  return <View style={{ alignSelf: "center", backgroundColor: "rgba(0,0,0,0.35)", borderRadius: R.pill, paddingHorizontal: S(1.5), paddingVertical: 4 }}><Txt variant="faint" style={{ color: "#ddd" }}>{txt}</Txt></View>;
}

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, rtl } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const calls = useCalls();
  const fx = useFx();
  const [giftTo, setGiftTo] = useState<Member | null>(null);
  const [chooseGift, setChooseGift] = useState(false);
  const membersRef = useRef<Member[]>([]);
  const conv = useAsync(() => api<{ conversation: any }>(`/conversations/${id}`), [id]);
  const [msgs, setMsgs] = useState<Msg[]>([]); // الأحدث أولاً (قائمة مقلوبة)
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "locked">("loading");
  const stateRef = useRef(state);
  stateRef.current = state;
  const [notesOpen, setNotesOpen] = useState(false);
  const [draftSt, setDraftSt] = useState<DraftStatus | null>(null);
  const [draftOpen, setDraftOpen] = useState<DraftState | null>(null);
  const [err, setErr] = useState<unknown>(null);
  // حقل الكتابة غير متحكَّم فيه: لوحة المفاتيح العربية (والتصحيح التلقائي) تحتفظ بالنص أثناء التركيب
  // ولا يُعاد ضبطه مع كل حرف؛ النص في مرجع، والحالة لما تحتاجه الواجهة فقط
  const textRef = useRef("");
  const [hasText, setHasText] = useState(false);
  const [seed, setSeed] = useState({ key: 0, value: "" });
  const [dir, setDir] = useState<"rtl" | "ltr">(rtl ? "rtl" : "ltr");
  const [delivAt, setDelivAt] = useState<Record<string, string | null>>({});
  const [presence, setPresence] = useState<Record<string, { online: boolean | null; lastSeenAt: string | null }>>({});
  // من يكتب الآن: المستخدم → وقت انتهاء الإشارة
  const [typers, setTypers] = useState<Record<string, number>>({});
  const [threadOf, setThreadOf] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const [menu, setMenu] = useState<Msg | null>(null);
  const [forward, setForward] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [pinnedMsg, setPinnedMsg] = useState<Msg | null>(null);
  const [search, setSearch] = useState<{ q: string; items: Msg[] | null; type?: string } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [readAt, setReadAt] = useState<Record<string, string | null>>({});
  const [recording, setRecording] = useState(false);
  // خيارات الرسالة التالية، وساعة تُخفي الرسائل المنتهية فور انتهائها
  const [opts, setOpts] = useState<MsgOpts>(NO_OPTS);
  const [optsOpen, setOptsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [sched, setSched] = useState<{ edit?: Scheduled } | null>(null);
  const [schedList, setSchedList] = useState(false);
  const [scheduled, setScheduled] = useState<Scheduled[]>([]);
  const loadScheduled = () => api<{ items: Scheduled[] }>(`/conversations/${id}/scheduled`).then((r) => setScheduled(r.items)).catch(() => {});
  useEffect(() => { setScheduled([]); void loadScheduled(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  // القائمة الفارغة تُغلق تلقائياً (بعد «إرسال الآن» أو الإلغاء)
  useEffect(() => { if (schedList && !scheduled.length) setSchedList(false); }, [schedList, scheduled.length]);
  const [now, setNow] = useState(() => Date.now());
  const [locOpen, setLocOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [, setShareTick] = useState(0);
  useEffect(() => onLiveSharesChange(() => setShareTick((x) => x + 1)), []);
  const liveActive = (m: Msg) => m.kind === "location" && !!m.location?.live && !!m.location.active && !m.deleted && (!m.location.expiresAt || new Date(m.location.expiresAt).getTime() > now);
  const anyLive = msgs.some(liveActive);
  const myLiveHere = msgs.filter((m) => liveActive(m) && m.sender?.id === user?.id && activeHere().includes(m.id));
  // استئناف مشاركاتي المباشرة التي بدأت من هذا الجهاز (إن ما زالت نشطة)
  useEffect(() => { void resumeLocal(msgs.filter((m) => liveActive(m) && m.sender?.id === user?.id).map((m) => ({ id: m.id, expiresAt: m.location!.expiresAt! }))); }, [msgs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const timedMsgs = msgs.some((m) => m.expiresAt || liveActive(m));
  useEffect(() => { if (!timedMsgs) return; const tm = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(tm); }, [timedMsgs]);
  const listRef = useRef<FlatList<Msg>>(null);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  // ملف قيد الإرسال في المحادثة: نسبة التقدم، الإلغاء، وإعادة المحاولة دون إعادة الاختيار
  const [upl, setUpl] = useState<{ cid?: string; file: PickedFile | VoiceResult; voice?: VoiceResult; progress: number; state: "uploading" | "processing" | "error"; error?: unknown; ready?: MediaRef } | null>(null);
  const uplCtl = useRef<AbortController | null>(null);
  const lastTyping = useRef(0);
  const typingStop = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** يضع نصاً في الحقل (بدء تعديل أو استعادة مسودة) */
  const setComposer = useCallback((v: string, focus = false) => {
    textRef.current = v; setHasText(!!v.trim()); setDir(textDir(v, rtl));
    setSeed((x) => ({ key: x.key + 1, value: v }));
    if (focus) setTimeout(() => input.current?.focus(), 60);
  }, [rtl]);
  const clearComposer = () => { textRef.current = ""; setHasText(false); input.current?.clear(); };
  const stopTyping = useCallback(() => {
    if (typingStop.current) { clearTimeout(typingStop.current); typingStop.current = null; }
    if (lastTyping.current) { lastTyping.current = 0; getSocket()?.emit("typing", { conversationId: id, typing: false }); }
  }, [id]);
  const markRead = useCallback(() => { api(`/conversations/${id}/read`, { method: "POST" }).catch(() => {}); }, [id]);

  const load = useCallback(async (c: string | null) => {
    try {
      const r = await api<{ items: Msg[]; nextCursor: string | null }>(`/conversations/${id}/messages`, { query: { cursor: c ?? undefined }, headers: unlockHeaders(id) });
      setMsgs((m) => (c ? [...m, ...r.items.filter((x) => !m.some((y) => y.id === x.id))] : mergeMsgs(r.items, m))); setCursor((prev) => (c ? r.nextCursor : prev ?? r.nextCursor)); setState("ready");
      if (!c) markRead();
    } catch (e) {
      // محادثة مقفلة (أو انتهى رمز فتحها): شاشة الرمز بدل الرسائل
      if (e instanceof ApiError && e.code === "conversation_locked") { setMsgs([]); setPinnedMsg(null); setState("locked"); return; }
      setErr(e); setState("error");
    }
  }, [id, markRead]);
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
  const loadPinned = useCallback(() => { api<{ items: Msg[] }>(`/conversations/${id}/messages`, { query: { pinned: "true", limit: 1 }, headers: unlockHeaders(id) }).then((r) => setPinnedMsg(r.items[0] ?? null), () => {}); }, [id]);
  useEffect(() => { load(null); loadPinned(); }, [load, loadPinned]); // الحالة تبدأ "loading"، وكل محادثة شاشة مستقلة
  useEffect(() => {
    const ms = conv.data?.conversation?.members;
    if (!ms) return;
    setReadAt(Object.fromEntries(ms.map((m: any) => [m.id, m.lastReadAt ?? null])));
    setDelivAt(Object.fromEntries(ms.map((m: any) => [m.id, m.lastDeliveredAt ?? null])));
    setPresence(Object.fromEntries(ms.map((m: any) => [m.id, { online: m.online ?? null, lastSeenAt: m.lastSeenAt ?? null }])));
  }, [conv.data]);
  // المحادثة المفتوحة: لا إشعار هاتف لرسائلها، ورسائل الصادر المحفوظة تظهر بحالتها
  useEffect(() => {
    focusConversation(id);
    void pendingFor(id).then((list) => { if (list.length) setMsgs((x) => mergeMsgs(list.map((it) => localMsg(it, user?.id)), x)); });
    const off = onOutbox((e) => {
      if (e.item.conversationId !== id) return;
      if (e.type === "sent") setMsgs((x) => { const real = { ...e.message, mine: true }; const rest = x.filter((y) => y.clientId !== e.item.clientId && y.id !== real.id); return mergeMsgs([real], rest); });
      else setMsgs((x) => (x.some((y) => y.clientId === e.item.clientId) ? x.map((y) => (y.clientId === e.item.clientId && y.id.startsWith("local:") ? localMsg(e.item, user?.id) : y)) : mergeMsgs([localMsg(e.item, user?.id)], x)));
    });
    return () => { off(); focusConversation(null); stopTyping(); };
  }, [id, user?.id, stopTyping]);
  useEffect(() => {
    const s = getSocket();
    const onMsg = (m: Msg) => {
      if (m.conversationId !== id || stateRef.current === "locked") return;
      setTypers((x) => { if (!m.sender?.id || !(m.sender.id in x)) return x; const n = { ...x }; delete n[m.sender.id]; return n; });
      // رد في سلسلة: لا يُضاف للمحادثة الرئيسية؛ يتحدث عدّاد الرسالة الأصلية فقط
      if (m.threadRootId) { setMsgs((x) => x.map((y) => (y.id === m.threadRootId ? { ...y, thread: { count: (y.thread?.count ?? 0) + 1, lastAt: m.createdAt, participants: [...new Set([...(y.thread?.participants ?? []), m.sender?.id ?? ""])].slice(0, 3) } } : y))); return; }
      // هدية من الطرف الآخر: تُعرض على المسرح فور وصولها (هدية المرسل نفسه عُرضت عند الإرسال)
      if (m.kind === "gift" && m.sender?.id !== user?.id) { const ev = giftEventOf(m, membersRef.current); if (ev) fx.play(ev); }
      // رسالة وصلت عبر الاتصال قبل رد الطلب: تحل محل النسخة المحلية بنفس معرّف العميل
      setMsgs((x) => (x.some((y) => y.id === m.id) ? x : mergeMsgs([{ ...m, mine: m.sender?.id === user?.id }], x.filter((y) => !(m.clientId && y.clientId === m.clientId && y.id.startsWith("local:"))))));
      if (m.sender?.id !== user?.id) markRead();
    };
    const onTyping = (p: { conversationId: string; typing: boolean; userId?: string }) => {
      if (p.conversationId !== id || !p.userId || p.userId === user?.id) return;
      // تنتهي الإشارة وحدها بعد 6 ثوانٍ إن لم تتجدد (احتياط إن انقطع اتصال الكاتب)
      setTypers((x) => { const n = { ...x }; if (p.typing) n[p.userId!] = Date.now() + 6000; else delete n[p.userId!]; return n; });
    };
    const onDelivered = (p: { conversationId: string; userId: string; at: string }) => { if (p.conversationId === id) setDelivAt((r) => ({ ...r, [p.userId]: p.at })); };
    const onPresence = (p: { userId: string; online: boolean | null; lastSeenAt: string | null }) => { setPresence((r) => (p.userId in r ? { ...r, [p.userId]: { online: p.online, lastSeenAt: p.lastSeenAt } } : r)); if (!p.online) setTypers((x) => { if (!(p.userId in x)) return x; const n = { ...x }; delete n[p.userId]; return n; }); };
    // عودة الاتصال بعد انقطاع: جلب ما فات دون تكرار، وتحديث حالة الأعضاء
    let first = true;
    const onConnect = () => { if (first) { first = false; if (s?.connected) return; } void load(null); conv.reload(); };
    if (s?.connected) first = false;
    const onUpd = (m: Msg) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, ...m, mine: y.mine } : y)));
    const onDel = (m: Msg) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null, media: null } : y)));
    const onReact = (p: { id: string; conversationId: string; userId: string; type: string | null }) => { if (p.conversationId !== id) return; setMsgs((x) => x.map((y) => (y.id === p.id ? { ...y, reactions: [...(y.reactions ?? []).filter((r) => r.userId !== p.userId), ...(p.type ? [{ userId: p.userId, type: p.type }] : [])] } : y))); };
    const onPin = (p: { id: string; conversationId: string; pinned: boolean }) => { if (p.conversationId !== id) return; setMsgs((x) => x.map((y) => (y.id === p.id ? { ...y, pinned: p.pinned } : y))); loadPinned(); };
    const onRead = (p: { conversationId: string; userId: string; at: string }) => { if (p.conversationId === id) setReadAt((r) => ({ ...r, [p.userId]: p.at })); };
    const onOpened = (p: { id: string; conversationId: string; userId: string; opens: number; at: string }) => {
      if (p.conversationId !== id) return;
      setMsgs((x) => x.map((y) => {
        if (y.id !== p.id || !y.ephemeral) return y;
        const e = y.ephemeral;
        if (p.userId === user?.id) return { ...y, ephemeral: { ...e, myOpens: p.opens, remaining: e.viewLimit == null ? null : Math.max(0, e.viewLimit - p.opens) } };
        return e.openedBy ? { ...y, ephemeral: { ...e, openedBy: [...e.openedBy.filter((o) => o.userId !== p.userId), { userId: p.userId, opens: p.opens }] } } : y;
      }));
    };
    s?.on("message:opened", onOpened);
    const onLocUp = (p: { messageId: string; conversationId: string; lat: number; lng: number; accuracy: number | null; heading: number | null; updatedAt: string; atDest: boolean | null }) => {
      if (p.conversationId !== id) return;
      setMsgs((x) => x.map((y) => (y.id === p.messageId && y.location ? { ...y, location: { ...y.location, lat: p.lat, lng: p.lng, accuracy: p.accuracy, heading: p.heading, updatedAt: p.updatedAt, dest: y.location.dest ? { ...y.location.dest, atDest: p.atDest } : null } } : y)));
    };
    const onLocStop = (p: { messageId: string; conversationId: string }) => {
      if (p.conversationId !== id) return;
      void stopLocal(p.messageId);
      setMsgs((x) => x.map((y) => (y.id === p.messageId && y.location ? { ...y, location: { ...y.location, active: false, lat: null, lng: null, dest: null } } : y)));
    };
    s?.on("location:update", onLocUp); s?.on("location:stopped", onLocStop);
    const onPoll = (p: { conversationId: string; messageId: string; poll: Poll }) => { if (p.conversationId === id) setMsgs((x) => x.map((y) => (y.id === p.messageId ? { ...y, poll: p.poll } : y))); };
    const onSched = (p: { conversationId: string }) => { if (p.conversationId === id) void loadScheduled(); };
    s?.on("poll:update", onPoll); s?.on("scheduled:update", onSched);
    s?.on("message:new", onMsg); s?.on("typing", onTyping); s?.on("message:updated", onUpd); s?.on("message:deleted", onDel); s?.on("message:reaction", onReact); s?.on("message:pinned", onPin); s?.on("message:read", onRead);
    s?.on("message:delivered", onDelivered); s?.on("presence", onPresence); s?.on("connect", onConnect);
    return () => {
      s?.off("message:opened", onOpened); s?.off("location:update", onLocUp); s?.off("location:stopped", onLocStop); s?.off("poll:update", onPoll); s?.off("scheduled:update", onSched);
      s?.off("message:delivered", onDelivered); s?.off("presence", onPresence); s?.off("connect", onConnect); s?.off("message:new", onMsg); s?.off("typing", onTyping); s?.off("message:updated", onUpd); s?.off("message:deleted", onDel); s?.off("message:reaction", onReact); s?.off("message:pinned", onPin); s?.off("message:read", onRead); };
  }, [id, user?.id, markRead, fx, loadPinned, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (extra: Record<string, unknown> = {}): Promise<boolean> => {
    if (editing && !extra.mediaId) {
      const m = editing, draft = textRef.current.trim();
      if (!draft) return false;
      setEditing(null); clearComposer();
      try { const r = await api<{ message: Msg }>(`/messages/${m.id}`, { method: "PATCH", body: { body: draft } }); setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, ...r.message, mine: true } : y))); return true; }
      catch (e) { setEditing(m); setComposer(draft, true); toast(errorText(e, t)); return false; }
    }
    const media = !!extra.mediaId;
    const draft = media && extra.kind === "audio" ? "" : textRef.current, reply = replyTo;
    if (!draft.trim() && !media) return false;
    stopTyping();
    if (!media) {
      // نص فقط: يظهر فوراً ويُرسل عبر صندوق الصادر (يبقى محفوظاً ويُعاد بنفس المعرّف إن انقطع الاتصال)
      const clientId = uuid(), createdAt = new Date().toISOString();
      const ex = hasOpts(opts) ? optsPayload(opts) : undefined;
      clearComposer(); setReplyTo(null); if (ex) setOpts(NO_OPTS);
      setMsgs((x) => [{ ...localMsg({ clientId, conversationId: id, body: draft.trim(), createdAt, state: "pending" }, user?.id), replyTo: reply ? { id: reply.id, body: reply.body, kind: reply.kind } : null }, ...x]);
      void enqueue({ clientId, conversationId: id, body: draft.trim(), replyToId: reply?.id, createdAt, extra: ex });
      return true;
    }
    if (draft) clearComposer();
    setReplyTo(null);
    try {
      const o = opts;
      const r = await api<{ message: Msg }>(`/conversations/${id}/messages`, { body: { body: draft.trim() || undefined, clientId: uuid(), replyToId: reply?.id, ...extra, ...optsPayload(o) } });
      if (hasOpts(o)) setOpts(NO_OPTS);
      setMsgs((x) => (x.some((y) => y.id === r.message.id) ? x : [{ ...r.message, mine: true }, ...x]));
      return true;
    } catch (e) { if (draft) setComposer(draft); setReplyTo(reply); toast(errorText(e, t)); return false; }
  };
  const uploadAndSend = async (file: PickedFile | VoiceResult, readyBefore?: MediaRef, voice?: VoiceResult, cidBefore?: string) => {
    uplCtl.current?.abort();
    const c = new AbortController();
    uplCtl.current = c;
    // معرّف ثابت للرسالة: إعادة المحاولة بعد فقدان الرد لا تُنشئ رسالة ثانية
    const cid = cidBefore ?? uuid();
    setUpl({ cid, file, voice, progress: 0, state: readyBefore ? "processing" : "uploading" });
    try {
      let ready = readyBefore;
      if (!ready) {
        const up = await uploadUri(file, { purpose: voice ? "voice" : "message", private: "true" }, { signal: c.signal, onProgress: (p) => setUpl((u) => (u ? { ...u, progress: p } : u)) });
        setUpl((u) => (u ? { ...u, state: "processing", progress: 1 } : u));
        ready = up.media.status === "ready" ? up.media : await waitReady(up.media.id, "kind" in file && file.kind === "video" ? 30 * 60_000 : 3 * 60_000, c.signal);
      }
      // الرسالة تُرسل فقط بعد حفظ الملف وتجهيزه؛ وإن فشل الإرسال نعيده بالملف نفسه دون رفع جديد
      const extra = voice ? { kind: "audio", mediaId: ready.id, waveform: voice.waveform, clientId: cid } : { kind: ready.kind === "video" ? "video" : "image", mediaId: ready.id, clientId: cid };
      if (await send(extra)) setUpl(null);
      else setUpl({ cid, file, voice, progress: 1, state: "error", ready });
    } catch (e) {
      if (isCancelled(e)) { setUpl(null); return; }
      setUpl({ cid, file, voice, progress: 0, state: "error", error: e });
      toast(errorText(e, t));
    }
  };
  const sendMedia = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { toast(t("mobile.photosDenied")); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], quality: 0.85 });
    if (res.canceled || !res.assets?.length) return;
    const file = fileFromAsset(res.assets[0]);
    const bad = checkFile(file, "message", await getLimits());
    if (bad) { toast(errorText(bad, t)); return; }
    void uploadAndSend(file);
  };
  const cancelUpload = () => { uplCtl.current?.abort(); setUpl(null); };
  const onType = (v: string) => {
    textRef.current = v;
    const has = !!v.trim();
    if (has !== hasText) setHasText(has);
    const d = textDir(v, rtl); if (d !== dir) setDir(d);
    if (!has) { stopTyping(); return; }
    // "يكتب" يُرسل عبر الاتصال فقط (لا يُخزَّن)، كل 2.5 ثانية على الأكثر، ويتوقف بعد 3 ثوانٍ بلا كتابة
    if (Date.now() - lastTyping.current > 2500) { lastTyping.current = Date.now(); getSocket()?.emit("typing", { conversationId: id, typing: true }); }
    if (typingStop.current) clearTimeout(typingStop.current);
    typingStop.current = setTimeout(stopTyping, 3000);
  };
  const del = async (m: Msg, scope: "me" | "everyone") => {
    try {
      await api(`/messages/${m.id}`, { method: "DELETE", query: { for: scope } });
      setMsgs((x) => (scope === "me" ? x.filter((y) => y.id !== m.id) : x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null, media: null } : y))));
    } catch (e) { toast(errorText(e, t)); }
  };
  const react = async (m: Msg, emoji: string) => {
    const mineR = (m.reactions ?? []).find((r) => r.userId === user?.id);
    try {
      if (mineR?.type === emoji) await api(`/messages/${m.id}/react`, { method: "DELETE" });
      else await api(`/messages/${m.id}/react`, { body: { emoji } });
    } catch (e) { toast(errorText(e, t)); }
  };
  const act = async (m: Msg, a: MenuAction) => {
    if (a === "reply") { setReplyTo(m); setEditing(null); setTimeout(() => input.current?.focus(), 50); }
    else if (a === "thread") setThreadOf(m.threadRootId ?? m.id);
    else if (a === "bookmark") {
      try {
        await api(`/messages/${m.id}/bookmark`, { method: m.bookmarked ? "DELETE" : "POST" });
        setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, bookmarked: !m.bookmarked } : y)));
        toast(t(m.bookmarked ? "tools.unbookmarked" : "tools.bookmarked"));
      } catch (e) { toast(errorText(e, t)); }
    }
    else if (a === "copy") { await Clipboard.setStringAsync(m.body ?? "").catch(() => {}); toast(t("chat.copied")); }
    else if (a === "edit") { setEditing(m); setReplyTo(null); setComposer(m.body ?? "", true); }
    else if (a === "pin") { try { await api(`/messages/${m.id}/pin`, { body: { pinned: !m.pinned } }); } catch (e) { toast(errorText(e, t)); } }
    else if (a === "forward") setForward(m.id);
    else if (a === "deleteMe") void del(m, "me");
    else if (a === "deleteAll") void del(m, "everyone");
  };
  /** الانتقال إلى رسالة (رد مقتبس، رسالة مثبتة، نتيجة بحث) مع وميض قصير */
  const jump = (mid?: string) => {
    if (!mid) return false;
    const i = msgs.findIndex((m) => m.id === mid);
    if (i < 0) { toast(t("chat.noResults")); return false; }
    listRef.current?.scrollToIndex({ index: i, viewPosition: 0.5, animated: true });
    setFlash(mid); setTimeout(() => setFlash((f) => (f === mid ? null : f)), 1600);
    return true;
  };
  useEffect(() => {
    if (!search || (search.q.trim().length < 2 && !search.type)) return;
    const tm = setTimeout(() => { api<{ items: Msg[] }>(`/conversations/${id}/messages`, { query: { q: search.q.trim().length >= 2 ? search.q.trim() : undefined, type: search.type, limit: 30 }, headers: unlockHeaders(id) }).then((r) => setSearch((s) => (s ? { ...s, items: r.items } : s)), () => {}); }, 300);
    return () => clearTimeout(tm);
  }, [search?.q, search?.type, id]);
  useEffect(() => {
    const vals = Object.values(typers);
    if (!vals.length) return;
    const tm = setTimeout(() => setTypers((x) => Object.fromEntries(Object.entries(x).filter(([, v]) => v > Date.now()))), Math.max(50, Math.min(...vals) - Date.now()));
    return () => clearTimeout(tm);
  }, [typers]); // eslint-disable-line react-hooks/exhaustive-deps

  const c = conv.data?.conversation;
  const others = c?.members?.filter((m: any) => m.id !== user?.id) ?? [];
  const title = c ? convName({ ...c, members: others }) : "";
  membersRef.current = (c?.members ?? []) as Member[];
  const readers = others.map((m: any) => readAt[m.id] ?? null);
  const delivered = others.map((m: any) => delivAt[m.id] ?? null);
  const peer = others.length === 1 ? presence[others[0].id] : undefined;
  const typingIds = Object.keys(typers).filter((u) => u !== user?.id);
  const tname = (u: string) => others.find((m: any) => m.id === u)?.displayName ?? "";
  const typingLabel = !typingIds.length ? "" : others.length <= 1 ? t("messages.typing")
    : typingIds.length === 1 ? t("tools.typingOne", { name: tname(typingIds[0]) }) : typingIds.length === 2 ? t("tools.typingTwo", { a: tname(typingIds[0]), b: tname(typingIds[1]) }) : t("tools.typingMany", { n: typingIds.length });
  const typing = !!typingLabel;
  const status = typing ? typingLabel : (others.length === 1 && statusLine(t, others[0])) || (peer?.online ? t("messages.online") : peer?.lastSeenAt ? t("chat.lastSeen", { time: timeAgo(peer.lastSeenAt, t) }) : "");
  const bgLight = isLightBg(c?.me?.background);
  const openGift = () => { if (others.length === 1) setGiftTo(others[0]); else setChooseGift(true); };
  const canEdit = (m: Msg) => !!m.mine && (m.kind ?? "text") === "text" && !m.deleted && Date.now() - new Date(m.createdAt).getTime() < 15 * 60_000;
  const busy = !!upl && upl.state !== "error";
  const showMic = !hasText && !editing;
  return (
    <Screen>
      <Row style={{ paddingHorizontal: S(1), height: 60, borderBottomWidth: 1, borderBottomColor: C.border }} gap={0.5}>
        <IconButton name="arrow" label={t("common.back")} onPress={() => router.back()} />
        {c && <Pressable style={{ flex: 1, minWidth: 0 }} onPress={() => others.length === 1 && router.push(`/u/${others[0].username}`)}>
          <Row><Avatar uri={c.avatarUrl ?? others[0]?.avatarUrl} name={title} size={40} online={others.length === 1 ? !!peer?.online : others[0]?.online} userId={c.type === "direct" ? others[0]?.id : null} /><View style={{ flex: 1, minWidth: 0 }}><Txt variant="bold" numberOfLines={1}>{title}</Txt><Txt testID="chat-status" variant="faint" numberOfLines={1} style={typing ? { color: C.gold } : undefined}>{status}</Txt></View></Row>
        </Pressable>}
        {c && others.length > 0 && <>
          {anyLive && <IconButton testID="live-map-btn" name="location" size={20} color={C.blue} label={t("loc.map")} onPress={() => setMapOpen(true)} />}
          <IconButton testID="chat-search" name="search" size={20} label={t("chat.searchIn")} onPress={() => setSearch((s) => (s ? null : { q: "", items: null }))} />
          <IconButton name="phone" size={20} label={t("messages.call")} onPress={() => calls.start(id, "voice")} />
          <IconButton name="video" size={20} label={t("messages.video")} onPress={() => calls.start(id, "video")} />
          <IconButton testID="chat-options" name="more" size={20} label={t("chat.chatOptions")} onPress={() => setSettings(true)} />
        </>}
      </Row>
      {search && (
        <View style={{ padding: S(1), gap: S(0.5), borderBottomWidth: 1, borderBottomColor: C.border, backgroundColor: C.surface }}>
          <TextInput testID="chat-search-input" autoFocus value={search.q} onChangeText={(q) => setSearch({ ...search, q, items: q.trim().length < 2 && !search.type ? null : search.items })} placeholder={t("chat.searchIn")} placeholderTextColor={C.faint} accessibilityLabel={t("chat.searchIn")}
            style={{ height: 40, borderRadius: R.lg, backgroundColor: C.surface2, color: C.text, paddingHorizontal: S(1.5), textAlign: rtl ? "right" : "left" }} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: S(0.75) }} keyboardShouldPersistTaps="handled">
            {([["", "fAll"], ["media", "fMedia"], ["audio", "fAudio"], ["file", "fFile"], ["link", "fLink"], ["location", "fLocation"], ["poll", "fPoll"]] as const).map(([v, k]) => (
              <Pressable key={k} testID={`search-type-${v || "all"}`} accessibilityRole="button" accessibilityState={{ selected: (search.type ?? "") === v }} aria-pressed={(search.type ?? "") === v}
                onPress={() => setSearch({ ...search, type: v || undefined, items: !v && search.q.trim().length < 2 ? null : search.items })}
                style={{ paddingHorizontal: S(1.25), paddingVertical: S(0.5), borderRadius: R.pill, backgroundColor: (search.type ?? "") === v ? C.purple : C.surface2 }}>
                <Txt variant="small" style={{ color: (search.type ?? "") === v ? "#fff" : C.text }}>{t(`tools.${k}`)}</Txt>
              </Pressable>))}
          </ScrollView>
          {(search.q.trim().length >= 2 || !!search.type) && search.items && (
            <View testID="chat-search-results" style={{ maxHeight: 220 }}>
              {search.items.length === 0 ? <Txt variant="muted" style={{ padding: S(1) }}>{t("chat.noResults")}</Txt> : (
                <FlatList data={search.items} keyExtractor={(m) => m.id} keyboardShouldPersistTaps="handled" renderItem={({ item: m }) => (
                  <Pressable testID="search-result" onPress={() => { if (m.threadRootId) { setThreadOf(m.threadRootId); setSearch(null); } else if (jump(m.id)) setSearch(null); }} style={{ flexDirection: "row", gap: S(1), paddingVertical: S(1), paddingHorizontal: S(0.5) }}>
                    <Txt numberOfLines={1} style={{ flex: 1 }}>{m.threadRootId ? "💬 " : ""}{msgText(m, t)}</Txt><Txt variant="faint">{timeAgo(m.createdAt, t)}</Txt>
                  </Pressable>)} />
              )}
            </View>
          )}
        </View>
      )}
      {myLiveHere.length > 0 && (
        <Row testID="live-banner" style={{ paddingHorizontal: S(2), paddingVertical: S(0.75), backgroundColor: "rgba(66,133,232,0.15)", borderBottomWidth: 1, borderBottomColor: C.border }}>
          <Icon name="location" size={16} color={C.blue} /><Txt variant="small" style={{ flex: 1 }}>{t("loc.sharingNow")}</Txt>
          <Button small kind="danger" title={t("loc.stop")} onPress={() => myLiveHere.forEach((m) => void stopShare(m.id))} />
        </Row>
      )}
      {pinnedMsg && (
        <Pressable testID="pinned-bar" onPress={() => jump(pinnedMsg.id)} accessibilityRole="button" style={{ flexDirection: "row", alignItems: "center", gap: S(1), paddingHorizontal: S(2), paddingVertical: S(1), backgroundColor: C.surface, borderBottomWidth: 1, borderBottomColor: C.border }}>
          <Icon name="pin" size={16} color={C.gold} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt variant="faint" style={{ color: C.gold }}>{t("chat.pinnedMsg")}</Txt>
            <Txt variant="small" numberOfLines={1}>{pinnedMsg.body ?? lastPreview({ body: null, kind: pinnedMsg.kind, voice: pinnedMsg.meta?.voice, durationMs: pinnedMsg.meta?.durationMs }, t)}</Txt>
          </View>
        </Pressable>
      )}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }} keyboardVerticalOffset={0}>
        {draftSt?.active && state !== "locked" && !draftOpen && <DraftBanner status={draftSt} members={(c?.members ?? []) as Member[]} me={user?.id} onOpen={() => void openDraft(true)} />}
        <View testID="thread-body" style={{ flex: 1 }}>
          <ChatBackground value={c?.me?.background} mediaUrl={c?.me?.backgroundUrl} />
          {state === "locked" ? <LockScreen conversationId={id} onUnlocked={() => { setState("loading"); void load(null); loadPinned(); }} /> : state === "loading" ? <Loading /> : state === "error" ? <ErrorState error={err} onRetry={() => load(null)} /> : (
            <FlatList
              ref={listRef}
              data={msgs.filter((m) => !m.expiresAt || new Date(m.expiresAt).getTime() > now)}
              inverted={msgs.length > 0}
              keyExtractor={(m) => m.id}
              contentContainerStyle={{ padding: S(2), gap: S(1), flexGrow: 1 }}
              onEndReached={() => cursor && load(cursor)}
              onEndReachedThreshold={0.3}
              onScrollToIndexFailed={(info) => { listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true }); setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.5 }), 300); }}
              ListEmptyComponent={<Empty icon="chat" title={t("messages.emptySub")} />}
              renderItem={({ item: m }) => {
                if (m.kind === "system") return <SystemNote m={m} members={membersRef.current} />;
                const mine = m.mine ?? m.sender?.id === user?.id;
                const mm = { ...m, mine };
                const voice = m.media?.kind === "audio";
                return (
                  <View style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "82%", gap: 2 }}>
                    <Pressable testID="msg" onLongPress={() => !m.deleted && !m.id.startsWith("local:") && setMenu(mm)} delayLongPress={350} accessibilityHint={t("chat.actions")}
                      style={{ backgroundColor: mine ? C.purple : C.surface2, borderRadius: R.lg, padding: S(1.5), gap: 4, borderWidth: flash === m.id ? 2 : 0, borderColor: C.gold, ...(bgLight && !mine ? { borderWidth: 1, borderColor: "#0001" } : null) }}>
                      {m.forwarded && !m.deleted && <Row gap={0.5}><Icon name="forward" size={12} color={mine ? "#E8E0FF" : C.muted} /><Txt variant="faint" style={{ color: mine ? "#E8E0FF" : C.muted, fontStyle: "italic" }}>{t("chat.forwardedTag")}</Txt></Row>}
                      {m.replyTo && (
                        <Pressable onPress={() => jump(m.replyTo?.id)} accessibilityRole="button" style={{ borderStartWidth: 3, borderStartColor: mine ? "#fff" : C.violet, paddingStart: S(1), paddingVertical: 2, backgroundColor: "rgba(0,0,0,0.15)", borderRadius: 6 }}>
                          <Txt variant="faint" numberOfLines={2} style={{ color: mine ? "#E8E0FF" : C.muted }}>{m.replyTo.body ?? t((m.replyTo as { protected?: boolean }).protected ? "messages.preview.ephemeral" : `messages.preview.${m.replyTo.kind ?? "file"}`)}</Txt>
                        </Pressable>
                      )}
                      {m.deleted ? <Txt variant="muted" style={{ fontStyle: "italic" }}>{t("messages.deleted")}</Txt> : m.kind === "location" ? <LocationBubble m={m} now={now} mine={mine} /> : m.kind === "poll" ? <PollBubble m={m} mine={mine} now={now} names={(uid) => (uid === user?.id ? t("loc.you") : c?.members?.find((u: { id: string }) => u.id === uid)?.displayName ?? "")} onPoll={(p) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, poll: p } : y)))} /> : m.ephemeral ? <EphemeralBubble m={{ ...m, mine, ephemeral: m.ephemeral }} onOpened={(r) => setMsgs((x) => x.map((y) => (y.id === m.id && y.ephemeral ? { ...y, expiresAt: r.expiresAt, ephemeral: { ...y.ephemeral, myOpens: r.opens, remaining: r.remaining } } : y)))} /> : <>
                        {m.media?.kind === "image" && <Image source={{ uri: abs(m.media.urls.md ?? m.media.urls.lg) }} style={{ width: 220, height: 220, borderRadius: R.md }} contentFit="cover" />}
                        {m.media?.kind === "video" && <View style={{ width: 240, borderRadius: R.md, overflow: "hidden" }}><VideoBlock m={{ id: m.id, kind: "video", status: "ready", urls: m.media.urls }} height={180} /></View>}
                        {voice && m.media && <VoicePlayer id={m.id} src={abs(m.media.urls.audio ?? Object.values(m.media.urls)[0]) ?? ""} waveform={m.meta?.waveform} durationMs={m.meta?.durationMs ?? m.media.durationMs} mine={mine} />}
                        {m.sticker && <Image source={{ uri: abs(m.sticker.url) }} style={{ width: 96, height: 96 }} />}
                        {m.kind === "gif" && m.meta?.gifUrl && <Image source={{ uri: m.meta.gifUrl }} style={{ width: 220, height: 160, borderRadius: R.md }} contentFit="cover" />}
                        {m.kind === "gift" && <GiftBubble m={m} members={membersRef.current} onReplay={() => { const ev = giftEventOf(m, membersRef.current, true); if (ev) fx.play(ev); }} />}
                        {m.kind === "post_share" && <SharedPostCard p={m.post} />}
                        {m.kind === "call" && <CallCard m={mm} me={user?.id} onCall={(media) => calls.start(id, media)} />}
                        {m.kind === "profile_share" && <ProfileCard p={m.profile} />}
                        {(m.kind === "story_share" || m.kind === "story_reply") && <SharedStoryCard st={m.story} reply={m.kind === "story_reply"} />}
                        {!!m.body && m.kind !== "gift" && m.kind !== "call" && <Txt style={[mine ? { color: "#fff" } : null, { writingDirection: textDir(m.body, rtl), textAlign: textDir(m.body, rtl) === "rtl" ? "right" : "left" }]}>{m.body}</Txt>}
                      </>}
                      {!!m.thread?.count && <ThreadChip th={m.thread} mine={mine} onOpen={() => setThreadOf(m.id)} />}
                      <Row gap={0.75} style={{ alignSelf: "flex-end" }}>
                        {m.bookmarked && <Icon name="bookmark" size={11} color={mine ? "#E8E0FF" : C.faint} />}
                        {m.pinned && <Icon name="pin" size={11} color={mine ? "#E8E0FF" : C.faint} />}
                        {!!m.expiresAt && !m.deleted && <TtlBadge expiresAt={m.expiresAt} now={now} color={mine ? "#E8E0FF" : C.faint} />}
                        <Txt variant="faint" style={{ color: mine ? "#E8E0FF" : C.faint }}>{timeAgo(m.createdAt, t)}{m.editedAt ? ` · ${t("messages.edited")}` : ""}</Txt>
                        {mine && !m.deleted && <Ticks m={m} readers={readers} delivered={delivered} />}
                        {!m.deleted && !m.id.startsWith("local:") && <Pressable testID="msg-more" onPress={() => setMenu(mm)} accessibilityRole="button" accessibilityLabel={t("chat.actions")} hitSlop={10}><Icon name="more" size={14} color={mine ? "#E8E0FF" : C.faint} /></Pressable>}
                      </Row>
                    </Pressable>
                    {m.failed && m.clientId && (
                      <Row testID="msg-failed" gap={1} style={{ alignSelf: "flex-end" }}>
                        <Txt variant="faint" style={{ color: C.danger }}>{m.failed === "network" ? t("chat.queued") : `${t("chat.failed")} · ${errorText(new ApiError(400, m.failed, ""), t)}`}</Txt>
                        <Pressable testID="msg-retry" onPress={() => void retry(m.clientId!)} accessibilityRole="button" hitSlop={8}><Txt variant="small" style={{ color: C.violet }}>{t("chat.retry")}</Txt></Pressable>
                        <Pressable onPress={() => { void discard(m.clientId!); setMsgs((x) => x.filter((y) => y.id !== m.id)); }} accessibilityRole="button" hitSlop={8}><Txt variant="small" style={{ color: C.muted }}>{t("chat.discard")}</Txt></Pressable>
                      </Row>
                    )}
                    {!m.id.startsWith("local:") && <Reactions m={m} me={user?.id} mine={mine} onToggle={(e) => void react(m, e)} />}
                  </View>
                );
              }}
            />
          )}
        </View>
        {state !== "locked" && <>
        {(replyTo || editing) && (
          <Row testID={editing ? "editing-bar" : "reply-bar"} style={{ paddingHorizontal: S(2), paddingVertical: S(1), borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.surface }}>
            <Icon name={editing ? "edit" : "reply"} size={16} color={C.violet} />
            <Txt variant="muted" numberOfLines={1} style={{ flex: 1 }}>{editing ? t("chat.editing") : (replyTo?.body ?? t(replyTo?.ephemeral ? "messages.preview.ephemeral" : `messages.preview.${replyTo?.kind ?? "file"}`))}</Txt>
            <IconButton name="x" size={18} label={t("common.cancel")} onPress={() => { if (editing) clearComposer(); setReplyTo(null); setEditing(null); }} />
          </Row>
        )}
        {upl && (
          <Row style={{ paddingHorizontal: S(2), paddingVertical: S(1), borderTopWidth: 1, borderTopColor: C.border, gap: S(1.5), backgroundColor: C.surface }}>
            <View style={{ width: 44, height: 44, borderRadius: R.sm, overflow: "hidden", backgroundColor: C.surface2, alignItems: "center", justifyContent: "center" }}>
              {upl.voice ? <Icon name="mic" size={22} color={C.violet} /> : "kind" in upl.file && upl.file.kind === "image" ? <Image source={{ uri: upl.file.uri }} style={{ width: 44, height: 44 }} contentFit="cover" /> : <Icon name="video" size={22} color={C.muted} />}
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Txt variant="small" numberOfLines={2} style={{ color: upl.state === "error" ? C.danger : C.text }}>
                {upl.state === "error" ? (upl.error ? errorText(upl.error, t) : t("upload.failed")) : upl.voice ? t("chat.voiceSending") : upl.state === "uploading" ? t("upload.uploading", { p: Math.round(upl.progress * 100) }) : t("upload.processing")}
              </Txt>
              {upl.state !== "error" && <View style={{ height: 3, borderRadius: 2, backgroundColor: C.surface2, overflow: "hidden" }}><View style={{ height: 3, width: `${upl.state === "processing" ? 100 : Math.max(4, Math.round(upl.progress * 100))}%`, backgroundColor: upl.state === "processing" ? C.gold : C.purple }} /></View>}
            </View>
            {upl.state === "error" && <IconButton name="refresh" label={t("upload.retry")} onPress={() => void uploadAndSend(upl.file, upl.ready, upl.voice, upl.cid)} />}
            <IconButton name="x" size={18} label={upl.state === "error" ? t("common.delete") : t("upload.cancel")} onPress={cancelUpload} />
          </Row>
        )}
        {scheduled.length > 0 && !editing && (
          <Pressable testID="sched-bar" accessibilityRole="button" onPress={() => setSchedList(true)} style={{ flexDirection: "row", alignItems: "center", gap: S(0.75), paddingHorizontal: S(2), paddingVertical: S(0.75), backgroundColor: "rgba(229,178,58,0.12)", borderTopWidth: 1, borderTopColor: C.border }}>
            <Icon name="clock" size={14} color={C.gold} />
            <Txt variant="small" style={{ flex: 1 }}>{t("tools.pendingN", { n: scheduled.length })}{scheduled.some((x) => x.status === "failed") ? ` · ${t("tools.failed")}` : ""}</Txt>
          </Pressable>
        )}
        {!editing && <OptsChip o={opts} onEdit={() => setOptsOpen(true)} onClear={() => setOpts(NO_OPTS)} />}
        <Row style={{ padding: S(1), gap: S(0.5), borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.surface }}>
          {!recording && <>
            {others.length > 0 && <IconButton testID="chat-gift" name="gift" label={t("gifts.send")} color={C.gold} onPress={openGift} />}
            <IconButton name="image" label={t("feed.addMedia")} onPress={sendMedia} disabled={busy} />
            {!editing && <IconButton testID="loc-btn" name="location" label={t("loc.share")} onPress={() => setLocOpen(true)} />}
            {!editing && <IconButton testID="tools-btn" name="plus" label={t("tools.title")} onPress={() => setToolsOpen(true)} />}
            {!editing && <IconButton testID="msg-options-btn" name="lock" label={t("smart.options")} color={hasOpts(opts) ? C.gold : undefined} filled={hasOpts(opts)} onPress={() => setOptsOpen(true)} />}
            <TextInput key={seed.key} ref={input} defaultValue={seed.value} onChangeText={onType} onBlur={stopTyping} textAlignVertical="center" placeholder={t("messages.typeMessage")} placeholderTextColor={C.faint} multiline maxLength={4000} accessibilityLabel={t("messages.typeMessage")} testID="composer"
              style={{ flex: 1, minWidth: 0, maxHeight: 120, minHeight: 44, color: C.text, fontSize: 16, backgroundColor: C.surface2, borderRadius: R.lg, paddingHorizontal: S(2), paddingVertical: S(1.25), textAlign: dir === "rtl" ? "right" : "left", writingDirection: dir }} />
          </>}
          {showMic
            ? <VoiceRecorder disabled={busy} onActive={setRecording} onError={(msg) => toast(msg)} onSend={(r) => void uploadAndSend(r, undefined, r)} />
            : <IconButton testID="send" name={editing ? "check" : "send"} label={editing ? t("chat.save") : t("common.send")} color={C.purple} onPress={() => send()} />}
        </Row>
        </>}
      </KeyboardAvoidingView>
      {notesOpen && <NotesSheet conversationId={id} onClose={() => setNotesOpen(false)} />}
      {draftOpen && <DraftSheet conversationId={id} initial={draftOpen} members={(c?.members ?? []) as Member[]} me={user?.id} onClose={() => setDraftOpen(null)}
        onSend={async (v) => { const r = await api<{ message: Msg }>(`/conversations/${id}/messages`, { body: { body: v, clientId: uuid() } }); setMsgs((x) => (x.some((y) => y.id === r.message.id) ? x : [{ ...r.message, mine: true }, ...x])); }} />}
      {threadOf && <ThreadSheet conversationId={id} rootId={threadOf} members={(c?.members ?? []) as Member[]} me={user?.id} onClose={() => setThreadOf(null)} onJump={(mid) => { jump(mid); }} />}
      {menu && <MessageMenu m={menu} canEdit={canEdit(menu)} onClose={() => setMenu(null)} onReact={(e) => void react(menu, e)} onAction={(a) => void act(menu, a)} />}
      {locOpen && <LocationSheet conversationId={id} onClose={() => setLocOpen(false)} onSent={(m: Msg) => setMsgs((x) => (x.some((y) => y.id === m.id) ? x : mergeMsgs([{ ...m, mine: true }], x)))} />}
      {toolsOpen && <ToolsSheet pending={scheduled.length} onClose={() => setToolsOpen(false)} draftActive={!!draftSt?.active} onPick={(k) => (k === "poll" ? setPollOpen(true) : k === "schedule" ? setSched({}) : k === "notes" ? setNotesOpen(true) : k === "draft" ? void openDraft(!!draftSt?.active) : setSchedList(true))} />}
      {pollOpen && <PollSheet conversationId={id} onClose={() => setPollOpen(false)} onSent={(m: Msg) => setMsgs((x) => (x.some((y) => y.id === m.id) ? x : mergeMsgs([{ ...m, mine: true }], x)))} />}
      {sched && <ScheduleSheet conversationId={id} edit={sched.edit} initial={sched.edit ? undefined : textRef.current} onClose={() => setSched(null)} onSaved={() => { if (!sched.edit) setComposer("", false); void loadScheduled(); }} />}
      {schedList && <ScheduledListSheet items={scheduled} onClose={() => setSchedList(false)} onChange={() => void loadScheduled()} onEdit={(x) => setSched({ edit: x })} />}
      {mapOpen && <LiveMapSheet conversationId={id} onClose={() => setMapOpen(false)} />}
      {optsOpen && <MessageOptionsSheet value={opts} onChange={setOpts} onClose={() => setOptsOpen(false)} />}
      {forward && <ForwardSheet messageId={forward} onClose={() => setForward(null)} />}
      {settings && c && <ChatSettings conv={c} onClose={() => setSettings(false)} onSaved={conv.reload} extra={<ChatLockSection conversationId={id} locked={!!c.me?.locked} onChange={() => conv.reload()} />} />}
      {chooseGift && (
        <Sheet title={t("gifts.send")} onClose={() => setChooseGift(false)}>
          {others.map((u: Member) => (
            <Pressable key={u.id} onPress={() => { setChooseGift(false); setGiftTo(u); }} accessibilityRole="button" style={{ paddingVertical: S(1) }}>
              <Row><Avatar uri={u.avatarUrl} name={u.displayName} size={36} /><Txt variant="bold" style={{ flex: 1 }}>{u.displayName}</Txt><Icon name="gift" size={18} color={C.gold} /></Row>
            </Pressable>
          ))}
        </Sheet>
      )}
      {giftTo && <GiftPicker receiverId={giftTo.id} receiverName={giftTo.displayName} conversationId={id} onClose={() => setGiftTo(null)} />}
    </Screen>
  );
}
