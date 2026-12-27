import { Screen, Loading } from "../../components/ui";
import { ProfileView } from "../../components/Profile";
import { useAuth } from "../../lib/auth";

export default function MyProfile() {
  const { user } = useAuth();
  return <Screen glowTop={false}>{user ? <ProfileView username={user.username} tabRoute="profile" /> : <Loading />}</Screen>;
}
