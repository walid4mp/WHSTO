import { useEffect, useState } from "react";
import { router, useLocalSearchParams } from "expo-router";
import { FlatList, Pressable, ScrollView, View } from "react-native";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { C, S } from "../lib/theme";
import { Feed } from "../components/Feed";
import type { UserLite } from "../components/UserSearch";
import { Avatar, Chip, Empty, ErrorState, Field, Header, Loading, Row, Screen, Tabs, Txt, Verified } from "../components/ui";

type Suggested = UserLite & { reason?: string | null };

function UserRow({ u, sub }: { u: UserLite; sub?: string }) {
  return (
    <Pressable onPress={() => router.push(`/u/${u.username}`)} accessibilityRole="button" accessibilityLabel={u.displayName}
      style={({ pressed }) => ({ paddingHorizontal: S(2), paddingVertical: S(1.25), backgroundColor: pressed ? C.surface : "transparent" })}>
      <Row gap={1.5}>
        <Avatar uri={u.avatarUrl} name={u.displayName} size={44} />
        <View style={{ flex: 1 }}>
          <Row gap={0.5}><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{u.displayName}</Txt><Verified type={u.verifiedType} /></Row>
          <Txt variant="muted" numberOfLines={1}>{sub ?? `@${u.username}`}</Txt>
        </View>
      </Row>
    </Pressable>
  );
}

/** الاستكشاف (نفس صفحة /explore في الويب): بحث عن أشخاص ومنشورات، والوسوم الرائجة، واقتراحات المتابعة */
export default function Search() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{ q?: string }>();
  const [q, setQ] = useState(params.q ?? "");
  const [term, setTerm] = useState((params.q ?? "").trim());
  const [tab, setTab] = useState<"people" | "posts">(params.q ? "posts" : "people");
  useEffect(() => { const h = setTimeout(() => setTerm(q.trim()), 350); return () => clearTimeout(h); }, [q]);
  const people = useAsync(() => (term && tab === "people" ? api<{ items: UserLite[] }>("/search/users", { query: { q: term } }) : Promise.resolve({ items: [] as UserLite[] })), [term, tab]);
  const tags = useAsync(() => api<{ items: { tag: string; recent: number }[] }>("/hashtags/trending"), []);
  const sugg = useAsync(() => api<{ items: Suggested[] }>("/suggestions/users"), []);
  const reason = (r?: string | null) => (r === "followed_by_people_you_follow" || r === "popular" ? t(`explore.reasons.${r}`) : undefined);
  return (
    <Screen>
      <Header title={t("explore.title")} onBack={() => router.back()} />
      <View style={{ paddingHorizontal: S(2), paddingBottom: S(1) }}>
        <Field value={q} onChangeText={setQ} placeholder={t("explore.placeholder")} icon="search" autoCapitalize="none" autoCorrect={false} returnKeyType="search" accessibilityLabel={t("common.search")} />
      </View>
      {term ? (
        <View style={{ flex: 1 }}>
          <Tabs value={tab} onChange={setTab} items={[{ key: "people", label: t("explore.people") }, { key: "posts", label: t("explore.posts") }]} />
          {tab === "people" ? (
            people.error ? <ErrorState error={people.error} onRetry={people.reload} /> : people.loading ? <Loading /> : (
              <FlatList data={people.data?.items ?? []} keyExtractor={(u) => u.id} keyboardShouldPersistTaps="handled"
                ListEmptyComponent={<Empty icon="search" title={t("explore.noResults")} />} renderItem={({ item }) => <UserRow u={item} />} />
            )
          ) : <Feed key={term} path="/search/posts" query={{ q: term }} emptyTitle={t("explore.noResults")} />}
        </View>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: S(4), gap: S(1.5) }}>
          <Txt variant="title" accessibilityRole="header" style={{ paddingHorizontal: S(2) }}>{t("explore.trendingTags")}</Txt>
          {tags.error ? <ErrorState error={tags.error} onRetry={tags.reload} /> : tags.loading ? <Loading /> : (tags.data?.items.length ?? 0) === 0 ? <Txt variant="faint" style={{ paddingHorizontal: S(2) }}>{t("common.empty")}</Txt> : (
            <Row gap={1} style={{ flexWrap: "wrap", paddingHorizontal: S(2) }}>
              {tags.data!.items.map((h) => <Chip key={h.tag} label={`#${h.tag}`} onPress={() => router.push(`/tag/${encodeURIComponent(h.tag)}`)} />)}
            </Row>
          )}
          <Txt variant="title" accessibilityRole="header" style={{ paddingHorizontal: S(2), marginTop: S(1) }}>{t("explore.suggested")}</Txt>
          {sugg.error ? <ErrorState error={sugg.error} onRetry={sugg.reload} /> : sugg.loading ? <Loading /> : (sugg.data?.items.length ?? 0) === 0 ? <Txt variant="faint" style={{ paddingHorizontal: S(2) }}>{t("common.empty")}</Txt>
            : sugg.data!.items.map((u) => <UserRow key={u.id} u={u} sub={reason(u.reason)} />)}
        </ScrollView>
      )}
    </Screen>
  );
}
