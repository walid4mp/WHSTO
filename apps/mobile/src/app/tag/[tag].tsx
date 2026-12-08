import { router, useLocalSearchParams } from "expo-router";
import { Feed } from "../../components/Feed";
import { Header, Screen } from "../../components/ui";
import { useI18n } from "../../lib/i18n";

/** منشورات وسم معيّن (نفس صفحة /tag/:tag في الويب) */
export default function TagScreen() {
  const { t } = useI18n();
  const { tag = "" } = useLocalSearchParams<{ tag: string }>();
  return (
    <Screen>
      <Header title={`#${tag}`} onBack={() => router.back()} />
      <Feed key={tag} path={`/hashtags/${encodeURIComponent(tag)}/posts`} emptyTitle={t("common.empty")} />
    </Screen>
  );
}
