import { useEffect, useRef, useState } from "react";
import { FlatList, Pressable, ScrollView, TextInput, View, type ScrollViewInstance } from "react-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import { timeAgo } from "@whsto/i18n";
import { api, abs } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { getSocket } from "../../lib/realtime";
import { lastPreview } from "../../lib/chat";
import { unlockHeaders } from "../../lib/chatLock";
import { uuid } from "../../lib/uuid";
import { C, FONT, R, S } from "../../lib/theme";
import { Avatar, Button, Empty, ErrorState, Loading, Row, Sheet, Txt, useToast } from "../ui";
import { Icon } from "../Icon";

type Member = { id: string; displayName: string; avatarUrl?: string | null };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type M = any;
export type ThreadInfo = { count: number; lastAt: string; participants: string[] };

/** نص الرسالة في السلسلة أو المحفوظات: النص، وإلا وصف نوعها */
export function msgText(m: M, t: (k: string) => string) {
  if (m.deleted) return t("messages.deleted");
  return lastPreview({ body: m.body, kind: m.kind, voice: m.meta?.voice, durationMs: m.meta?.durationMs, live: m.location?.live }, t) || (m.poll?.question ?? "");
}

/** شريط تحت الرسالة الأصلية: عدد الردود وآخر رد */
export function ThreadChip({ th, mine, onOpen }: { th: ThreadInfo; mine?: boolean; onOpen: () => void }) {
  const { t } = useI18n();
  const fg = mine ? "#fff" : C.text;
  return (
    <Pressable testID="thread-chip" onPress={onOpen} accessibilityRole="button" accessibilityLabel={t("tools.viewThread")}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", marginTop: 6, paddingVertical: 4, paddingHorizontal: 10, borderRadius: R.pill, backgroundColor: mine ? "rgba(255,255,255,0.18)" : C.surface2, opacity: pressed ? 0.8 : 1 })}>
      <Icon name="chat" size={13} color={fg} />
      <Txt variant="small" style={{ color: fg, fontFamily: FONT.semibold }}>{th.count === 1 ? t("tools.oneReply") : t("tools.replies", { n: th.count })}</Txt>
      <Txt variant="faint" style={{ color: mine ? "rgba(255,255,255,0.75)" : C.faint }}>· {t("tools.lastReply", { t: timeAgo(th.lastAt, t) })}</Txt>
    </Pressable>
  );
}

