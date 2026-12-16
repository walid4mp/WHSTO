import { useEffect } from "react";
import { ScrollView } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useI18n } from "../../lib/i18n";
import { S } from "../../lib/theme";
import { Button, Header, Row, Screen, Txt } from "../../components/ui";
import { MatchBoard, useMatch } from "../../components/games/MatchBoard";
import { Pill } from "../../components/games/Pill";

/** شاشة مباراة مستقلة (تحدٍّ، مطابقة سريعة، ضد الذكاء الاصطناعي، لعب فردي، أو مباراة من سجل غرفة) */
export default function GameSessionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useI18n();
  const m = useMatch(id ?? null);
  const v = m.view;
  return (
    <Screen>
      <Header title={v ? t(`games.names.${v.game}`) : t("games.title")} onBack={() => (router.canGoBack() ? router.back() : router.replace("/games"))}
        right={v?.roomId ? <Button small kind="secondary" icon="users" title={t("gr.rooms")} onPress={() => router.push(`/games/rooms/${v.roomId}`)} /> : undefined} />
      <ScrollView contentContainerStyle={{ padding: S(2), gap: S(2), paddingBottom: S(6) }}>
        {v?.kind === "ai" && <Row gap={1}><Pill tone="purple" icon="spark" text={t("gr.vsAi")} />{!v.rated && <Txt variant="faint" style={{ flex: 1 }}>{t("gr.aiNote")}</Txt>}</Row>}
        <MatchBoard m={m} />
      </ScrollView>
    </Screen>
  );
}

/**
 * لوحة مباراة مدمجة (داخل الغرفة الصوتية): للاعب بنسخته الخاصة، وللحاضرين في الغرفة بنسخة المشاهد.
 */
export function GamePanel({ id, onLoaded }: { id: string; onLoaded?: (game: string) => void }) {
  const m = useMatch(id);
  const game = m.view?.game;
  useEffect(() => { if (game) onLoaded?.(game); }, [game]); // eslint-disable-line react-hooks/exhaustive-deps
  return <MatchBoard m={m} />;
}
