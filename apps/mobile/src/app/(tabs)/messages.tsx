import { useEffect, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, TextInput, View } from "react-native";
import { router } from "expo-router";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { getSocket } from "../../lib/realtime";
import { useAsync } from "../../lib/useAsync";
import { useTabRefresh } from "../../lib/tabRefresh";
import { timeAgo } from "@whsto/i18n";
import { ActionSheet, Avatar, Button, Chip, Empty, ErrorState, Header, IconButton, ListSkeleton, Row, Screen, Tabs, Txt, useToast, type SheetAction } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { errorText } from "../../lib/errors";
import { Appear, Pressy } from "../../components/motion";
import { C, R, S, hexA } from "../../lib/theme";
import { convName, isMuted, lastPreview, type Conv } from "../../lib/chat";


export default function Messages() {
  const { t, rtl } = useI18n();
  const toast = useToast();
  const [filter, setFilter] = useState<"inbox" | "requests" | "archived">("inbox");
  const [view, setView] = useState<"all" | "unread" | "groups">("all");
  const [q, setQ] = useState("");
  const [menuFor, setMenuFor] = useState<Conv | null>(null);
  const list = useAsync(() => api<{ items: Conv[] }>("/conversations", { query: { filter } }), [filter]);
  const listRef = useRef<FlatList<Conv>>(null);
  useTabRefresh("messages", async () => { if (list.loading) return; listRef.current?.scrollToOffset({ offset: 0, animated: true }); await list.reload(); });
  useEffect(() => {
    const s = getSocket();
    const h = () => list.reload();
    s?.on("message:new", h); s?.on("conversation:new", h);
    return () => { s?.off("message:new", h); s?.off("conversation:new", h); };
  }, [list.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const newChat = () => router.push("/new-chat");
  const needle = q.trim().toLowerCase();
  const items = (list.data?.items ?? []).filter((c) => (view === "unread" ? c.unread > 0 : view === "groups" ? c.type === "group" : true)
    && (!needle || convName(c).toLowerCase().includes(needle) || c.members.some((m) => m.username?.toLowerCase().includes(needle))));
  const patch = async (c: Conv, b: Record<string, unknown>) => { try { await api(`/conversations/${c.id}/me`, { method: "PATCH", body: b }); list.reload(); } catch (e) { toast(errorText(e, t)); } };
  const actions = (c: Conv): SheetAction[] => {
    const muted = isMuted(c);
    return [
      ...(c.isRequest ? [{ label: t("chat.accept"), icon: "check", onPress: () => void patch(c, { acceptRequest: true }) }] : []),
      { label: c.pinned ? t("chat.unpinChat") : t("chat.pinChat"), icon: "pin", onPress: () => void patch(c, { pinned: !c.pinned }) },
      { label: muted ? t("chat.unmute") : t("chat.mute"), icon: muted ? "bell" : "bell-off", onPress: () => void patch(c, { mutedUntil: muted ? null : new Date(Date.now() + 365 * 86400_000).toISOString() }) },
      { label: c.archived ? t("chat.unarchive") : t("chat.archive"), icon: "archive", onPress: () => void patch(c, { archived: !c.archived }) },
    ];
  };
  return (
    <Screen>
      <Header title={t("messages.title")} right={<IconButton name="plus" label={t("messages.newChat")} onPress={newChat} />} />
      <View style={{ paddingHorizontal: S(2), paddingBottom: S(1) }}>
        <Row style={{ height: 42, borderRadius: R.pill, backgroundColor: C.surface2, paddingHorizontal: S(1.5), borderWidth: 1, borderColor: C.border }}>
          <Icon name="search" size={18} color={C.faint} />
          <TextInput testID="conv-search" value={q} onChangeText={setQ} placeholder={t("messages.search")} placeholderTextColor={C.faint} accessibilityLabel={t("messages.search")}
            style={{ flex: 1, color: C.text, fontSize: 15, textAlign: rtl ? "right" : "left" }} />
          {!!q && <Pressable onPress={() => setQ("")} accessibilityRole="button" accessibilityLabel={t("common.cancel")} hitSlop={8}><Icon name="x" size={16} color={C.faint} /></Pressable>}
        </Row>
      </View>
      <Tabs value={filter} onChange={setFilter} items={[{ key: "inbox", label: t("messages.inbox") }, { key: "requests", label: t("messages.requests") }, { key: "archived", label: t("chat.archived") }]} />
      <Row style={{ paddingHorizontal: S(2), paddingVertical: S(1) }}>
        {(["all", "unread", "groups"] as const).map((v) => <Chip key={v} label={t(`chat.${v}`)} active={view === v} onPress={() => setView(v)} />)}
      </Row>
      {list.loading && !list.data ? <ListSkeleton avatar={52} /> : list.error && !list.data ? <ErrorState error={list.error} onRetry={list.reload} /> : (
        <FlatList
          ref={listRef}
          data={items}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={list.loading} onRefresh={list.reload} tintColor={C.purple} />}
          ListEmptyComponent={list.data?.items.length ? <Empty icon="search" title={t("chat.noMatch")} /> : <Empty icon="chat" title={t("messages.empty")} sub={t("messages.emptySub")} action={<Button title={t("messages.newChat")} onPress={newChat} />} />}
          renderItem={({ item: c, index }) => {
            const muted = isMuted(c);
            return (
              <Appear index={index}>
              <Pressy testID="conv-item" onPress={() => router.push(`/chat/${c.id}`)} onLongPress={() => setMenuFor(c)} accessibilityRole="button" accessibilityHint={t("chat.chatOptions")} scaleTo={0.985} pressedBg={[hexA(C.surface, 0), C.surface]} style={{ paddingHorizontal: S(2), paddingVertical: S(1.5) }}>
                <Row gap={1.5}>
                  <Avatar uri={c.avatarUrl ?? c.members[0]?.avatarUrl} name={convName(c)} size={52} online={c.members[0]?.online} userId={c.type === "direct" ? c.members[0]?.id : null} />
                  <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                    <Row style={{ justifyContent: "space-between" }}>
                      <Txt variant="bold" numberOfLines={1} style={{ flex: 1 }}>{convName(c)}</Txt>
                      {c.locked && <Icon name="lock" size={13} color={C.faint} />}{c.pinned && <Icon name="pin" size={13} color={C.faint} />}
                      {muted && <Icon name="bell-off" size={13} color={C.faint} />}
                      {c.lastMessageAt && <Txt variant="faint">{timeAgo(c.lastMessageAt, t)}</Txt>}
                    </Row>
                    <Row style={{ justifyContent: "space-between" }}>
                      <Txt variant="muted" numberOfLines={1} style={{ flex: 1, color: c.unread ? C.text : C.muted }}>{lastPreview(c.lastMessage, t)}</Txt>
                      {c.unread > 0 && <View style={{ backgroundColor: muted ? C.surface3 : C.purple, borderRadius: 10, paddingHorizontal: 6, minWidth: 20, alignItems: "center" }}><Txt variant="faint" style={{ color: C.text }}>{c.unread}</Txt></View>}
                    </Row>
                  </View>
                  <IconButton testID="conv-more" name="more" size={18} label={t("chat.chatOptions")} onPress={() => setMenuFor(c)} />
                </Row>
              </Pressy>
              </Appear>
            );
          }}
        />
      )}
      <ActionSheet visible={!!menuFor} onClose={() => setMenuFor(null)} title={menuFor ? convName(menuFor) : undefined} actions={menuFor ? actions(menuFor) : []} />
    </Screen>
  );
}
