import { Screen, Loading } from "../../components/ui";
import { ProfileView } from "../../components/Profile";
import { useAuth } from "../../lib/auth";

export default function MyProfile() {
  const { user } = useAuth();
  return <Screen>{user ? <ProfileView username={user.username} /> : <Loading />}</Screen>;
}
