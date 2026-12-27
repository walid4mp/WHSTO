import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { fmtDate } from "@whsto/i18n";
import { useAsync } from "../lib/useAsync";
import { Avatar, Button, Card, ErrorState, Header, Loading, Row, Screen, Txt, useToast } from "../components/ui";
import { C, S } from "../lib/theme";

type UCard = { id: string; username: string; displayName: string; avatarUrl: string | null };
type Muted = UCard & { posts: boolean; stories: boolean };
type Hidden = { postId: string; kind: "hidden" | "not_interested"; body: string; author: UCard };
type MyReport = { id: string; targetType: string; reason: string; status: "open" | "actioned" | "dismissed"; createdAt: string };

function useList<T>(path: string) { return useAsync(() => api<{ items: T[] }>(path), [path]); }

/** الأمان والتفاعلات: المقيّدون والمكتومون والمنشورات المخفية وبلاغاتي، مع التراجع لكل عنصر */
export default function SafetyScreen() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const restricted = useList<UCard>("/me/restricted");
  const muted = useList<Muted>("/me/muted");
  const hidden = useList<Hidden>("/me/hidden-posts");
  const reports = useList<MyReport>("/me/reports");
  const run = async (fn: () => Promise<unknown>, reload: () => unknown) => { try { await fn(); await reload(); } catch (e) { toast(errorText(e, t)); } };
  const block = <T,>(title: string, testID: string, s: ReturnType<typeof useList<T>>, row: (x: T) => React.ReactNode) => (
    <Card style={{ gap: S(1) }}>
      <View testID={testID} style={{ gap: S(1) }}>
        <Txt variant="label">{title}</Txt>
        {s.loading && !s.data ? <Loading /> : s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : !s.data?.items.length ? <Txt variant="muted">{t("safety.empty")}</Txt> : s.data.items.map(row)}
      </View>
    </Card>
  );
  const person = (u: UCard, sub: string | null, action: React.ReactNode) => (
    <Row key={u.id} gap={1}><Avatar uri={u.avatarUrl} name={u.displayName} size={36} /><View style={{ flex: 1 }}><Txt numberOfLines={1}>{u.displayName}</Txt><Txt variant="faint">@{u.username}{sub ? ` · ${sub}` : ""}</Txt></View>{action}</Row>
  );
  return (
    <Screen>
      <Header title={t("safety.title")} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: S(2), gap: S(1.5), paddingBottom: S(6) }}>
        <Button kind="secondary" title={t("safety.status.open")} onPress={() => router.push("/account-status")} />
        {block<UCard>(t("safety.lists.restricted"), "restricted-list", restricted, (u) => person(u, null,
          <Button small kind="ghost" title={t("safety.unrestrict", { name: "" }).trim()} onPress={() => run(() => api(`/users/${u.id}/restrict`, { method: "DELETE" }), restricted.reload)} />))}
        {block<Muted>(t("safety.lists.muted"), "muted-list", muted, (u) => person(u, t(`safety.mutedScope.${u.posts && u.stories ? "both" : u.posts ? "posts" : "stories"}`),
          <Button small kind="ghost" title={t("safety.unmute")} onPress={() => run(() => api(`/users/${u.id}/mute`, { method: "PUT", body: { posts: false, stories: false } }), muted.reload)} />))}
        {block<Hidden>(t("safety.lists.hidden"), "hidden-list", hidden, (h) => (
          <Row key={h.postId} gap={1}>
            <View style={{ flex: 1 }}><Txt variant="faint">{t(`safety.hiddenKind.${h.kind}`)} · @{h.author.username}</Txt><Txt numberOfLines={2}>{h.body || "…"}</Txt></View>
            <Button small kind="ghost" title={t("safety.unhide")} onPress={() => run(() => api(`/posts/${h.postId}/${h.kind === "hidden" ? "hide" : "not-interested"}`, { method: "DELETE" }), hidden.reload)} />
          </Row>))}
        {block<MyReport>(t("safety.lists.reports"), "my-reports", reports, (r) => (
          <Row key={r.id} gap={1}>
            <Txt style={{ flex: 1 }} numberOfLines={2}>{t(`safety.target.${r.targetType}`)} · {t(`report.reasons.${r.reason}`)} · <Txt variant="faint">{fmtDate(r.createdAt, locale)}</Txt></Txt>
            <Txt variant="small" style={{ color: r.status === "actioned" ? C.success : C.muted }}>{t(`safety.reportStatus.${r.status}`)}</Txt>
          </Row>))}
      </ScrollView>
    </Screen>
  );
}
