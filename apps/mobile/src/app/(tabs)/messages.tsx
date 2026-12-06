import { useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { router } from "expo-router";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { getSocket } from "../../lib/realtime";
import { useAsync } from "../../lib/useAsync";
import { timeAgo } from "@whsto/i18n";
import { Avatar, Button, Empty, ErrorState, Header, IconButton, Loading, Row, Screen, Tabs, Txt } from "../../components/ui";
import { C, S } from "../../lib/theme";
import { convName, type Conv } from "../../lib/chat";


export default function Messages() {
  const { t } = useI18n();
  const [filter, setFilter] = useState<"inbox" | "requests">("inbox");
  const list = useAsync(() => api<{ items: Conv[] }>("/conversations", { query: { filter } }), [filter]);
  useEffect(() => {
    const s = getSocket();
    const h = () => list.reload();
    s?.on("message:new", h); s?.on("conversation:new", h);
    return () => { s?.off("message:new", h); s?.off("conversation:new", h); };
  }, [list.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const newChat = () => router.push("/new-chat");
  return (
    <Screen>
      <Header title={t("messages.title")} right={<IconButton name="plus" label={t("messages.newChat")} onPress={newChat} />} />
      <Tabs value={filter} onChange={setFilter} items={[{ key: "inbox", label: t("messages.inbox") }, { key: "requests", label: t("messages.requests") }]} />
      {list.loading && !list.data ? <Loading /> : list.error && !list.data ? <ErrorState error={list.error} onRetry={list.reload} /> : (
        <FlatList
          data={list.data?.items ?? []}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={list.loading} onRefresh={list.reload} tintColor={C.purple} />}
          ListEmptyComponent={<Empty icon="chat" title={t("messages.empty")} sub={t("messages.emptySub")} action={<Button title={t("messages.newChat")} onPress={newChat} />} />}
          renderItem={({ item: c }) => (
            <Pressable onPress={() => router.push(`/chat/${c.id}`)} accessibilityRole="button" style={({ pressed }) => ({ paddingHorizontal: S(2), paddingVertical: S(1.5), backgroundColor: pressed ? C.surface : "transparent" })}>
              <Row gap={1.5}>
                <Avatar uri={c.avatarUrl ?? c.members[0]?.avatarUrl} name={convName(c)} size={52} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Row style={{ justifyContent: "space-between" }}><Txt variant="bold" numberOfLines={1} style={{ flex: 1 }}>{convName(c)}</Txt>{c.lastMessageAt && <Txt variant="faint">{timeAgo(c.lastMessageAt, t)}</Txt>}</Row>
                  <Row style={{ justifyContent: "space-between" }}>
                    <Txt variant="muted" numberOfLines={1} style={{ flex: 1, color: c.unread ? C.text : C.muted }}>{c.lastMessage?.body ?? (c.lastMessage ? "📎" : "")}</Txt>
                    {c.unread > 0 && <View style={{ backgroundColor: C.purple, borderRadius: 10, paddingHorizontal: 6, minWidth: 20, alignItems: "center" }}><Txt variant="faint" style={{ color: C.text }}>{c.unread}</Txt></View>}
                  </Row>
                </View>
              </Row>
            </Pressable>
          )}
        />
      )}
    </Screen>
  );
}
