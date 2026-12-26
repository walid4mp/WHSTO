import { router } from "expo-router";
import { View } from "react-native";
import { endpoints as E } from "@whsto/store-api";
import { ChatRow } from "../../components/chat";
import { Gate } from "../../components/shop";
import { Empty, Load, More, Screen } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { usePages } from "../../lib/hooks";
import { useT } from "../../lib/i18n";
import { useFresh } from "../../lib/live";

export default function Chats() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen title={t("chat.title")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { t } = useT(), l = usePages("chats", (cursor) => store.call(E.chats, { query: { cursor } }), true); useFresh(l.reload);
  return <Screen title={t("chat.title")} of={l}><Load of={l}>{(d) => d.items.length ? <View>{d.items.map((c) => <ChatRow key={c.id} chat={c} me="customer" onPress={() => router.push(`/chats/${c.store.id}`)} />)}</View> : <Empty text={t("chat.none")} />}</Load><More of={l} /></Screen>;
}
