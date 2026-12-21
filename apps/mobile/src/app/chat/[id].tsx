import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import { api, abs, isCancelled, uploadUri, waitReady, type MediaRef } from "../../lib/api";
import { checkFile, fileFromAsset, getLimits, type PickedFile } from "../../lib/media";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { getSocket } from "../../lib/realtime";
import { useAsync } from "../../lib/useAsync";
import { uuid } from "../../lib/uuid";
import { timeAgo } from "@whsto/i18n";
import { Avatar, Empty, ErrorState, IconButton, Loading, Row, Screen, Txt, Verified, useToast } from "../../components/ui";
import { VideoBlock } from "../../components/Post";
import { Icon } from "../../components/Icon";
import { convName, lastPreview } from "../../lib/chat";
import { ChatBackground, isLightBg } from "../../lib/chatBg";
import { ChatSettings, ForwardSheet, MessageMenu, Reactions, Ticks, type MenuAction } from "../../components/chat/ChatParts";
import { VoicePlayer, VoiceRecorder, type VoiceResult } from "../../components/chat/Voice";
import { useCalls } from "../../components/Calls";
import { C, R, S } from "../../lib/theme";
import { StoryThumb } from "../../components/stories/Highlights";
import { GiftPicker } from "../../components/Gifts";
import { useFx, type GiftEvent } from "../../components/motion";
import { giftAsset } from "../../lib/svga";
import { Sheet } from "../../components/ui";
import { viewerStore } from "../../components/stories/viewerStore";
import type { StoryAuthor, StoryData } from "../../components/stories/model";

type Msg = { id: string; conversationId: string; kind?: string; post?: SharedPost | null; story?: SharedStory | null; body: string | null; createdAt: string; editedAt?: string | null; deleted?: boolean; mine?: boolean; media?: { kind: string; urls: Record<string, string>; durationMs?: number | null } | null; sticker?: { url: string } | null; replyTo?: { id?: string; body: string | null; kind?: string } | null; meta?: Record<string, any> | null; reactions?: { userId: string; type: string }[]; pinned?: boolean; forwarded?: boolean; sender?: { id: string; displayName: string; avatarUrl?: string | null } };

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

