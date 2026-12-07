import { router } from "expo-router";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { Header, Screen, useToast } from "../components/ui";
import { UserSearch, type UserLite } from "../components/UserSearch";

export default function NewChat() {
  const { t } = useI18n();
  const toast = useToast();
  const start = async (u: UserLite) => {
    try { const r = await api<{ conversation: { id: string } }>("/conversations", { body: { type: "direct", userIds: [u.id] } }); router.replace(`/chat/${r.conversation.id}`); }
    catch (e) { toast(errorText(e, t)); }
  };
  return (
    <Screen>
      <Header title={t("messages.newChat")} onBack={() => router.back()} />
      <UserSearch onPick={start} placeholder={t("messages.findUser")} />
    </Screen>
  );
}
