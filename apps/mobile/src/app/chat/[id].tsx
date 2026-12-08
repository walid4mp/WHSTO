import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from "react-native";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import { api, abs, uploadUri, waitReady } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { getSocket } from "../../lib/realtime";
import { useAsync } from "../../lib/useAsync";
import { uuid } from "../../lib/uuid";
import { timeAgo } from "@whsto/i18n";
import { Avatar, Empty, ErrorState, IconButton, Loading, Row, Screen, Txt, useToast } from "../../components/ui";
import { VideoBlock } from "../../components/Post";
import { convName } from "../../lib/chat";
import { useCalls } from "../../components/Calls";
import { C, R, S } from "../../lib/theme";

type Msg = { id: string; conversationId: string; body: string | null; createdAt: string; editedAt?: string | null; deleted?: boolean; mine?: boolean; sender?: { id: string; displayName: string }; media?: { kind: string; urls: Record<string, string> } | null; sticker?: { url: string } | null; replyTo?: { body: string | null } | null };

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, rtl } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const calls = useCalls();
  const conv = useAsync(() => api<{ conversation: any }>(`/conversations/${id}`), [id]);
  const [msgs, setMsgs] = useState<Msg[]>([]); // الأحدث أولاً (قائمة مقلوبة)
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [err, setErr] = useState<unknown>(null);
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [uploading, setUploading] = useState(false);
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
    const onMsg = (m: Msg) => { if (m.conversationId !== id) return; setMsgs((x) => (x.some((y) => y.id === m.id) ? x : [{ ...m, mine: m.sender?.id === user?.id }, ...x])); if (m.sender?.id !== user?.id) markRead(); };
    const onTyping = (p: { conversationId: string; typing: boolean }) => { if (p.conversationId === id) { setTyping(p.typing); if (p.typing) setTimeout(() => setTyping(false), 4000); } };
    const onUpd = (m: Msg) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, ...m, mine: y.mine } : y)));
    const onDel = (m: Msg) => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null, media: null } : y)));
    s?.on("message:new", onMsg); s?.on("typing", onTyping); s?.on("message:updated", onUpd); s?.on("message:deleted", onDel);
    return () => { s?.off("message:new", onMsg); s?.off("typing", onTyping); s?.off("message:updated", onUpd); s?.off("message:deleted", onDel); };
  }, [id, user?.id, markRead]);

  const send = async (extra: Record<string, unknown> = {}) => {
    const draft = text, reply = replyTo;
    if (!draft.trim() && !extra.mediaId) return;
    setText(""); setReplyTo(null);
    try {
      const r = await api<{ message: Msg }>(`/conversations/${id}/messages`, { body: { body: draft.trim() || undefined, clientId: uuid(), replyToId: reply?.id, ...extra } });
      setMsgs((x) => (x.some((y) => y.id === r.message.id) ? x : [{ ...r.message, mine: true }, ...x]));
    } catch (e) { setText(draft); setReplyTo(reply); toast(errorText(e, t)); }
  };
  const sendMedia = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { toast(t("mobile.photosDenied")); return; }
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], quality: 0.85 });
    if (res.canceled) return;
    const a = res.assets[0];
    setUploading(true);
    try {
      const up = await uploadUri({ uri: a.uri, name: a.fileName ?? (a.type === "video" ? "video.mp4" : "photo.jpg"), type: a.mimeType ?? (a.type === "video" ? "video/mp4" : "image/jpeg") }, { purpose: "message", private: "true" });
      await waitReady(up.media.id);
      await send({ kind: a.type === "video" ? "video" : "image", mediaId: up.media.id });
    } catch (e) { toast(errorText(e, t)); } finally { setUploading(false); }
  };
  const onType = (v: string) => { setText(v); if (Date.now() - lastTyping.current > 2500) { lastTyping.current = Date.now(); getSocket()?.emit("typing", { conversationId: id, typing: true }); } };
  const del = async (m: Msg) => { try { await api(`/messages/${m.id}`, { method: "DELETE", query: { for: "everyone" } }); setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null, media: null } : y))); } catch (e) { toast(errorText(e, t)); } };

  const c = conv.data?.conversation;
  const others = c?.members?.filter((m: any) => m.id !== user?.id) ?? [];
  const title = c ? convName({ ...c, members: others }) : "";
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
                    {!!m.body && <Txt>{m.body}</Txt>}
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
        <Row style={{ padding: S(1), gap: S(1), borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.surface }}>
          <IconButton name="image" label={t("feed.addMedia")} onPress={sendMedia} />
          <TextInput value={text} onChangeText={onType} placeholder={uploading ? t("feed.processing") : t("messages.typeMessage")} placeholderTextColor={C.faint} multiline maxLength={4000} accessibilityLabel={t("messages.typeMessage")}
            style={{ flex: 1, minWidth: 0, maxHeight: 120, minHeight: 44, color: C.text, fontSize: 16, backgroundColor: C.surface2, borderRadius: R.lg, paddingHorizontal: S(2), paddingVertical: S(1.25), textAlign: rtl ? "right" : "left" }} />
          <IconButton name="send" label={t("common.send")} color={text.trim() ? C.purple : C.faint} onPress={() => send()} />
        </Row>
      </KeyboardAvoidingView>
    </Screen>
  );
}
