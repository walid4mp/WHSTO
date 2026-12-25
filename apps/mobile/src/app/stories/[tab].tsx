import { useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import { useAsync } from "../../lib/useAsync";
import { C, FONT, R, S } from "../../lib/theme";
import { Avatar, Button, Empty, ErrorState, Header, IconButton, Row, Screen, Skeleton, Tabs, Txt, Verified, useToast } from "../../components/ui";
import { StoryThumb } from "../../components/stories/Highlights";
import { PeoplePicker } from "../../components/stories/Privacy";
import { viewerStore } from "../../components/stories/viewerStore";
import type { StoryData, UserLite } from "../../components/stories/model";

type Tab = "archive" | "close-friends";

/** أرشيف القصص (لصاحبها فقط) وقائمة الأصدقاء المقرّبين */
export default function StoriesScreen() {
  const { t } = useI18n();
  const { tab: raw } = useLocalSearchParams<{ tab: string }>();
  const tab: Tab = raw === "close-friends" ? "close-friends" : "archive";
  return (
    <Screen>
      <Header title={tab === "close-friends" ? t("stories.closeFriends") : t("stories.archive")} onBack={() => router.back()} />
      <View style={{ paddingHorizontal: S(2), paddingBottom: S(1) }}>
        <Tabs value={tab} onChange={(v) => router.setParams({ tab: v })} items={[{ key: "archive", label: t("stories.archive"), icon: "clock" }, { key: "close-friends", label: t("stories.closeFriends"), icon: "star" }]} />
      </View>
      {tab === "close-friends" ? <CloseFriends /> : <Archive />}
    </Screen>
  );
}

function Archive() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const { width } = useWindowDimensions();
  const s = useAsync(() => api<{ items: StoryData[] }>("/me/stories/archive"), []);
  const [now] = useState(() => Date.now());
  const cell = Math.floor((width - S(2) * 2 - S(1) * 2) / 3);
  const open = (i: number) => {
    if (!user || !s.data) return;
    viewerStore.open({ groups: [{ author: { id: user.id, username: user.username, displayName: user.displayName, avatarUrl: user.avatarUrl ?? null, verifiedType: user.verifiedType }, stories: s.data.items, isSelf: true }], start: 0, startStory: i, onChanged: s.reload });
  };
  return (
    <ScrollView contentContainerStyle={{ padding: S(2), gap: S(1.5) }}>
      <Txt variant="muted">{t("stories.archiveSub")}</Txt>
      {s.error && !s.data ? <ErrorState error={s.error} onRetry={s.reload} /> : !s.data ? (
        <Row gap={1} style={{ flexWrap: "wrap" }}>{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} width={cell} height={(cell * 16) / 9} radius={10} />)}</Row>
      ) : !s.data.items.length ? <Empty icon="clock" title={t("stories.archiveEmpty")} /> : (
        <Row gap={1} style={{ flexWrap: "wrap" }} testID="archive-grid">
          {s.data.items.map((x, i) => {
            const live = !!x.expiresAt && new Date(x.expiresAt).getTime() > now;
            return (
              <Pressable key={x.id} onPress={() => open(i)} accessibilityRole="button" testID="archive-item">
                <StoryThumb story={x} size={cell} />
                <View style={{ position: "absolute", top: 6, start: 6, paddingHorizontal: 6, paddingVertical: 2, borderRadius: R.pill, backgroundColor: live ? C.gold : "rgba(0,0,0,0.55)" }}>
                  <Txt style={{ fontSize: 10, lineHeight: 14, fontFamily: FONT.bold, color: live ? "#2A1A00" : "#fff" }}>{live ? t("stories.activeTag") : t("stories.expiredTag")}</Txt>
                </View>
                {x.createdAt && <Txt style={{ position: "absolute", bottom: 6, start: 6, end: 6, fontSize: 11, lineHeight: 14, color: "#fff", textShadowColor: "#000", textShadowRadius: 4 }} numberOfLines={1}>{new Date(x.createdAt).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}</Txt>}
              </Pressable>
            );
          })}
        </Row>
      )}
    </ScrollView>
  );
}

function CloseFriends() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: UserLite[] }>("/me/close-friends"), []);
  const [adding, setAdding] = useState(false);
  const items = s.data?.items ?? [];
  const remove = async (u: UserLite) => {
    try { await api(`/me/close-friends/${u.id}`, { method: "DELETE" }); s.setData({ items: items.filter((x) => x.id !== u.id) }); toast(t("stories.removed")); } catch (e) { toast(errorText(e, t)); }
  };
  const apply = async (picked: UserLite[]) => {
    const now = new Set(items.map((x) => x.id)), next = new Set(picked.map((x) => x.id));
    try {
      for (const u of picked) if (!now.has(u.id)) await api(`/me/close-friends/${u.id}`, { method: "PUT" });
      for (const u of items) if (!next.has(u.id)) await api(`/me/close-friends/${u.id}`, { method: "DELETE" });
      s.setData({ items: picked });
      toast(t("stories.saved"));
    } catch (e) { toast(errorText(e, t)); void s.reload(); }
  };
  return (
    <ScrollView contentContainerStyle={{ padding: S(2), gap: S(1.5) }}>
      <Txt variant="muted">{t("stories.closeFriendsSub")}</Txt>
      <Button icon="plus" title={t("stories.addPeople")} onPress={() => setAdding(true)} testID="cf-add" />
      {s.error && !s.data ? <ErrorState error={s.error} onRetry={s.reload} /> : !s.data ? null : items.length ? (
        <View style={{ gap: S(1) }} testID="cf-list">
          {items.map((u) => (
            <Row key={u.id} gap={1.5} style={{ padding: S(1.25), borderRadius: R.md, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border }}>
              <Avatar uri={u.avatarUrl} name={u.displayName} size={40} userId={u.id} open={false} />
              <View style={{ flex: 1, minWidth: 0 }}><Row gap={0.5}><Txt variant="bold" numberOfLines={1}>{u.displayName}</Txt><Verified type={u.verifiedType} size={14} /></Row><Txt variant="faint">@{u.username}</Txt></View>
              <IconButton name="x" label={`${t("common.delete")} ${u.displayName}`} onPress={() => remove(u)} />
            </Row>
          ))}
        </View>
      ) : <Empty icon="star" title={t("stories.noCloseFriends")} />}
      {adding && <PeoplePicker title={t("stories.manageCloseFriends")} initial={items.map((x) => x.id)} onDone={apply} onClose={() => setAdding(false)} />}
    </ScrollView>
  );
}
