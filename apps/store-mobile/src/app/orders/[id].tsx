import { router, useLocalSearchParams } from "expo-router";
import { Linking, View } from "react-native";
import { customerCanCancel, endpoints as E, StoreApiError, type ShopperOrder } from "@whsto/store-api";
import { isGone } from "@whsto/store-shared";
import { Gate, OrderBody, Report, StatusTag } from "../../components/shop";
import { Btn, Empty, ErrorNote, H, LinkTxt, Load, Row, Screen, Txt, useToast } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { confirm } from "../../lib/confirm";
import { useAction, useLoad } from "../../lib/hooks";
import { useT } from "../../lib/i18n";

export default function OrderPage() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen title={t("order.one")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { id } = useLocalSearchParams<{ id: string }>(), { t } = useT(), l = useLoad(id, () => store.call(E.order, { params: { id } }), true);
  return <Screen title={l.data ? `${t("order.one")} ${l.data.order.number}` : t("order.one")} of={l}>{isGone(l.error) ? <Empty text={t("order.gone")} action={t("order.mine")} onAction={() => router.dismissTo("/orders")} /> : <Load of={l}>{(d) => <View_ o={d.order} set={(order) => l.set({ order })} reload={l.reload} />}</Load>}</Screen>;
}
function View_({ o, set, reload }: { o: ShopperOrder; set(o: ShopperOrder): void; reload(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), params = { id: o.id }, stale = async (e: unknown): Promise<never> => { if (e instanceof StoreApiError && e.code === "order_status_changed") await reload(); throw e; };
  const cancel = useAction(async () => { if (!await confirm(t("order.cancel_ask"), t("order.cancel"), t("c.back"))) return; set((await store.call(E.cancelOrder, { params }).catch(stale)).order); toast(t("order.cancelled")); });
  const got = useAction(async () => { set((await store.call(E.receiveOrder, { params }).catch(stale)).order); toast(t("order.received_done")); });
  return <><View style={{ gap: 6 }}><StatusTag s={o.status} /><Txt>{t(`order.say.${o.status}`, { store: o.store.name })}</Txt></View><ErrorNote error={cancel.error ?? got.error} />
    {o.status === "shipped" && <Btn kind="main" title={t("order.received")} busy={got.busy} onPress={() => void got.run()} />}{customerCanCancel(o.status) && <Btn kind="risk" title={t("order.cancel")} busy={cancel.busy} onPress={() => void cancel.run()} />}
    <OrderBody o={o} open={(i) => router.push(`/p/${i.productId}`)} /><View><H size={18}>{t("order.seller")}</H>{o.slug ? <LinkTxt onPress={() => router.push(`/s/${o.slug}`)}>{o.store.name}</LinkTxt> : <Txt>{o.store.name}</Txt>}
      <Row style={{ gap: 24 }}>{o.contact.phone && <LinkTxt onPress={() => void Linking.openURL(`tel:${o.contact.phone}`)}>{`\u2066${o.contact.phone}\u2069`}</LinkTxt>}{o.contact.email && <LinkTxt onPress={() => void Linking.openURL(`mailto:${o.contact.email}`)}>{o.contact.email}</LinkTxt>}</Row></View><Report label={t("report.order")} storeId={o.store.id} orderId={o.id} /></>;
}
