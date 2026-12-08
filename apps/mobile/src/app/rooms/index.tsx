import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { fmtNum } from "@whsto/i18n";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { C, R, S } from "../../lib/theme";
import { Avatar, Button, Card, Empty, ErrorState, Header, IconButton, Loading, Row, Screen, Tabs, Txt } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { RoomForm, type Card as UserCard, type RoomT } from "../../components/rooms";

type Item = RoomT & { speakers: UserCard[] };

export default function RoomsList() {
  const { t, locale } = useI18n();
  const [scope, setScope] = useState<"public" | "mine">("public");
  const [creating, setCreating] = useState(false);
  const s = useAsync(() => api<{ items: Item[] }>("/rooms", { query: { scope } }), [scope]);
  useFocusEffect(useCallback(() => { s.reload(); }, [scope])); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const iv = setInterval(s.reload, 30_000); return () => clearInterval(iv); }, [scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = s.data?.items ?? [];
  return (
    <Screen>
      <Header title={t("rooms.title")} onBack={() => router.back()} right={<IconButton name="plus" filled label={t("rooms.create")} onPress={() => setCreating(true)} />} />
      <Tabs value={scope} onChange={setScope} items={[{ key: "public", label: t("rooms.public"), icon: "globe" }, { key: "mine", label: t("rooms.mine"), icon: "user" }]} />
      {s.error && !s.data ? <ErrorState error={s.error} onRetry={s.reload} /> : s.loading && !s.data ? <Loading /> : (
        <FlatList data={items} keyExtractor={(r) => r.id} contentContainerStyle={{ padding: S(2), paddingTop: S(0.5), gap: S(1.5), flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={s.loading && !!s.data} onRefresh={s.reload} tintColor={C.violet} />}
          ListEmptyComponent={<Empty icon="mic" title={scope === "public" ? t("rooms.empty") : t("rooms.emptyMine")} action={<Button small title={t("rooms.create")} icon="mic" onPress={() => setCreating(true)} />} />}
          renderItem={({ item: r }) => (
            <Pressable onPress={() => router.push(`/rooms/${r.id}`)} accessibilityRole="button" accessibilityLabel={r.title}>
              {({ pressed }) => (
                <Card style={{ gap: S(1), opacity: pressed ? 0.85 : 1 }}>
                  <Row style={{ justifyContent: "space-between" }}>
                    <Txt variant="bold" numberOfLines={1} style={{ flex: 1 }}>{r.title}</Txt>
                    <Row gap={0.5}>
                      {r.isPrivate && <Icon name="lock" size={16} color={C.muted} />}
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: S(1), paddingVertical: 2, borderRadius: R.pill, backgroundColor: C.purpleSoft }}>
                        <Icon name="headphones" size={14} color={C.violet} />
                        <Txt variant="small" style={{ color: C.violet }}>{fmtNum(r.present, locale)}</Txt>
                      </View>
                    </Row>
                  </Row>
                  {r.topic ? <Txt variant="muted" numberOfLines={2}>{r.topic}</Txt> : null}
                  {r.speakers.length > 0 && <Row gap={0.5}>{r.speakers.map((u) => <Avatar key={u.id} uri={u.avatarUrl} name={u.displayName} size={30} />)}</Row>}
                  {r.host && (
                    <Row gap={1}>
                      <Avatar uri={r.host.avatarUrl} name={r.host.displayName} size={26} />
                      <Txt variant="small" numberOfLines={1} style={{ flex: 1 }}>{r.host.displayName}</Txt>
                      <Row gap={0.25}><Icon name="crown" size={14} color={C.gold} /><Txt variant="faint">{t("rooms.roles.host")}</Txt></Row>
                    </Row>
                  )}
                </Card>
              )}
            </Pressable>
          )} />
      )}
      {creating && <RoomForm onClose={() => setCreating(false)} onDone={(id) => { setCreating(false); router.push(`/rooms/${id}`); }} />}
    </Screen>
  );
}
