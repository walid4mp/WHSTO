import { useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { router, type Href } from "expo-router";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { getSocket } from "../lib/realtime";
import { useAsync } from "../lib/useAsync";
import { timeAgo } from "@whsto/i18n";
import { Avatar, Button, Empty, ErrorState, Header, Loading, Screen, Tabs, Txt } from "../components/ui";
import { Icon } from "../components/Icon";
import { C, S } from "../lib/theme";

type N = { id: string; type: string; actor: { username: string; displayName: string; avatarUrl: string | null } | null; entityType: string | null; entityId: string | null; readAt: string | null; createdAt: string };
const target = (n: N): Href | null =>
  n.entityType === "post" && n.entityId ? `/post/${n.entityId}`
  : n.entityType === "conversation" && n.entityId ? `/chat/${n.entityId}`
  : n.entityType === "game_session" && n.entityId ? `/games/${n.entityId}`
  : n.actor && ["follow", "follow_request", "friend_request", "friend_accept"].includes(n.type) ? `/u/${n.actor.username}`
  : ["gift", "recharge", "payout"].includes(n.type) ? "/wallet" : null;

export default function Notifications() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"all" | "unread">("all");
  const s = useAsync(() => api<{ items: N[] }>("/notifications", { query: { unread: tab === "unread" ? "true" : undefined } }), [tab]);
  useEffect(() => {
    const so = getSocket();
    const h = () => s.reload();
    so?.on("notification", h);
    return () => { so?.off("notification", h); };
  }, [s.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const markAll = async () => { await api("/notifications/read", { body: {} }).catch(() => {}); s.reload(); };
  const label = (n: N) => { const k = `notifications.types.${n.type}`; const v = t(k); return v === k ? t("notifications.types.other") : v; };
  return (
    <Screen>
      <Header title={t("notifications.title")} onBack={() => router.back()} right={<Button small kind="plain" title={t("notifications.markAll")} onPress={markAll} />} />
      <Tabs value={tab} onChange={setTab} items={[{ key: "all", label: t("notifications.all") }, { key: "unread", label: t("notifications.unread") }]} />
      {s.loading && !s.data ? <Loading /> : s.error && !s.data ? <ErrorState error={s.error} onRetry={s.reload} /> : (
        <FlatList
          data={s.data?.items ?? []}
          keyExtractor={(n) => n.id}
          contentContainerStyle={{ padding: S(2), gap: S(1), flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={s.loading} onRefresh={s.reload} tintColor={C.purple} />}
          ListEmptyComponent={<Empty icon="bell" title={t("notifications.empty")} />}
          renderItem={({ item: n }) => {
            const to = target(n);
            return (
              <Pressable disabled={!to} onPress={() => to && router.push(to)} accessibilityRole={to ? "link" : "text"}
                style={{ flexDirection: "row", alignItems: "center", gap: S(1.5), padding: S(1.5), borderRadius: 12, backgroundColor: n.readAt ? C.surface : C.purple + "1A" }}>
                {n.actor ? <Avatar uri={n.actor.avatarUrl} name={n.actor.displayName} size={44} /> : <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.surface2, alignItems: "center", justifyContent: "center" }}><Icon name="bell" color={C.muted} /></View>}
                <View style={{ flex: 1 }}>
                  <Txt>{n.actor ? <Txt variant="bold">{n.actor.displayName} </Txt> : null}<Txt variant="muted">{label(n)}</Txt></Txt>
                  <Txt variant="faint">{timeAgo(n.createdAt, t)}</Txt>
                </View>
                {!n.readAt && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: C.purple }} />}
              </Pressable>
            );
          }}
        />
      )}
    </Screen>
  );
}
