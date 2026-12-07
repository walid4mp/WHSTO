import { router, useLocalSearchParams } from "expo-router";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { Header, Screen, useToast } from "../../components/ui";
import { UserSearch, type UserLite } from "../../components/UserSearch";

export default function Challenge() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { t } = useI18n();
  const toast = useToast();
  const pick = async (u: UserLite) => {
    try { const r = await api<{ session: { id: string } }>(`/games/${slug}/sessions`, { body: { opponentId: u.id } }); router.replace(`/games/${r.session.id}`); }
    catch (e) { toast(errorText(e, t)); }
  };
  return (
    <Screen>
      <Header title={`${t("games.challenge")} · ${t(`games.names.${slug}`)}`} onBack={() => router.back()} />
      <UserSearch onPick={pick} placeholder={t("games.opponent")} />
    </Screen>
  );
}
