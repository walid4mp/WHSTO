import { useEffect, useState } from "react";
import { View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { api } from "../../lib/api";
import { Loading, useToast } from "../../components/ui";
import { fetchStories, storyCache } from "../../components/Stories";
import { StoryViewer } from "../../components/stories/StoryViewer";
import { viewerStore } from "../../components/stories/viewerStore";
import type { StoryGroup } from "../../components/stories/model";

/**
 * عارض القصص بملء الشاشة.
 * /story/<معرّف المستخدم>: قصص الشريط بالترتيب نفسه، و/story/view: مجموعة مفتوحة من الأبرز أو الأرشيف أو المحادثة.
 */
export default function StoryScreen() {
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const { t } = useI18n();
  const toast = useToast();
  const [pending] = useState(() => (userId === "view" ? viewerStore.take() : null));
  const [groups, setGroups] = useState<StoryGroup[] | null>(() => (pending ? null : storyCache.get().length ? (storyCache.get() as StoryGroup[]) : null));

  useEffect(() => {
    if (userId === "view") { if (!pending) router.back(); return; }
    if (!groups) fetchStories().then((g) => setGroups(g as StoryGroup[])).catch((e) => { toast(errorText(e, t)); router.back(); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (pending) viewerStore.clear(); }, [pending]);

  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const start = groups ? groups.findIndex((g) => g.author.id === userId) : -1;
  // صاحب القصة خارج شريطي (فُتح من صورته في تعليق أو بحث أو إشعار): نجلب قصصه وحده بقواعد الرؤية نفسها
  const [single, setSingle] = useState<StoryGroup | null | undefined>(undefined);
  useEffect(() => {
    if (pending || !groups || start >= 0 || single !== undefined) return;
    api<{ group: StoryGroup | null }>(`/users/${userId}/stories`).then((r) => setSingle(r.group)).catch(() => setSingle(null));
  }, [groups, start]); // eslint-disable-line react-hooks/exhaustive-deps
  // الحساب لم تعد له قصص (انتهت أو حُذفت): نغلق برسالة بدل شاشة فارغة
  useEffect(() => { if (!pending && groups && start < 0 && single === null) { toast(t("stories.expired")); close(); } }, [groups, start, single]); // eslint-disable-line react-hooks/exhaustive-deps
  if (pending) return <StoryViewer groups={pending.groups} start={pending.start} startStory={pending.startStory} onChanged={pending.onChanged} onClose={close} />;
  if (!groups) return <View style={{ flex: 1, backgroundColor: "#000" }}><Loading /></View>;
  if (start < 0 && single) return <StoryViewer groups={[single]} start={0} onClose={close} onSeen={(id) => storyCache.markSeen(id)} />;
  if (start < 0) return <View style={{ flex: 1, backgroundColor: "#000" }}><Loading /></View>;
  return <StoryViewer groups={groups} start={start} onClose={close} onSeen={(id) => storyCache.markSeen(id)} onChanged={() => { void fetchStories().catch(() => {}); }} />;
}
