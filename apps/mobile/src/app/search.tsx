import { useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { Feed } from "../components/Feed";
import { UserSearch } from "../components/UserSearch";
import { Field, Header, Screen, Tabs } from "../components/ui";
import { useI18n } from "../lib/i18n";
import { S } from "../lib/theme";

export default function Search() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{ q?: string }>();
  const [tab, setTab] = useState<"people" | "posts">(params.q ? "posts" : "people");
  const [q, setQ] = useState(params.q ?? "");
  return (
    <Screen>
      <Header title={t("explore.title")} onBack={() => router.back()} />
      <Tabs value={tab} onChange={setTab} items={[{ key: "people", label: t("explore.people") }, { key: "posts", label: t("explore.posts") }]} />
      {tab === "people" ? <UserSearch placeholder={t("explore.placeholder")} onPick={(u) => router.push(`/u/${u.username}`)} /> : (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: S(2) }}><Field value={q} onChangeText={setQ} placeholder={t("explore.placeholder")} autoCapitalize="none" accessibilityLabel={t("common.search")} /></View>
          {q.trim().length >= 2 ? <Feed key={q} path="/search/posts" query={{ q: q.trim() }} emptyTitle={t("explore.noResults")} /> : null}
        </View>
      )}
    </Screen>
  );
}
