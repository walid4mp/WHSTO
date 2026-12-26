import { ScrollView } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { loadGames, maxSeats } from "../../lib/games";
import { S } from "../../lib/theme";
import { Empty, ErrorState, Header, Loading, Screen } from "../../components/ui";
import { ChallengeForm } from "../../components/games/Challenge";

/** شاشة التحدي المستقلة (رابط /games/challenge?slug=…): نفس نموذج لوحة صفحة الألعاب بكل الأنماط */
export default function Challenge() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { t } = useI18n();
  const games = useAsync(loadGames, []);
  const game = games.data?.items.find((g) => g.slug === slug && g.meta && maxSeats(g) > 1) ?? null;
  return (
    <Screen>
      <Header title={slug ? `${t("games.challenge")} · ${t(`games.names.${slug}`)}` : t("games.challenge")} onBack={() => (router.canGoBack() ? router.back() : router.replace("/games"))} />
      {games.error ? <ErrorState error={games.error} onRetry={games.reload} /> : !games.data ? <Loading /> : !game ? <Empty icon="game" title={t("common.empty")} /> : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: S(2), gap: S(1.5) }}>
          <ChallengeForm game={game} onCreated={(id) => router.replace(`/games/${id}`)} />
        </ScrollView>
      )}
    </Screen>
  );
}
