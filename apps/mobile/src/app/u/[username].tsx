import { router, useLocalSearchParams } from "expo-router";
import { IconButton, Screen } from "../../components/ui";
import { ProfileView } from "../../components/Profile";
import { useI18n } from "../../lib/i18n";

export default function UserProfile() {
  const { username } = useLocalSearchParams<{ username: string }>();
  const { t } = useI18n();
  // زر الرجوع فوق الغلاف بدل شريط عنوان منفصل
  return (
    <Screen glowTop={false}>
      <ProfileView username={String(username)} header={<IconButton name="arrow" filled label={t("common.back")} onPress={() => router.back()} />} />
    </Screen>
  );
}
