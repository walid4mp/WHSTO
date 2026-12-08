import { useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { router } from "expo-router";
import { fmtDay, fmtNum, localized } from "@whsto/i18n";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { C, R, S, hexA } from "../../lib/theme";
import { Avatar, Button, Card, Empty, ErrorState, Loading, Notice, Row, Sheet, Txt, useToast } from "../ui";
import { PostPicker } from "../PostPicker";
import type { UserLite } from "../UserSearch";

type Loc = { ar: string; en: string; fr: string };
type Metric = "post_likes" | "gifts_received" | "game_score" | "hashtag_posts";
type Phase = "upcoming" | "live" | "ending" | "ended";
type Competition = {
  id: string; title: Loc; description: Loc; rules: string; prize: string; metric: Metric; hashtag: string | null; gameSlug: string | null;
  rewardXp: number; rewardCoins: number; startsAt: string; endsAt: string; phase: Phase;
};
type Detail = { competition: Omit<Competition, "phase">; leaderboard: { rank: number; score: number; user?: UserLite }[]; myEntry: { postId: string | null } | null };

/** يمكن التسجيل قبل البداية وأثناء المسابقة فقط (الخادم يرفض بعد endsAt) */
const canEnter = (p: Phase) => p === "upcoming" || p === "live";

function PhaseBadge({ phase }: { phase: Phase }) {
  const { t } = useI18n();
  const live = phase === "live";
  return (
    <View style={{ paddingHorizontal: S(1.25), paddingVertical: 2, borderRadius: R.pill, backgroundColor: live ? hexA(C.success, 0.14) : C.surface2 }}>
      <Txt variant="small" style={{ color: live ? C.success : C.muted }}>{t(`games.phase.${phase}`)}</Txt>
    </View>
  );
}

/** المسابقات (نفس بيانات صفحة الويب): القائمة، والتفاصيل مع الترتيب والتسجيل */
export function Competitions() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ items: Competition[] }>("/competitions"), []);
  const [open, setOpen] = useState<Competition | null>(null);
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  if (!s.data) return <Loading />;
  return (
    <>
      <FlatList data={s.data.items} keyExtractor={(c) => c.id} contentContainerStyle={{ padding: S(2), gap: S(1.5) }}
        refreshControl={<RefreshControl refreshing={s.loading} onRefresh={s.reload} tintColor={C.violet} />}
        ListEmptyComponent={<Empty icon="trophy" title={t("games.noCompetitions")} />}
        renderItem={({ item: c }) => (
          <Pressable onPress={() => setOpen(c)} accessibilityRole="button" accessibilityLabel={localized(locale, c.title)}>
            <Card>
              <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }} gap={1}>
                <Txt variant="bold" style={{ flex: 1 }}>{localized(locale, c.title)}</Txt>
                <PhaseBadge phase={c.phase} />
              </Row>
              <Txt variant="muted" numberOfLines={2} style={{ marginTop: S(0.5) }}>{localized(locale, c.description)}</Txt>
              <Txt variant="faint" style={{ marginTop: S(0.5) }}>{t(`games.metric.${c.metric}`)} · {fmtDay(c.startsAt, locale)} – {fmtDay(c.endsAt, locale)}</Txt>
              <Txt variant="small" style={{ color: C.gold, marginTop: S(0.5) }}>{c.prize}</Txt>
            </Card>
          </Pressable>
        )} />
      {open && <CompetitionSheet item={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function CompetitionSheet({ item, onClose }: { item: Competition; onClose: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const d = useAsync(() => api<Detail>(`/competitions/${item.id}`), [item.id]);
  const [postId, setPostId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const c = item;
  const needsPost = c.metric === "post_likes";
  const enter = async () => {
    if (needsPost && !postId) return setErr(t("games.comp.choosePost"));
    setBusy(true); setErr(null);
    try { await api(`/competitions/${c.id}/join`, { body: needsPost ? { postId } : {} }); toast(t("games.joined")); d.reload(); }
    catch (x) { setErr(errorText(x, t)); }
    finally { setBusy(false); }
  };
  const hint = t(`games.comp.hint.${c.metric}`, { game: c.gameSlug ? t(`games.names.${c.gameSlug}`) : "", tag: c.hashtag ?? "" });
  return (
    <Sheet title={localized(locale, c.title)} onClose={onClose}>
      <Row gap={1} style={{ flexWrap: "wrap" }}>
        <PhaseBadge phase={c.phase} />
        <Txt variant="faint">{fmtDay(c.startsAt, locale)} – {fmtDay(c.endsAt, locale)}</Txt>
      </Row>
      <Txt>{localized(locale, c.description)}</Txt>
      <Card>
        <Txt variant="label">{t(`games.metric.${c.metric}`)}</Txt>
        <Txt variant="muted">{hint}</Txt>
        <Txt variant="label" style={{ marginTop: S(1) }}>{t("games.comp.prize")}</Txt>
        <Txt style={{ color: C.gold }}>{c.prize}</Txt>
        {(c.rewardXp > 0 || c.rewardCoins > 0) && (
          <Txt variant="muted">{t("games.comp.reward")}: {[c.rewardXp > 0 && t("games.comp.rewardXp", { n: fmtNum(c.rewardXp, locale) }), c.rewardCoins > 0 && t("games.comp.rewardCoins", { n: fmtNum(c.rewardCoins, locale) })].filter(Boolean).join(" · ")}</Txt>
        )}
      </Card>
      {d.error ? <ErrorState error={d.error} onRetry={d.reload} /> : !d.data ? <Loading /> : (
        <>
          <Txt variant="label">{t("games.comp.rules")}</Txt>
          <Txt variant="muted">{d.data.competition.rules}</Txt>
          {d.data.myEntry ? <Notice kind="success" text={t("games.comp.entered")} /> : canEnter(c.phase) ? (
            <View style={{ gap: S(1) }}>
              {needsPost && <><Txt variant="label">{t("games.comp.choosePost")}</Txt><PostPicker value={postId} onChange={setPostId} emptyText={t("games.comp.noPosts")} /></>}
              {err && <Notice text={err} />}
              <Button title={t("games.comp.enter")} icon="trophy" loading={busy} onPress={enter} />
            </View>
          ) : <Notice kind="info" text={t("games.comp.closed")} />}
          {c.metric === "game_score" && c.gameSlug === "reflex" && canEnter(c.phase) && (
            <Button kind="secondary" title={`${t("games.play")} · ${t("games.names.reflex")}`} icon="game" onPress={() => { onClose(); router.push("/games/reflex"); }} />
          )}
          <Txt variant="label">{t("games.comp.standings")}</Txt>
          {d.data.leaderboard.length === 0 ? <Txt variant="muted">{t("games.comp.noStandings")}</Txt> : d.data.leaderboard.slice(0, 20).map((r) => r.user && (
            <Row key={r.user.id} gap={1.25}>
              <Txt variant="bold" style={{ width: 36, color: r.rank <= 3 ? C.gold : C.muted }}>#{fmtNum(r.rank, locale)}</Txt>
              <Avatar uri={r.user.avatarUrl} name={r.user.displayName} size={32} />
              <Txt numberOfLines={1} style={{ flex: 1 }}>{r.user.displayName}</Txt>
              <Txt variant="bold">{fmtNum(r.score, locale)}</Txt>
            </Row>
          ))}
        </>
      )}
    </Sheet>
  );
}
