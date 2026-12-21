import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from "react-native";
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
import { convName } from "../../lib/chat";
import { useCalls } from "../../components/Calls";
import { C, R, S } from "../../lib/theme";
import { StoryThumb } from "../../components/stories/Highlights";
import { GiftPicker } from "../../components/Gifts";
import { useFx, type GiftEvent } from "../../components/motion";
import { giftAsset } from "../../lib/svga";
import { Sheet } from "../../components/ui";
import { viewerStore } from "../../components/stories/viewerStore";
import type { StoryAuthor, StoryData } from "../../components/stories/model";

type Msg = { id: string; conversationId: string; kind?: string; post?: SharedPost | null; story?: SharedStory | null; body: string | null; createdAt: string; editedAt?: string | null; deleted?: boolean; mine?: boolean; media?: { kind: string; urls: Record<string, string> } | null; sticker?: { url: string } | null; replyTo?: { body: string | null } | null; meta?: Record<string, any> | null; sender?: { id: string; displayName: string; avatarUrl?: string | null } };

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
  // ملف قيد الإرسال في المحادثة: نسبة التقدم، الإلغاء، وإعادة المحاولة دون إعادة الاختيار
  const [upl, setUpl] = useState<{ file: PickedFile; progress: number; state: "uploading" | "processing" | "error"; error?: unknown; ready?: MediaRef } | null>(null);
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
  useEffect(() => { load(null); }, [load]); // الحالة تبدأ "loading"، وكل محادثة شاشة مستقلة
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
    s?.on("message:new", onMsg); s?.on("typing", onTyping); s?.on("message:updated", onUpd); s?.on("message:deleted", onDel);
    return () => { s?.off("message:new", onMsg); s?.off("typing", onTyping); s?.off("message:updated", onUpd); s?.off("message:deleted", onDel); };
  }, [id, user?.id, markRead, fx]);

  const send = async (extra: Record<string, unknown> = {}): Promise<boolean> => {
    const draft = text, reply = replyTo;
    if (!draft.trim() && !extra.mediaId) return false;
    setText(""); setReplyTo(null);
    try {
      const r = await api<{ message: Msg }>(`/conversations/${id}/messages`, { body: { body: draft.trim() || undefined, clientId: uuid(), replyToId: reply?.id, ...extra } });
      setMsgs((x) => (x.some((y) => y.id === r.message.id) ? x : [{ ...r.message, mine: true }, ...x]));
      return true;
    } catch (e) { setText(draft); setReplyTo(reply); toast(errorText(e, t)); return false; }
  };
  const uploadAndSend = async (file: PickedFile, readyBefore?: MediaRef) => {
    uplCtl.current?.abort();
    const c = new AbortController();
    uplCtl.current = c;
    setUpl({ file, progress: 0, state: readyBefore ? "processing" : "uploading" });
    try {
      let ready = readyBefore;
      if (!ready) {
        const up = await uploadUri(file, { purpose: "message", private: "true" }, { signal: c.signal, onProgress: (p) => setUpl((u) => (u ? { ...u, progress: p } : u)) });
        setUpl((u) => (u ? { ...u, state: "processing", progress: 1 } : u));
        ready = up.media.status === "ready" ? up.media : await waitReady(up.media.id, file.kind === "video" ? 30 * 60_000 : 3 * 60_000, c.signal);
      }
      // الرسالة تُرسل فقط بعد حفظ الملف وتجهيزه؛ وإن فشل الإرسال نعيده بالملف نفسه دون رفع جديد
      if (await send({ kind: ready.kind === "video" ? "video" : "image", mediaId: ready.id })) setUpl(null);
      else setUpl({ file, progress: 1, state: "error", ready });
    } catch (e) {
      if (isCancelled(e)) { setUpl(null); return; }
      setUpl({ file, progress: 0, state: "error", error: e });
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
  const del = async (m: Msg) => { try { await api(`/messages/${m.id}`, { method: "DELETE", query: { for: "everyone" } }); setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null, media: null } : y))); } catch (e) { toast(errorText(e, t)); } };

  const c = conv.data?.conversation;
  const others = c?.members?.filter((m: any) => m.id !== user?.id) ?? [];
  const title = c ? convName({ ...c, members: others }) : "";
  membersRef.current = (c?.members ?? []) as Member[];
  const openGift = () => { if (others.length === 1) setGiftTo(others[0]); else setChooseGift(true); };
  return (
    <Screen>
      <Row style={{ paddingHorizontal: S(1), height: 60, borderBottomWidth: 1, borderBottomColor: C.border }}>
        <IconButton name="arrow" label={t("common.back")} onPress={() => router.back()} />
        {c && <Pressable style={{ flex: 1 }} onPress={() => others.length === 1 && router.push(`/u/${others[0].username}`)}>
          <Row><Avatar uri={c.avatarUrl ?? others[0]?.avatarUrl} name={title} size={40} /><View style={{ flex: 1 }}><Txt variant="bold" numberOfLines={1}>{title}</Txt><Txt variant="faint">{typing ? t("messages.typing") : others[0]?.online ? t("messages.online") : ""}</Txt></View></Row>
        </Pressable>}
        {c && others.length > 0 && <>
          <IconButton name="phone" label={t("messages.call")} onPress={() => calls.start(id, "voice")} />
          <IconButton name="video" label={t("messages.video")} onPress={() => calls.start(id, "video")} />
        </>}
      </Row>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }} keyboardVerticalOffset={0}>
        {state === "loading" ? <Loading /> : state === "error" ? <ErrorState error={err} onRetry={() => load(null)} /> : (
          <FlatList
            data={msgs}
            inverted={msgs.length > 0}
            keyExtractor={(m) => m.id}
            contentContainerStyle={{ padding: S(2), gap: S(1), flexGrow: 1 }}
            onEndReached={() => cursor && load(cursor)}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={<Empty icon="chat" title={t("messages.emptySub")} />}
            renderItem={({ item: m }) => {
              const mine = m.mine ?? m.sender?.id === user?.id;
              return (
                <Pressable onLongPress={() => !m.deleted && setReplyTo(m)} accessibilityHint={t("feed.reply")}
                  style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "80%", backgroundColor: mine ? C.purple : C.surface2, borderRadius: R.lg, padding: S(1.5), gap: 4 }}>
                  {m.replyTo && <Txt variant="faint" numberOfLines={1} style={{ opacity: 0.8 }}>↩ {m.replyTo.body ?? "…"}</Txt>}
                  {m.deleted ? <Txt variant="muted" style={{ fontStyle: "italic" }}>{t("messages.deleted")}</Txt> : <>
                    {m.media?.kind === "image" && <Image source={{ uri: abs(m.media.urls.md ?? m.media.urls.lg) }} style={{ width: 220, height: 220, borderRadius: R.md }} contentFit="cover" />}
                    {m.media?.kind === "video" && <View style={{ width: 240, borderRadius: R.md, overflow: "hidden" }}><VideoBlock m={{ id: m.id, kind: "video", status: "ready", urls: m.media.urls }} height={180} /></View>}
                    {m.sticker && <Image source={{ uri: abs(m.sticker.url) }} style={{ width: 96, height: 96 }} />}
                    {m.kind === "gift" && <GiftBubble m={m} members={membersRef.current} onReplay={() => { const ev = giftEventOf(m, membersRef.current, true); if (ev) fx.play(ev); }} />}
                    {m.kind === "post_share" && <SharedPostCard p={m.post} />}
                    {(m.kind === "story_share" || m.kind === "story_reply") && <SharedStoryCard st={m.story} reply={m.kind === "story_reply"} />}
                    {!!m.body && m.kind !== "gift" && <Txt>{m.body}</Txt>}
                  </>}
                  <Row gap={1}>
                    <Txt variant="faint" style={{ color: mine ? "#E8E0FF" : C.faint }}>{timeAgo(m.createdAt, t)}{m.editedAt ? ` · ${t("messages.edited")}` : ""}</Txt>
                    {mine && !m.deleted && <Pressable onPress={() => del(m)} accessibilityRole="button" accessibilityLabel={t("common.delete")} hitSlop={10}><Txt variant="faint" style={{ color: "#E8E0FF" }}>×</Txt></Pressable>}
                  </Row>
                </Pressable>
              );
            }}
          />
        )}
        {replyTo && <Row style={{ paddingHorizontal: S(2), paddingVertical: S(1), borderTopWidth: 1, borderTopColor: C.border }}><Txt variant="muted" numberOfLines={1} style={{ flex: 1 }}>↩ {replyTo.body ?? "…"}</Txt><IconButton name="x" size={18} label={t("common.cancel")} onPress={() => setReplyTo(null)} /></Row>}
        {upl && (
          <Row style={{ paddingHorizontal: S(2), paddingVertical: S(1), borderTopWidth: 1, borderTopColor: C.border, gap: S(1.5) }}>
            <View style={{ width: 44, height: 44, borderRadius: R.sm, overflow: "hidden", backgroundColor: C.surface2, alignItems: "center", justifyContent: "center" }}>
              {upl.file.kind === "image" ? <Image source={{ uri: upl.file.uri }} style={{ width: 44, height: 44 }} contentFit="cover" /> : <Icon name="video" size={22} color={C.muted} />}
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Txt variant="small" numberOfLines={2} style={{ color: upl.state === "error" ? C.danger : C.text }}>
                {upl.state === "uploading" ? t("upload.uploading", { p: Math.round(upl.progress * 100) }) : upl.state === "processing" ? t("upload.processing") : upl.error ? errorText(upl.error, t) : t("upload.failed")}
              </Txt>
              {upl.state !== "error" && <View style={{ height: 3, borderRadius: 2, backgroundColor: C.surface2, overflow: "hidden" }}><View style={{ height: 3, width: `${upl.state === "processing" ? 100 : Math.max(4, Math.round(upl.progress * 100))}%`, backgroundColor: upl.state === "processing" ? C.gold : C.purple }} /></View>}
            </View>
            {upl.state === "error" && <IconButton name="refresh" label={t("upload.retry")} onPress={() => void uploadAndSend(upl.file, upl.ready)} />}
            <IconButton name="x" size={18} label={upl.state === "error" ? t("common.delete") : t("upload.cancel")} onPress={cancelUpload} />
          </Row>
        )}
        <Row style={{ padding: S(1), gap: S(1), borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.surface }}>
          {others.length > 0 && <IconButton testID="chat-gift" name="gift" label={t("gifts.send")} color={C.gold} onPress={openGift} />}
          <IconButton name="image" label={t("feed.addMedia")} onPress={sendMedia} disabled={!!upl && upl.state !== "error"} />
          <TextInput value={text} onChangeText={onType} placeholder={t("messages.typeMessage")} placeholderTextColor={C.faint} multiline maxLength={4000} accessibilityLabel={t("messages.typeMessage")}
            style={{ flex: 1, minWidth: 0, maxHeight: 120, minHeight: 44, color: C.text, fontSize: 16, backgroundColor: C.surface2, borderRadius: R.lg, paddingHorizontal: S(2), paddingVertical: S(1.25), textAlign: rtl ? "right" : "left" }} />
          <IconButton name="send" label={t("common.send")} color={text.trim() ? C.purple : C.faint} onPress={() => send()} />
        </Row>
      </KeyboardAvoidingView>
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
