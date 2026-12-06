import { router, useLocalSearchParams } from "expo-router";
import { Header, Screen } from "../../components/ui";
import { ProfileView } from "../../components/Profile";

export default function UserProfile() {
  const { username } = useLocalSearchParams<{ username: string }>();
  return (
    <Screen>
      <Header title={`@${username}`} onBack={() => router.back()} />
      <ProfileView username={String(username)} />
    </Screen>
  );
}
