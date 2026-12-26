import { router } from "expo-router";
import { View } from "react-native";
import { endpoints as E } from "@whsto/store-api";
import { Gate, OrderRow } from "../../components/shop";
import { Empty, Load, More, Screen } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { usePages } from "../../lib/hooks";
import { useT } from "../../lib/i18n";

export default function Orders() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen back={false} title={t("order.mine")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { t } = useT(), l = usePages("orders", (cursor) => store.call(E.orders, { query: { cursor } }), true);
  return <Screen back={false} title={t("order.mine")} of={l}><Load of={l}>{(d) => d.items.length ? <View>{d.items.map((o) => <OrderRow key={o.id} o={o} name={o.store.name} onPress={() => router.push(`/orders/${o.id}`)} />)}</View> : <Empty text={t("order.none")} action={t("c.go_market")} onAction={() => router.push("/")} />}</Load><More of={l} /></Screen>;
}
