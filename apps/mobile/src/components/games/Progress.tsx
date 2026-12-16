import { useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { router } from "expo-router";
import { fmtDay, fmtNum, localized } from "@whsto/i18n";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { C, R, S } from "../../lib/theme";
import { Avatar, Card, Chip, Empty, ErrorState, Gradient, Loading, Row, Txt, Verified } from "../ui";
import { Icon } from "../Icon";
import type { UserLite } from "../UserSearch";
import { loadGames } from "../../lib/games";

type Loc = { ar: string; en: string; fr: string };

/** المستوى ونقاط الخبرة (نفس شارة صفحة الألعاب في الويب) */
export function XpBadge() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ xp: number; level: number; nextLevelXp: number }>("/me/xp"), []);
  if (!s.data) return null;
  const pct = Math.min(100, Math.round((s.data.xp / Math.max(1, s.data.nextLevelXp)) * 100));
  return (
    <Card>
      <Row style={{ justifyContent: "space-between" }}>
        <Txt variant="bold">{t("profile.level")} {fmtNum(s.data.level, locale)}</Txt>
        <Txt variant="muted">{fmtNum(s.data.xp, locale)} {t("games.xp")}</Txt>
      </Row>
      <View style={{ height: 8, borderRadius: R.pill, backgroundColor: C.surface2, overflow: "hidden", marginTop: S(1) }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: pct }}>
        <Gradient style={{ width: `${pct}%`, height: "100%" }} />
      </View>
    </Card>
  );
}

type LbRow = { rank: number; user: UserLite; value: number };
type LbType = "xp" | "rating" | "wins" | "points" | "gifts_received";
const LB_TYPES: LbType[] = ["xp", "rating", "wins", "points", "gifts_received"];
/** لوحة الصدارة (نفس الويب): الخبرة، التصنيف، الانتصارات، النقاط، الهدايا المستلمة؛ أسبوع/شهر/كل الأوقات، ولعبة بعينها */
export function Leaderboard() {
  const { t, locale } = useI18n();
  const games = useAsync(loadGames, []);
  const [type, setType] = useState<LbType>("xp");
  const [game, setGame] = useState("");
  const [period, setPeriod] = useState<"week" | "month" | "all">("week");
  // الترتيب حسب التصنيف والفوز والنقاط يحسب المباريات بين اللاعبين فقط
  const perGame = type === "rating" || type === "wins" || type === "points";
  const s = useAsync(() => api<{ items: LbRow[] }>("/leaderboards", { query: { type, period, game: perGame && game ? game : undefined } }), [type, period, game, perGame]);
  const label = (k: LbType) => (k === "xp" || k === "gifts_received" ? t(`games.lb.${k}`) : t(`gr.lb.${k}`));
  return (
    <FlatList data={s.data?.items ?? []} keyExtractor={(r) => r.user.id} contentContainerStyle={{ padding: S(2), gap: S(1) }}
      refreshControl={<RefreshControl refreshing={s.loading && !!s.data} onRefresh={s.reload} tintColor={C.violet} />}
      ListHeaderComponent={
        <View style={{ gap: S(1), marginBottom: S(1) }}>
          <Row gap={1} style={{ flexWrap: "wrap" }}>{LB_TYPES.map((k) => <Chip key={k} label={label(k)} active={type === k} onPress={() => setType(k)} />)}</Row>
          <Row gap={1} style={{ flexWrap: "wrap" }}>{(["week", "month", "all"] as const).map((k) => <Chip key={k} label={t(`games.period.${k}`)} active={period === k} onPress={() => setPeriod(k)} />)}</Row>
          {perGame && (
            <Row gap={1} style={{ flexWrap: "wrap" }}>
              <Chip label={t("gr.allGames")} active={game === ""} onPress={() => setGame("")} />
              {(games.data?.items ?? []).filter((g) => g.meta).map((g) => <Chip key={g.slug} label={localized(locale, g.name)} active={game === g.slug} onPress={() => setGame(g.slug)} />)}
            </Row>
          )}
          {perGame && <Txt variant="faint">{t("gr.rankedNote")}</Txt>}
        </View>
      }
      ListEmptyComponent={s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : s.loading ? <Loading /> : <Empty icon="trophy" title={t("common.empty")} />}
      renderItem={({ item: r }) => (
        <Pressable onPress={() => router.push(`/u/${r.user.username}`)} accessibilityRole="button" accessibilityLabel={`#${r.rank} ${r.user.displayName} ${fmtNum(r.value, locale)}`}>
          <Card>
            <Row gap={1.5}>
              <Txt variant="bold" style={{ width: 36, color: r.rank <= 3 ? C.gold : C.muted }}>#{fmtNum(r.rank, locale)}</Txt>
              <Avatar uri={r.user.avatarUrl} name={r.user.displayName} size={36} />
              <View style={{ flex: 1 }}>
                <Row gap={0.5}><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{r.user.displayName}</Txt><Verified type={r.user.verifiedType} /></Row>
                <Txt variant="faint" numberOfLines={1}>@{r.user.username}</Txt>
              </View>
              <Txt variant="bold">{fmtNum(r.value, locale)}</Txt>
            </Row>
          </Card>
        </Pressable>
      )} />
  );
}

type Achievement = { id: string; slug: string; name: Loc; description: Loc; xp: number; earnedAt: string | null };
/** الإنجازات: المكتسبة بوضوح كامل، وغير المكتسبة باهتة */
export function Achievements() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ items: Achievement[] }>("/achievements"), []);
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  if (!s.data) return <Loading />;
  return (
    <FlatList data={s.data.items} keyExtractor={(a) => a.id} contentContainerStyle={{ padding: S(2), gap: S(1) }}
      ListEmptyComponent={<Empty icon="trophy" title={t("common.empty")} />}
      renderItem={({ item: a }) => (
        <Card>
          <Row gap={1.5} style={{ opacity: a.earnedAt ? 1 : 0.55 }}>
            <View style={{ width: 44, height: 44, borderRadius: R.md, backgroundColor: a.earnedAt ? C.goldSoft : C.surface2, alignItems: "center", justifyContent: "center" }}>
              <Icon name="trophy" size={22} color={a.earnedAt ? C.gold : C.muted} />
            </View>
            <View style={{ flex: 1 }}>
              <Txt variant="bold">{localized(locale, a.name)}</Txt>
              <Txt variant="muted">{localized(locale, a.description)}</Txt>
              <Txt variant="faint">+{fmtNum(a.xp, locale)} {t("games.xp")}{a.earnedAt ? ` · ${fmtDay(a.earnedAt, locale)}` : ""}</Txt>
            </View>
            {a.earnedAt && <Icon name="check" size={20} color={C.success} />}
          </Row>
        </Card>
      )} />
  );
}
