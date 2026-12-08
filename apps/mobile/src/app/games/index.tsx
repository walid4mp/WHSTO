import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { C, R, S } from "../../lib/theme";
import { Button, Card, Empty, ErrorState, Gradient, Header, Loading, Row, Screen, Tabs, Txt } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { Achievements, Leaderboard, XpBadge } from "../../components/games/Progress";
import { Competitions } from "../../components/games/Competitions";

type Loc = { ar: string; en: string; fr: string };
type Game = { id: string; slug: string; name: Loc; minPlayers: number; maxPlayers: number };
type Match = { id: string; game: string; status: string; createdAt: string };
/** الألعاب الجماعية التي لها واجهة في التطبيق؛ الحركات كلها يتحقق منها الخادم */
export const MOBILE_GAMES = ["chess", "domino", "tictactoe", "connect4"];
/** الألعاب الفردية التي لها واجهة (الخادم يقيس مدة الجلسة ويرفض النتائج غير الممكنة) */
const SOLO_GAMES = ["reflex"];
const ORDER = [...MOBILE_GAMES, ...SOLO_GAMES];
type Tab = "play" | "matches" | "board" | "achievements" | "competitions";

export default function Games() {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState<Tab>("play");
  const games = useAsync(() => api<{ items: Game[] }>("/games"), []);
  const matches = useAsync(() => api<{ items: Match[] }>("/game-sessions"), []);
  useFocusEffect(useCallback(() => { matches.reload(); }, [])); // eslint-disable-line react-hooks/exhaustive-deps
  // نفس قائمة الويب: لعبة بلا واجهة بعد تظهر بشارة "قريباً" دون زر
  const rank = (slug: string) => (ORDER.includes(slug) ? ORDER.indexOf(slug) : ORDER.length);
  const list = [...(games.data?.items ?? [])].sort((a, b) => rank(a.slug) - rank(b.slug));
  return (
    <Screen>
      <Header title={t("games.title")} onBack={() => router.back()} />
      <View style={{ paddingHorizontal: S(2) }}>
        <Tabs value={tab} onChange={setTab} items={[{ key: "play", label: t("games.play") }, { key: "matches", label: t("games.matches") }, { key: "board", label: t("games.leaderboard") }, { key: "achievements", label: t("games.achievements") }, { key: "competitions", label: t("games.competitions") }]} />
      </View>
      {tab === "play" ? (
        games.error ? <ErrorState error={games.error} onRetry={games.reload} /> : games.loading && !games.data ? <Loading /> : (
          <FlatList data={list} keyExtractor={(g) => g.id} contentContainerStyle={{ padding: S(2), gap: S(1.5) }}
            ListHeaderComponent={<XpBadge />}
            ListEmptyComponent={<Empty icon="game" title={t("common.empty")} />}
            renderItem={({ item: g }) => (
              <Card>
                <Row gap={1.5}>
                  <Gradient style={{ width: 52, height: 52, borderRadius: R.md, alignItems: "center", justifyContent: "center" }}><Icon name="game" color="#fff" size={26} /></Gradient>
                  <View style={{ flex: 1 }}>
                    <Txt variant="bold">{g.name[locale as keyof Loc] ?? g.name.en}</Txt>
                    <Txt variant="muted">{g.maxPlayers > 1 ? t("games.multi") : t("games.solo")}</Txt>
                  </View>
                  {MOBILE_GAMES.includes(g.slug) ? <Button small title={t("games.challenge")} onPress={() => router.push({ pathname: "/games/challenge", params: { slug: g.slug } })} />
                    : SOLO_GAMES.includes(g.slug) ? <Button small title={t("games.play")} onPress={() => router.push(`/games/${g.slug}`)} />
                    : <View style={{ paddingHorizontal: S(1.25), paddingVertical: 2, borderRadius: R.pill, backgroundColor: C.surface2 }}><Txt variant="small" style={{ color: C.muted }}>{t("common.soon")}</Txt></View>}
                </Row>
              </Card>
            )} />
        )
      ) : tab === "board" ? <Leaderboard /> : tab === "achievements" ? <Achievements /> : tab === "competitions" ? <Competitions />
      : matches.error ? <ErrorState error={matches.error} onRetry={matches.reload} /> : matches.loading && !matches.data ? <Loading /> : (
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