/** السلسلة: الرسالة الأصلية وردودها، وكتابة رد جديد. تتحدث لحظياً */
export function ThreadSheet({ rootId, conversationId, members, me, onClose, onJump }: { rootId: string; conversationId?: string; members: Member[]; me?: string; onClose: () => void; onJump: (id: string) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [root, setRoot] = useState<M | null>(null);
  const [items, setItems] = useState<M[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [err, setErr] = useState<unknown>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const name = (id: string) => (id === me ? t("loc.you") : members.find((u) => u.id === id)?.displayName ?? "—");
  const down = () => setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
  const load = () => {
    setState("loading");
    api<{ root: M; items: M[] }>(`/messages/${rootId}/thread`, { query: { limit: 100 }, headers: unlockHeaders(conversationId) })
      .then((r) => { setRoot(r.root); setItems(r.items); setState("ready"); down(); }, (e) => { setErr(e); setState("error"); });
  };
  useEffect(load, [rootId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const s = getSocket();
    const onNew = (m: M) => { if (m.threadRootId === rootId) { setItems((x) => (x.some((y) => y.id === m.id) ? x : [...x, m])); down(); } };
    const onDel = (m: M) => setItems((x) => x.map((y) => (y.id === m.id ? { ...y, deleted: true, body: null } : y)));
    s?.on("message:new", onNew); s?.on("message:deleted", onDel);
    return () => { s?.off("message:new", onNew); s?.off("message:deleted", onDel); };
  }, [rootId]);
  const send = async () => {
    const body = text.trim();
    if (!body || busy || !root) return;
    setBusy(true);
    try {
      const r = await api<{ message: M }>(`/conversations/${root.conversationId}/messages`, { body: { body, threadRootId: rootId, clientId: uuid() } });
      setItems((x) => (x.some((y) => y.id === r.message.id) ? x : [...x, r.message]));
      setText(""); down();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const Line = ({ m, isRoot }: { m: M; isRoot?: boolean }) => (
    <Row testID={isRoot ? "thread-root" : "thread-reply"} gap={1} style={{ alignItems: "flex-start", paddingBottom: isRoot ? S(1) : 0, borderBottomWidth: isRoot ? 1 : 0, borderBottomColor: C.border }}>
      <Avatar uri={members.find((u) => u.id === m.sender?.id)?.avatarUrl ?? m.sender?.avatarUrl} name={name(m.sender?.id)} size={32} userId={m.sender?.id} open={false} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Row style={{ justifyContent: "space-between" }}><Txt variant="small" style={{ fontFamily: FONT.semibold }}>{name(m.sender?.id)}</Txt><Txt variant="faint">{timeAgo(m.createdAt, t)}</Txt></Row>
        <Txt style={m.deleted ? { fontStyle: "italic", color: C.faint } : undefined}>{msgText(m, t)}</Txt>
      </View>
    </Row>
  );
  return (
    <Sheet onClose={onClose} title={t("tools.threadTitle")} scroll={false}>
      <View testID="thread-sheet" style={{ gap: S(1) }}>
        <ScrollView ref={scroll} style={{ maxHeight: 380 }} contentContainerStyle={{ gap: S(1.25) }} keyboardShouldPersistTaps="handled">
          {state === "loading" ? <Loading /> : state === "error" ? <ErrorState error={err} onRetry={load} /> : root && <>
            <Line m={root} isRoot />
            <Button testID="thread-jump" small kind="ghost" icon="arrow" title={t("tools.backToMsg")} onPress={() => { onJump(rootId); onClose(); }} />
            <Txt variant="faint">{items.length === 1 ? t("tools.oneReply") : t("tools.replies", { n: items.length })}</Txt>
            {items.length === 0 ? <Txt variant="muted">{t("tools.threadEmpty")}</Txt> : items.map((m) => <Line key={m.id} m={m} />)}
          </>}
        </ScrollView>
        <Row gap={1}>
          <TextInput testID="thread-input" value={text} onChangeText={setText} placeholder={t("tools.replyPh")} placeholderTextColor={C.faint} maxLength={4000} multiline accessibilityLabel={t("tools.replyPh")}
            style={{ flex: 1, minHeight: 44, maxHeight: 120, color: C.text, backgroundColor: C.surface2, borderRadius: R.lg, paddingHorizontal: S(1.5), paddingVertical: S(1), fontFamily: FONT.regular, textAlign: "auto" }} />
          <Pressable testID="thread-send" onPress={() => void send()} disabled={!text.trim() || busy} accessibilityRole="button" accessibilityLabel={t("messages.send")}
            style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.purple, alignItems: "center", justifyContent: "center", opacity: !text.trim() || busy ? 0.5 : 1 }}>
            <Icon name="send" size={20} color="#fff" />
          </Pressable>
        </Row>
      </View>
    </Sheet>
  );
}

/** الرسائل المحفوظة: قائمة خاصة بالمستخدم، مع فتح المحادثة وإلغاء الحفظ */
export function SavedMessages() {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<M[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "more">("loading");
  const [err, setErr] = useState<unknown>(null);
  const load = (c: string | null) => {
    setState(c ? "more" : "loading");
    api<{ items: M[]; nextCursor: string | null }>("/me/saved-messages", { query: { cursor: c ?? undefined } })
      .then((r) => { setItems((x) => (c ? [...x, ...r.items] : r.items)); setCursor(r.nextCursor); setState("ready"); }, (e) => { setErr(e); setState("error"); });
  };
  useEffect(() => load(null), []);
  const unsave = async (m: M) => {
    try { await api(`/messages/${m.id}/bookmark`, { method: "DELETE" }); setItems((x) => x.filter((y) => y.id !== m.id)); toast(t("tools.unbookmarked")); }
    catch (e) { toast(errorText(e, t)); }
  };
  if (state === "loading") return <Loading />;
  if (state === "error") return <ErrorState error={err} onRetry={() => load(null)} />;
  return (
    <FlatList testID="saved-messages" data={items} keyExtractor={(x) => x.id} contentContainerStyle={{ padding: S(2), gap: S(1.5) }}
      ListEmptyComponent={<Empty icon="bookmark" title={t("tools.savedEmpty")} />}
      onEndReached={() => { if (cursor && state === "ready") load(cursor); }}
      renderItem={({ item: m }) => (
        <View testID="saved-msg" style={{ backgroundColor: C.surface, borderRadius: R.lg, padding: S(1.5), gap: S(1), borderWidth: 1, borderColor: C.border }}>
          <Row style={{ justifyContent: "space-between" }}>
            <Txt variant="faint" numberOfLines={1} style={{ flex: 1 }}>{m.sender?.displayName}{m.conversation?.title ? ` · ${m.conversation.title}` : ""}</Txt>
            <Txt variant="faint">{timeAgo(m.createdAt, t)}</Txt>
          </Row>
          <Txt>{msgText(m, t)}</Txt>
          {m.media?.kind === "image" && <Image source={{ uri: abs(m.media.urls.sm ?? m.media.urls.md) }} style={{ width: "100%", height: 160, borderRadius: R.md }} contentFit="cover" />}
          <Row gap={1}>
            <Button testID="saved-open" small kind="secondary" icon="chat" title={t("tools.openChat")} onPress={() => router.push(`/chat/${m.conversationId}`)} />
            <Button testID="saved-remove" small kind="ghost" icon="bookmark" title={t("tools.unbookmark")} onPress={() => void unsave(m)} />
          </Row>
        </View>
      )} />
  );
}
