import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { C, R, S } from "../../lib/theme";
import { Button, Card, Empty, ErrorState, Gradient, Header, Loading, Row, Screen, Tabs, Txt } from "../../components/ui";
import { Icon } from "../../components/Icon";

type Loc = { ar: string; en: string; fr: string };
type Game = { id: string; slug: string; name: Loc; minPlayers: number; maxPlayers: number };
type Match = { id: string; game: string; status: string; createdAt: string };
/** الألعاب الجماعية التي لها واجهة في التطبيق؛ الحركات كلها يتحقق منها الخادم */
export const MOBILE_GAMES = ["chess", "domino", "tictactoe", "connect4"];

export default function Games() {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState<"play" | "matches">("play");
  const games = useAsync(() => api<{ items: Game[] }>("/games"), []);
  const matches = useAsync(() => api<{ items: Match[] }>("/game-sessions"), []);
  useFocusEffect(useCallback(() => { matches.reload(); }, [])); // eslint-disable-line react-hooks/exhaustive-deps
  const list = (games.data?.items ?? []).filter((g) => MOBILE_GAMES.includes(g.slug)).sort((a, b) => MOBILE_GAMES.indexOf(a.slug) - MOBILE_GAMES.indexOf(b.slug));
  return (
    <Screen>
      <Header title={t("games.title")} onBack={() => router.back()} />
      <View style={{ paddingHorizontal: S(2) }}>
        <Tabs value={tab} onChange={setTab} items={[{ key: "play", label: t("games.play") }, { key: "matches", label: t("games.matches") }]} />
      </View>
      {tab === "play" ? (
        games.error ? <ErrorState error={games.error} onRetry={games.reload} /> : games.loading && !games.data ? <Loading /> : (
          <FlatList data={list} keyExtractor={(g) => g.id} contentContainerStyle={{ padding: S(2), gap: S(1.5) }}
            ListEmptyComponent={<Empty icon="game" title={t("common.empty")} />}
            renderItem={({ item: g }) => (
              <Card>
                <Row gap={1.5}>
                  <Gradient style={{ width: 52, height: 52, borderRadius: R.md, alignItems: "center", justifyContent: "center" }}><Icon name="game" color="#fff" size={26} /></Gradient>
                  <View style={{ flex: 1 }}>
                    <Txt variant="bold">{g.name[locale as keyof Loc] ?? g.name.en}</Txt>
                    <Txt variant="muted">{t("games.multi")}</Txt>
                  </View>
                  <Button small title={t("games.challenge")} onPress={() => router.push({ pathname: "/games/challenge", params: { slug: g.slug } })} />
                </Row>
              </Card>
            )} />
        )
      ) : matches.error ? <ErrorState error={matches.error} onRetry={matches.reload} /> : matches.loading && !matches.data ? <Loading /> : (
        <FlatList data={(matches.data?.items ?? []).filter((m) => MOBILE_GAMES.includes(m.game))} keyExtractor={(m) => m.id} contentContainerStyle={{ padding: S(2), gap: S(1) }}
          refreshControl={<RefreshControl refreshing={matches.loading} onRefresh={matches.reload} tintColor={C.violet} />}
          ListEmptyComponent={<Empty icon="game" title={t("games.noMatches")} />}
          renderItem={({ item: m }) => (
            <Pressable onPress={() => router.push(`/games/${m.id}`)} accessibilityRole="button">
              <Card>
                <Row style={{ justifyContent: "space-between" }}>
                  <Txt variant="bold">{t(`games.names.${m.game}`)}</Txt>
                  <View style={{ paddingHorizontal: S(1.25), paddingVertical: 2, borderRadius: R.pill, backgroundColor: m.status === "playing" ? C.purpleSoft : C.surface2 }}>
                    <Txt variant="small" style={{ color: m.status === "playing" ? C.violet : C.muted }}>{t(`games.status.${m.status}`)}</Txt>
                  </View>
                </Row>
              </Card>
            </Pressable>
          )} />
      )}
    </Screen>
  );
}