/** ملاحظة نظام داخل المحادثة (تغيير الرسائل المؤقتة…) */
function SystemNote({ m }: { m: Msg }) {
  const { t } = useI18n();
  const b = m.body ?? "";
  const n = Number(b.slice(13));
  const txt = b.startsWith("disappearing:") ? `${t("chat.disappearing")}: ${n ? t(n <= 3600 ? "chat.dHour" : n <= 86400 ? "chat.dDay" : "chat.dWeek") : t("chat.dOff")}` : b.startsWith("theme:") || b === "updated" ? "⚙️" : b;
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
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [err, setErr] = useState<unknown>(null);
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const [menu, setMenu] = useState<Msg | null>(null);
  const [forward, setForward] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [pinnedMsg, setPinnedMsg] = useState<Msg | null>(null);
  const [search, setSearch] = useState<{ q: string; items: Msg[] | null } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [readAt, setReadAt] = useState<Record<string, string | null>>({});
  const [recording, setRecording] = useState(false);
  const listRef = useRef<FlatList<Msg>>(null);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  // ملف قيد الإرسال في المحادثة: نسبة التقدم، الإلغاء، وإعادة المحاولة دون إعادة الاختيار
  const [upl, setUpl] = useState<{ file: PickedFile | VoiceResult; voice?: VoiceResult; progress: number; state: "uploading" | "processing" | "error"; error?: unknown; ready?: MediaRef } | null>(null);
  const uplCtl = useRef<AbortController | null>(null);
  const lastTyping = useRef(0);
  const markRead = useCallback(() => { api(`/conversations/${id}/read`, { method: "POST" }).catch(() => {}); }, [id]);

  const load = useCallback(async (c: string | null) => {
    try {
      const r = await api<{ items: Msg[]; nextCursor: string | null }>(`/conversations/${id}/messages`, { query: { cursor: c ?? undefined } });
      setMsgs((m) => (c ? [...m, ...r.items] : r.items)); setCursor(r.nextCursor); setState("ready");
      if (!c) markRead();
    } catch (e) { setErr(e); setState("error"); }
  }, [id, markRead]);
  const loadPinned = useCallback(() => { api<{ items: Msg[] }>(`/conversations/${id}/messages`, { query: { pinned: "true", limit: 1 } }).then((r) => setPinnedMsg(r.items[0] ?? null), () => {}); }, [id]);
  useEffect(() => { load(null); loadPinned(); }, [load, loadPinned]); // الحالة تبدأ "loading"، وكل محادثة شاشة مستقلة
  useEffect(() => { const ms = conv.data?.conversation?.members; if (ms) setReadAt(Object.fromEntries(ms.map((m: any) => [m.id, m.lastReadAt ?? null]))); }, [conv.data]);
  useEffect(() => {
    const s = getSocket();
    const onMsg = (m: Msg) => {
      if (m.conversationId !== id) return;
      // هدية من الطرف الآخر: تُعرض على المسرح فور وصولها (هدية المرسل نفسه عُرضت عند الإرسال)
      if (m.kind === "gift" && m.sender?.id !== user?.id) { const ev = giftEventOf(m, membersRef.current); if (ev) fx.play(ev); }
      setMsgs((x) => (x.some((y) => y.id === m.id) ? x : [{ ...m, mine: m.sender?.id === user?.id }, ...x])); if (m.sender?.id !== user?.id) markRead();
    };
    const onTyping = (p: { conversationId: string; typing: boolean }) => { if (p.conversationId === id) { setTyping(p.typing); if (p.typing) setTimeout(() => setTyping(false), 4000); } };
    const onUpd = (m: Msg) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, ...m, mine: y.mine } : y)));
    const onDel = (m: Msg) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null, media: null } : y)));
    const onReact = (p: { id: string; conversationId: string; userId: string; type: string | null }) => { if (p.conversationId !== id) return; setMsgs((x) => x.map((y) => (y.id === p.id ? { ...y, reactions: [...(y.reactions ?? []).filter((r) => r.userId !== p.userId), ...(p.type ? [{ userId: p.userId, type: p.type }] : [])] } : y))); };
    const onPin = (p: { id: string; conversationId: string; pinned: boolean }) => { if (p.conversationId !== id) return; setMsgs((x) => x.map((y) => (y.id === p.id ? { ...y, pinned: p.pinned } : y))); loadPinned(); };
    const onRead = (p: { conversationId: string; userId: string; at: string }) => { if (p.conversationId === id) setReadAt((r) => ({ ...r, [p.userId]: p.at })); };
    s?.on("message:new", onMsg); s?.on("typing", onTyping); s?.on("message:updated", onUpd); s?.on("message:deleted", onDel); s?.on("message:reaction", onReact); s?.on("message:pinned", onPin); s?.on("message:read", onRead);
    return () => { s?.off("message:new", onMsg); s?.off("typing", onTyping); s?.off("message:updated", onUpd); s?.off("message:deleted", onDel); s?.off("message:reaction", onReact); s?.off("message:pinned", onPin); s?.off("message:read", onRead); };
  }, [id, user?.id, markRead, fx, loadPinned]);

  const send = async (extra: Record<string, unknown> = {}): Promise<boolean> => {
    if (editing && !extra.mediaId) {
      const m = editing, draft = text.trim();
      if (!draft) return false;
      setEditing(null); setText("");
      try { const r = await api<{ message: Msg }>(`/messages/${m.id}`, { method: "PATCH", body: { body: draft } }); setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, ...r.message, mine: true } : y))); return true; }
      catch (e) { setEditing(m); setText(draft); toast(errorText(e, t)); return false; }
    }
    const media = !!extra.mediaId;
    const draft = media && extra.kind === "audio" ? "" : text, reply = replyTo;
    if (!draft.trim() && !media) return false;
    if (draft) setText("");
    setReplyTo(null);
    try {
      const r = await api<{ message: Msg }>(`/conversations/${id}/messages`, { body: { body: draft.trim() || undefined, clientId: uuid(), replyToId: reply?.id, ...extra } });
      setMsgs((x) => (x.some((y) => y.id === r.message.id) ? x : [{ ...r.message, mine: true }, ...x]));
      return true;
    } catch (e) { if (draft) setText(draft); setReplyTo(reply); toast(errorText(e, t)); return false; }
  };
  const uploadAndSend = async (file: PickedFile | VoiceResult, readyBefore?: MediaRef, voice?: VoiceResult) => {
    uplCtl.current?.abort();
    const c = new AbortController();
    uplCtl.current = c;
    setUpl({ file, voice, progress: 0, state: readyBefore ? "processing" : "uploading" });
    try {
      let ready = readyBefore;
      if (!ready) {
        const up = await uploadUri(file, { purpose: voice ? "voice" : "message", private: "true" }, { signal: c.signal, onProgress: (p) => setUpl((u) => (u ? { ...u, progress: p } : u)) });
        setUpl((u) => (u ? { ...u, state: "processing", progress: 1 } : u));
        ready = up.media.status === "ready" ? up.media : await waitReady(up.media.id, "kind" in file && file.kind === "video" ? 30 * 60_000 : 3 * 60_000, c.signal);
      }
      // الرسالة تُرسل فقط بعد حفظ الملف وتجهيزه؛ وإن فشل الإرسال نعيده بالملف نفسه دون رفع جديد
      const extra = voice ? { kind: "audio", mediaId: ready.id, waveform: voice.waveform } : { kind: ready.kind === "video" ? "video" : "image", mediaId: ready.id };
      if (await send(extra)) setUpl(null);
      else setUpl({ file, voice, progress: 1, state: "error", ready });
    } catch (e) {
      if (isCancelled(e)) { setUpl(null); return; }
      setUpl({ file, voice, progress: 0, state: "error", error: e });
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
  const onType = (v: string) => { setText(v); if (Date.now() - lastTyping.current > 2500) { lastTyping.current = Date.now(); getSocket()?.emit("typing", { conversationId: id, typing: true }); } };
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
    else if (a === "copy") { await Clipboard.setStringAsync(m.body ?? "").catch(() => {}); toast(t("chat.copied")); }
    else if (a === "edit") { setEditing(m); setReplyTo(null); setText(m.body ?? ""); setTimeout(() => input.current?.focus(), 50); }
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
    if (!search || search.q.trim().length < 2) return;
    const tm = setTimeout(() => { api<{ items: Msg[] }>(`/conversations/${id}/messages`, { query: { q: search.q.trim(), limit: 30 } }).then((r) => setSearch((s) => (s ? { ...s, items: r.items } : s)), () => {}); }, 300);
    return () => clearTimeout(tm);
  }, [search?.q, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const c = conv.data?.conversation;
  const others = c?.members?.filter((m: any) => m.id !== user?.id) ?? [];
  const title = c ? convName({ ...c, members: others }) : "";
  membersRef.current = (c?.members ?? []) as Member[];
  const readers = others.map((m: any) => readAt[m.id] ?? null);
  const bgLight = isLightBg(c?.me?.background);
  const openGift = () => { if (others.length === 1) setGiftTo(others[0]); else setChooseGift(true); };
  const canEdit = (m: Msg) => !!m.mine && (m.kind ?? "text") === "text" && !m.deleted && Date.now() - new Date(m.createdAt).getTime() < 15 * 60_000;
  const busy = !!upl && upl.state !== "error";
  const showMic = !text.trim() && !editing;
  return (
    <Screen>
      <Row style={{ paddingHorizontal: S(1), height: 60, borderBottomWidth: 1, borderBottomColor: C.border }} gap={0.5}>
        <IconButton name="arrow" label={t("common.back")} onPress={() => router.back()} />
        {c && <Pressable style={{ flex: 1, minWidth: 0 }} onPress={() => others.length === 1 && router.push(`/u/${others[0].username}`)}>
          <Row><Avatar uri={c.avatarUrl ?? others[0]?.avatarUrl} name={title} size={40} online={others[0]?.online} /><View style={{ flex: 1, minWidth: 0 }}><Txt variant="bold" numberOfLines={1}>{title}</Txt><Txt variant="faint" numberOfLines={1}>{typing ? t("messages.typing") : others[0]?.online ? t("messages.online") : ""}</Txt></View></Row>
        </Pressable>}
        {c && others.length > 0 && <>
          <IconButton testID="chat-search" name="search" size={20} label={t("chat.searchIn")} onPress={() => setSearch((s) => (s ? null : { q: "", items: null }))} />
          <IconButton name="phone" size={20} label={t("messages.call")} onPress={() => calls.start(id, "voice")} />
          <IconButton name="video" size={20} label={t("messages.video")} onPress={() => calls.start(id, "video")} />
          <IconButton testID="chat-options" name="more" size={20} label={t("chat.chatOptions")} onPress={() => setSettings(true)} />
        </>}
      </Row>
      {search && (
        <View style={{ padding: S(1), gap: S(0.5), borderBottomWidth: 1, borderBottomColor: C.border, backgroundColor: C.surface }}>
          <TextInput testID="chat-search-input" autoFocus value={search.q} onChangeText={(q) => setSearch({ q, items: q.trim().length < 2 ? null : search.items })} placeholder={t("chat.searchIn")} placeholderTextColor={C.faint} accessibilityLabel={t("chat.searchIn")}
            style={{ height: 40, borderRadius: R.lg, backgroundColor: C.surface2, color: C.text, paddingHorizontal: S(1.5), textAlign: rtl ? "right" : "left" }} />
          {search.q.trim().length >= 2 && search.items && (
            <View testID="chat-search-results" style={{ maxHeight: 220 }}>
              {search.items.length === 0 ? <Txt variant="muted" style={{ padding: S(1) }}>{t("chat.noResults")}</Txt> : (
                <FlatList data={search.items} keyExtractor={(m) => m.id} keyboardShouldPersistTaps="handled" renderItem={({ item: m }) => (
                  <Pressable onPress={() => { if (jump(m.id)) setSearch(null); }} style={{ flexDirection: "row", gap: S(1), paddingVertical: S(1), paddingHorizontal: S(0.5) }}>
                    <Txt numberOfLines={1} style={{ flex: 1 }}>{m.body}</Txt><Txt variant="faint">{timeAgo(m.createdAt, t)}</Txt>
                  </Pressable>)} />
              )}
            </View>
          )}
        </View>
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
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }} keyboardVerticalOffset={0}>
        <View testID="thread-body" style={{ flex: 1 }}>
          <ChatBackground value={c?.me?.background} mediaUrl={c?.me?.backgroundUrl} />
          {state === "loading" ? <Loading /> : state === "error" ? <ErrorState error={err} onRetry={() => load(null)} /> : (
            <FlatList
              ref={listRef}
              data={msgs}
              inverted={msgs.length > 0}
              keyExtractor={(m) => m.id}
              contentContainerStyle={{ padding: S(2), gap: S(1), flexGrow: 1 }}
              onEndReached={() => cursor && load(cursor)}
              onEndReachedThreshold={0.3}
              onScrollToIndexFailed={(info) => { listRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true }); setTimeout(() => listRef.current?.scrollToIndex({ index: info.index, viewPosition: 0.5 }), 300); }}
              ListEmptyComponent={<Empty icon="chat" title={t("messages.emptySub")} />}
              renderItem={({ item: m }) => {
                if (m.kind === "system") return <SystemNote m={m} />;
                const mine = m.mine ?? m.sender?.id === user?.id;
                const mm = { ...m, mine };
                const voice = m.media?.kind === "audio";
                return (
                  <View style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "82%", gap: 2 }}>
                    <Pressable testID="msg" onLongPress={() => !m.deleted && setMenu(mm)} delayLongPress={350} accessibilityHint={t("chat.actions")}
                      style={{ backgroundColor: mine ? C.purple : C.surface2, borderRadius: R.lg, padding: S(1.5), gap: 4, borderWidth: flash === m.id ? 2 : 0, borderColor: C.gold, ...(bgLight && !mine ? { borderWidth: 1, borderColor: "#0001" } : null) }}>
                      {m.forwarded && !m.deleted && <Row gap={0.5}><Icon name="forward" size={12} color={mine ? "#E8E0FF" : C.muted} /><Txt variant="faint" style={{ color: mine ? "#E8E0FF" : C.muted, fontStyle: "italic" }}>{t("chat.forwardedTag")}</Txt></Row>}
                      {m.replyTo && (
                        <Pressable onPress={() => jump(m.replyTo?.id)} accessibilityRole="button" style={{ borderStartWidth: 3, borderStartColor: mine ? "#fff" : C.violet, paddingStart: S(1), paddingVertical: 2, backgroundColor: "rgba(0,0,0,0.15)", borderRadius: 6 }}>
                          <Txt variant="faint" numberOfLines={2} style={{ color: mine ? "#E8E0FF" : C.muted }}>{m.replyTo.body ?? t(`messages.preview.${m.replyTo.kind ?? "file"}`)}</Txt>
                        </Pressable>
                      )}
                      {m.deleted ? <Txt variant="muted" style={{ fontStyle: "italic" }}>{t("messages.deleted")}</Txt> : <>
                        {m.media?.kind === "image" && <Image source={{ uri: abs(m.media.urls.md ?? m.media.urls.lg) }} style={{ width: 220, height: 220, borderRadius: R.md }} contentFit="cover" />}
                        {m.media?.kind === "video" && <View style={{ width: 240, borderRadius: R.md, overflow: "hidden" }}><VideoBlock m={{ id: m.id, kind: "video", status: "ready", urls: m.media.urls }} height={180} /></View>}
                        {voice && m.media && <VoicePlayer id={m.id} src={abs(m.media.urls.audio ?? Object.values(m.media.urls)[0]) ?? ""} waveform={m.meta?.waveform} durationMs={m.meta?.durationMs ?? m.media.durationMs} mine={mine} />}
                        {m.sticker && <Image source={{ uri: abs(m.sticker.url) }} style={{ width: 96, height: 96 }} />}
                        {m.kind === "gif" && m.meta?.gifUrl && <Image source={{ uri: m.meta.gifUrl }} style={{ width: 220, height: 160, borderRadius: R.md }} contentFit="cover" />}
                        {m.kind === "gift" && <GiftBubble m={m} members={membersRef.current} onReplay={() => { const ev = giftEventOf(m, membersRef.current, true); if (ev) fx.play(ev); }} />}
                        {m.kind === "post_share" && <SharedPostCard p={m.post} />}
                        {(m.kind === "story_share" || m.kind === "story_reply") && <SharedStoryCard st={m.story} reply={m.kind === "story_reply"} />}
                        {!!m.body && m.kind !== "gift" && <Txt style={mine ? { color: "#fff" } : undefined}>{m.body}</Txt>}
                      </>}
                      <Row gap={0.75} style={{ alignSelf: "flex-end" }}>
                        {m.pinned && <Icon name="pin" size={11} color={mine ? "#E8E0FF" : C.faint} />}
                        <Txt variant="faint" style={{ color: mine ? "#E8E0FF" : C.faint }}>{timeAgo(m.createdAt, t)}{m.editedAt ? ` · ${t("messages.edited")}` : ""}</Txt>
                        {mine && !m.deleted && <Ticks m={m} readers={readers} />}
                        {!m.deleted && <Pressable testID="msg-more" onPress={() => setMenu(mm)} accessibilityRole="button" accessibilityLabel={t("chat.actions")} hitSlop={10}><Icon name="more" size={14} color={mine ? "#E8E0FF" : C.faint} /></Pressable>}
                      </Row>
                    </Pressable>
                    <Reactions m={m} me={user?.id} mine={mine} onToggle={(e) => void react(m, e)} />
                  </View>
                );
              }}
            />
          )}
        </View>
        {(replyTo || editing) && (
          <Row testID={editing ? "editing-bar" : "reply-bar"} style={{ paddingHorizontal: S(2), paddingVertical: S(1), borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.surface }}>
            <Icon name={editing ? "edit" : "reply"} size={16} color={C.violet} />
            <Txt variant="muted" numberOfLines={1} style={{ flex: 1 }}>{editing ? t("chat.editing") : (replyTo?.body ?? t(`messages.preview.${replyTo?.kind ?? "file"}`))}</Txt>
            <IconButton name="x" size={18} label={t("common.cancel")} onPress={() => { if (editing) setText(""); setReplyTo(null); setEditing(null); }} />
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
            {upl.state === "error" && <IconButton name="refresh" label={t("upload.retry")} onPress={() => void uploadAndSend(upl.file, upl.ready, upl.voice)} />}
            <IconButton name="x" size={18} label={upl.state === "error" ? t("common.delete") : t("upload.cancel")} onPress={cancelUpload} />
          </Row>
        )}
        <Row style={{ padding: S(1), gap: S(0.5), borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.surface }}>
          {!recording && <>
            {others.length > 0 && <IconButton testID="chat-gift" name="gift" label={t("gifts.send")} color={C.gold} onPress={openGift} />}
            <IconButton name="image" label={t("feed.addMedia")} onPress={sendMedia} disabled={busy} />
            <TextInput ref={input} value={text} onChangeText={onType} placeholder={t("messages.typeMessage")} placeholderTextColor={C.faint} multiline maxLength={4000} accessibilityLabel={t("messages.typeMessage")} testID="composer"
              style={{ flex: 1, minWidth: 0, maxHeight: 120, minHeight: 44, color: C.text, fontSize: 16, backgroundColor: C.surface2, borderRadius: R.lg, paddingHorizontal: S(2), paddingVertical: S(1.25), textAlign: rtl ? "right" : "left" }} />
          </>}
          {showMic
            ? <VoiceRecorder disabled={busy} onActive={setRecording} onError={(msg) => toast(msg)} onSend={(r) => void uploadAndSend(r, undefined, r)} />
            : <IconButton testID="send" name={editing ? "check" : "send"} label={editing ? t("chat.save") : t("common.send")} color={C.purple} onPress={() => send()} />}
        </Row>
      </KeyboardAvoidingView>
      {menu && <MessageMenu m={menu} canEdit={canEdit(menu)} onClose={() => setMenu(null)} onReact={(e) => void react(menu, e)} onAction={(a) => void act(menu, a)} />}
      {forward && <ForwardSheet messageId={forward} onClose={() => setForward(null)} />}
      {settings && c && <ChatSettings conv={c} onClose={() => setSettings(false)} onSaved={conv.reload} />}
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
