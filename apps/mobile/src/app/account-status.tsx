import { useState } from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import { fmtDate } from "@whsto/i18n";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { Icon } from "../components/Icon";
import { AppealSheet } from "../components/Appeal";
import { Button, Card, ErrorState, Header, Loading, Row, Screen, Txt } from "../components/ui";
import { C, S } from "../lib/theme";

type Item = {
  id: string; action: "warn" | "remove_content" | "limit" | "suspend" | "ban"; reason: string | null; note: string | null; targetType: string | null; until: string | null; createdAt: string;
  reversed: boolean; canAppeal: boolean; appeal: { status: "none" | "pending" | "accepted" | "rejected"; note: string | null };
};
type Status = { state: "good" | "warned" | "limited"; limitedUntil: string | null; limitedReason: string | null; strikes: number; items: Item[] };

/** حالة حسابي: القرارات الإشرافية على حسابي ومحتواي، مع الاستئناف */
export default function AccountStatusScreen() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<Status>("/me/moderation"), []);
  const [appealing, setAppealing] = useState<Item | null>(null);
  const d = s.data;
  return (
    <Screen>
      <Header title={t("safety.status.title")} onBack={() => router.back()} />
      {s.loading && !d ? <Loading /> : s.error || !d ? <ErrorState error={s.error} onRetry={s.reload} /> : (
        <ScrollView contentContainerStyle={{ padding: S(2), gap: S(1.5), paddingBottom: S(6) }} testID="account-status">
          <Card style={{ gap: S(1) }}>
            <Row gap={1}>
              <Icon name={d.state === "good" ? "check" : "shield"} size={22} color={d.state === "good" ? C.success : C.gold} />
              <Txt variant="label" style={{ flex: 1 }} testID={`status-${d.state}`}>{d.state === "limited" && d.limitedUntil ? t("safety.status.limited", { date: fmtDate(d.limitedUntil, locale) }) : t(`safety.status.${d.state}`)}</Txt>
            </Row>
            {d.state === "limited" && <Txt variant="muted">{t("safety.status.limitedHint")}</Txt>}
            {!!d.limitedReason && <Txt variant="small">{t("safety.reasonL")}: {d.limitedReason}</Txt>}
            <Txt variant="faint">{t("safety.status.strikes", { n: d.strikes })}</Txt>
          </Card>
          {d.items.length === 0 ? <Card><Txt variant="muted">{t("safety.status.none")}</Txt></Card> : d.items.map((it) => (
            <Card key={it.id} style={{ gap: S(0.75) }}>
              <View testID="mod-item" style={{ gap: S(0.75) }}>
                <Row style={{ justifyContent: "space-between" }} gap={1}>
                  <Txt variant="label" style={{ flex: 1 }}>{t(`safety.action.${it.action}`)}{it.targetType ? ` · ${t(`safety.target.${it.targetType}`)}` : ""}</Txt>
                  <Txt variant="faint">{fmtDate(it.createdAt, locale)}</Txt>
                </Row>
                {!!it.reason && <Txt variant="small">{t("safety.reasonL")}: {t(`report.reasons.${it.reason}`)}</Txt>}
                {!!it.note && <Txt variant="small">{t("safety.noteL")}: {it.note}</Txt>}
                {!!it.until && !it.reversed && <Txt variant="faint">{t("safety.until", { date: fmtDate(it.until, locale) })}</Txt>}
                {it.reversed && <Txt variant="small" style={{ color: C.success }}>{t("safety.reversed")}</Txt>}
                {it.appeal.status !== "none" && <Txt variant="small" style={{ color: it.appeal.status === "accepted" ? C.success : C.gold }} testID="appeal-status">{t(`safety.appealStatus.${it.appeal.status}`)}</Txt>}
                {!!it.appeal.note && it.appeal.status !== "pending" && <Txt variant="faint">{it.appeal.note}</Txt>}
                {it.canAppeal && <View style={{ alignItems: "flex-start" }}><Button small title={t("safety.appeal")} onPress={() => setAppealing(it)} /></View>}
              </View>
            </Card>
          ))}
        </ScrollView>
      )}
      {appealing && <AppealSheet path={`/me/moderation/${appealing.id}/appeal`} onClose={() => setAppealing(null)} onSent={() => { setAppealing(null); void s.reload(); }} />}
    </Screen>
  );
}
