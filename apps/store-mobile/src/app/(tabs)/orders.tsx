import { router } from "expo-router";
import { View } from "react-native";
import { endpoints as E } from "@whsto/store-api";
import { Gate, OrderRow } from "../../components/shop";
import { Btn, Card, Empty, Icon, Load, More, Note, Screen, Txt } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useCart } from "../../lib/cart";
import { useLoad, usePages } from "../../lib/hooks";
import { useT } from "../../lib/i18n";

export default function Orders() { const { t } = useT(), { me } = useAuth(), { guest, keys } = useCart(); return me ? <Inner key={`${me.id}${keys.length}`} /> : guest ? <Guest /> : <Screen back={false} title={t("order.mine")}><Gate>{null}</Gate></Screen>; }
function None({ login }: { login?: boolean }) { const { t } = useT(); return <View style={{ alignItems: "center", paddingTop: 48 }}><Icon name="box" size={56} color="#a99cc4" /><Empty text={t("order.none")} action={t("c.go_market")} onAction={() => router.navigate("/")} />{login && <Btn title={t("auth.login")} onPress={() => router.push({ pathname: "/login", params: { next: "/orders" } })} />}</View>; }
function Inner() {
  const { t } = useT(), l = usePages("orders", (cursor) => store.call(E.orders, { query: { cursor } }), true);
  return <Screen page back={false} title={t("order.mine")} of={l}><Load of={l}>{(d) => d.items.length ? <Card style={{ paddingVertical: 0, gap: 0 }}>{d.items.map((o) => <OrderRow key={o.id} o={o} name={o.store.name} onPress={() => router.push(`/orders/${o.id}`)} />)}</Card> : <None />}</Load><More of={l} /></Screen>;
}
function Guest() {
  const { t } = useT(), { guestOrders, keys } = useCart(), l = useLoad(`g${keys.length}`, guestOrders, true);
  return <Screen page back={false} title={t("order.mine")} of={l}><Load of={l}>{(d) => d.length ? <><Card style={{ paddingVertical: 0, gap: 0 }}>{d.map((o) => <OrderRow key={o.id} o={o} name={o.store.name} onPress={() => router.push(`/orders/${o.id}`)} />)}</Card><Note><Txt>{t("guest.keep")}</Txt><Btn title={t("auth.register")} onPress={() => router.push({ pathname: "/register", params: { next: "/orders" } })} /></Note></> : <None login />}</Load></Screen>;
}
