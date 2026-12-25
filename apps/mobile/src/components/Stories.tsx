import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { C, G, S } from "../lib/theme";
import { Avatar, Skeleton, Txt } from "./ui";
import { Icon } from "./Icon";
import { Appear, Pressy } from "./motion";
import { getSocket } from "../lib/realtime";
import { onStoryStatusChange } from "../lib/avatarStatus";

import type { StoryGroup } from "./stories/model";
export type { StoryGroup };

/** آخر نسخة من شريط القصص — يقرؤها العارض حتى ينتقل بين الحسابات بنفس الترتيب */
let cache: StoryGroup[] = [];
export const storyCache = {
  get: () => cache,
  /** تعليم قصة كمشاهدة (نسخة جديدة من البيانات بدل التعديل في المكان) */
  markSeen(storyId: string) {
    cache = cache.map((g) => (g.stories.some((s) => s.id === storyId) ? { ...g, stories: g.stories.map((s) => (s.id === storyId ? { ...s, seen: true } : s)), hasUnseen: g.stories.some((s) => s.id !== storyId && !s.seen) } : g));
    return cache;
  },
  remove(storyId: string) {
    cache = cache.map((g) => ({ ...g, stories: g.stories.filter((s) => s.id !== storyId) })).filter((g) => g.stories.length);
    return cache;
  },
};
export async function fetchStories() {
  const r = await api<{ items: StoryGroup[] }>("/stories/feed");
  cache = r.items;
  return r.items;
}

/** شريط القصص أعلى الرئيسية: "قصتك" أولاً ثم الحسابات غير المشاهدة */
export function StoriesRow() {
  const { t, rtl } = useI18n();
  const { user } = useAuth();
  const [groups, setGroups] = useState<StoryGroup[] | null>(null);
  const load = useCallback(() => { fetchStories().then(setGroups).catch(() => setGroups((g) => g ?? [])); }, []);
  // يُحمَّل عند ظهور الشاشة، ويتحدّث عند العودة من العارض أو بعد نشر قصة
  useFocusEffect(load);
  // قصة جديدة أو مشاهدة أو انتهاء: إعادة جلب الشريط فوراً (مجمّعة) دون انتظار العودة إلى الشاشة
  useEffect(() => {
    let tm: ReturnType<typeof setTimeout> | null = null;
    const again = () => { if (tm) clearTimeout(tm); tm = setTimeout(load, 400); };
    const s = getSocket();
    s?.on("stories:changed", again);
    const off = onStoryStatusChange(again);
    return () => { s?.off("stories:changed", again); off(); if (tm) clearTimeout(tm); };
  }, [load]);
  const mine = groups?.find((g) => g.isSelf);
  const others = groups?.filter((g) => !g.isSelf) ?? [];
  // فقاعات القصص تظهر بتكبير متتابع وحلقة غير المشاهدة تدور دورة واحدة (انظر Avatar)
  const bubble = (key: string, label: string, onPress: () => void, avatar: ReactNode, index = 0, testID?: string) => (
    <Appear key={key} index={index} kind="zoom">
      <Pressy onPress={onPress} accessibilityRole="button" accessibilityLabel={label} scaleTo={0.92} style={{ alignItems: "center", width: 74, gap: 6 }} testID={testID}>
        {avatar}
        <Txt variant="faint" numberOfLines={1} style={{ color: C.text, maxWidth: 72 }}>{label}</Txt>
      </Pressy>
    </Appear>
  );
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ direction: rtl ? "rtl" : "ltr", flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: S(1.5), paddingVertical: S(1), gap: S(0.5) }}>
      {bubble("me", t("stories.yours"), () => (mine ? router.push(`/story/${mine.author.id}`) : router.push("/story-new")), (
        <View>
          <Avatar uri={user?.avatarUrl} name={user?.displayName} size={64} ring={mine ? "vip" : undefined} />
          <Pressable onPress={() => router.push("/story-new")} accessibilityRole="button" accessibilityLabel={t("stories.add")} hitSlop={8} style={{ position: "absolute", bottom: -2, end: -2 }}>
            <LinearGradient colors={G.primary} style={{ width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: C.bg }}>
              <Icon name="plus" size={14} color="#fff" />
            </LinearGradient>
          </Pressable>
        </View>
      ))}
      {groups === null
        ? [0, 1, 2, 3].map((i) => <View key={i} style={{ alignItems: "center", width: 74, gap: 6 }}><Skeleton width={64} height={64} radius={32} /><Skeleton width={48} height={10} /></View>)
        : others.map((g, i) => bubble(g.author.id, g.author.displayName, () => router.push(`/story/${g.author.id}`), <Avatar uri={g.author.avatarUrl} name={g.author.displayName} size={70} userId={g.author.id} open={false} status={{ story: { total: g.stories.length, unseen: g.stories.filter((x) => !x.seen).length } }} />, i + 1, "story-user"))}
      {/* أرشيف القصص والأصدقاء المقرّبون في آخر الشريط */}
      {groups !== null && bubble("archive", t("stories.openArchive"), () => router.push("/stories/archive"), (
        <View style={{ width: 64, height: 64, borderRadius: 32, borderWidth: 2, borderStyle: "dashed", borderColor: C.border, alignItems: "center", justifyContent: "center" }}><Icon name="clock" size={24} color={C.muted} /></View>
      ), others.length + 1)}
    </ScrollView>
  );
}
