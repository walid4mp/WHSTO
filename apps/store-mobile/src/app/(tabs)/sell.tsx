import { router } from "expo-router";
import { View } from "react-native";
import { endpoints as E } from "@whsto/store-api";
import { Gate } from "../../components/shop";
import { Shopfront } from "../../components/Shopfront";
import { Btn, Empty, Load, Screen } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useLoad } from "../../lib/hooks";
import { useT } from "../../lib/i18n";

export default function Sell() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen back={false} title={t("sell.title")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { t } = useT(), l = useLoad("mine", () => store.call(E.myStores, {}), true);
  return <Screen back={false} title={t("sell.title")} of={l}><Load of={l}>{(d) => <>{d.items.length ? <View style={{ gap: 28, paddingHorizontal: 12, paddingTop: 4 }}>{d.items.map((s) => <Shopfront key={s.id} store={s} place={`${t(`role.${s.role}`)} (${t(`sell.status.${s.status}`)})`} onPress={() => router.push(`/sell/${s.id}`)} />)}</View> : <Empty text={t("sell.empty")} />}
    <Btn kind={d.items.length ? "plain" : "main"} icon="plus" title={t("sell.new")} onPress={() => router.push("/sell/new")} /></>}</Load></Screen>;
}
