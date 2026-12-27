import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AppState, Linking, View } from "react-native";
import { awaitsPayment, customerCanCancel, endpoints as E, StoreApiError, type ShopperOrder } from "@whsto/store-api";
import { isGone } from "@whsto/store-shared";
import { PushCard } from "../../components/push";
import { RateOrder } from "../../components/reviews";
import { Gate, OrderBody, OrderTag, Report } from "../../components/shop";
import { Btn, Card, Empty, ErrorNote, H, LinkTxt, Load, Note, Row, Screen, Txt, useToast } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useCart } from "../../lib/cart";
import { confirm } from "../../lib/confirm";
import { useAction, useLoad } from "../../lib/hooks";
import { useT } from "../../lib/i18n";

export default function OrderPage() { const { t } = useT(), { me } = useAuth(), { guest, keys } = useCart(); return me || guest ? <Inner key={me ? `${me.id}${keys.length}` : "guest"} /> : <Screen title={t("order.one")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { id } = useLocalSearchParams<{ id: string }>(), { t } = useT(), { guest, guestOrders } = useCart();
  // بلا حساب: الطلب يُفتح بمفتاحه المحفوظ على هذا الهاتف
  const l = useLoad(id, async (): Promise<{ order: ShopperOrder & { key?: string } }> => { if (!guest) return store.call(E.order, { params: { id } }); const order = (await guestOrders()).find((o) => o.id === id); if (!order) throw new StoreApiError(404, "order_not_found", ""); return { order }; }, true);
  return <Screen page title={l.data ? `${t("order.one")} ${l.data.order.number}` : t("order.one")} of={l}>{isGone(l.error) ? <Empty text={t("order.gone")} action={t("order.mine")} onAction={() => router.dismissTo("/orders")} /> : <Load of={l}>{(d) => <View_ o={d.order} set={(order) => l.set({ order: { ...order, key: d.order.key } })} reload={l.reload} />}</Load>}</Screen>;
}
function View_({ o, set, reload }: { o: ShopperOrder & { key?: string }; set(o: ShopperOrder): void; reload(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), params = { id: o.id }, stale = async (e: unknown): Promise<never> => { if (e instanceof StoreApiError && e.code === "order_status_changed") await reload(); throw e; };
  const cancel = useAction(async () => { if (!await confirm(t("order.cancel_ask"), t("order.cancel"), t("c.back"))) return; set((await (o.key ? store.call(E.guestCancel, { params, body: { key: o.key } }) : store.call(E.cancelOrder, { params })).catch(stale)).order); toast(t("order.cancelled")); });
  const got = useAction(async () => { set((await (o.key ? store.call(E.guestReceive, { params, body: { key: o.key } }) : store.call(E.receiveOrder, { params })).catch(stale)).order); toast(t("order.received_done")); });
  return <><Card style={{ gap: 6 }}><OrderTag o={o} />{!awaitsPayment(o) && <Txt>{t(`order.say.${o.status}`, { store: o.store.name })}</Txt>}</Card>{awaitsPayment(o) && <Pay o={o} set={set} />}{o.status === "cancelled" && o.paymentStatus === "paid" && <Note>{t("pay.refund_wait")}</Note>}<ErrorNote error={cancel.error ?? got.error} />
    {o.status === "shipped" && <Btn kind="main" title={t("order.received")} busy={got.busy} onPress={() => void got.run()} />}{customerCanCancel(o.status) && <Btn kind="risk" title={t("order.cancel")} busy={cancel.busy} onPress={() => void cancel.run()} />}
    {!o.key && ["placed", "confirmed", "shipped"].includes(o.status) && <PushCard ask />}
    {o.status === "delivered" && (o.key ? <Note><Txt>{t("review.guest")}</Txt><Btn title={t("auth.register")} onPress={() => router.push({ pathname: "/register", params: { next: `/orders/${o.id}` } })} /></Note> : <RateOrder o={o} reload={reload} />)}
    <Card><OrderBody o={o} open={(i) => router.push(`/p/${i.productId}`)} /><View><H size={18}>{t("order.seller")}</H>{o.slug ? <LinkTxt onPress={() => router.push(`/s/${o.slug}`)}>{o.store.name}</LinkTxt> : <Txt>{o.store.name}</Txt>}
      <Row style={{ gap: 24 }}>{o.contact.phone && <LinkTxt onPress={() => void Linking.openURL(`tel:${o.contact.phone}`)}>{`\u2066${o.contact.phone}\u2069`}</LinkTxt>}{o.contact.email && <LinkTxt onPress={() => void Linking.openURL(`mailto:${o.contact.email}`)}>{o.contact.email}</LinkTxt>}</Row></View>{!o.key && <Report label={t("report.order")} storeId={o.store.id} orderId={o.id} />}</Card></>;
}
/** تُفتح صفحة الدفع في المتصفح، ويُسأل عن الدفعة كلما عاد الزبون إلى التطبيق */
function Pay({ o, set }: { o: ShopperOrder; set(o: ShopperOrder): void }) {
  const { t, lang } = useT(), toast = useToast(), [asked, setAsked] = useState(false), params = { id: o.id };
  const ask = async () => { const { order } = await store.call(E.checkPayment, { params }); if (order.paymentStatus === "paid") toast(t("pay.done")); setAsked(true); set(order); };
  const go = useAction(async () => { const { url } = await store.call(E.payOrder, { params, body: { locale: lang } }); if (url) await Linking.openURL(url); else await ask(); }), check = useAction(ask), run = useRef(check.run);
  useEffect(() => { run.current = check.run; });
  useEffect(() => { const s = AppState.addEventListener("change", (x) => { if (x === "active") void run.current(); }); return () => s.remove(); }, []);
  return <View style={{ gap: 10 }}><Note>{t(asked ? "pay.not_yet" : "pay.waiting")}</Note><ErrorNote error={go.error ?? check.error} /><Btn kind="main" title={t("pay.now")} busy={go.busy} onPress={() => void go.run()} /><Btn title={t("pay.recheck")} busy={check.busy} onPress={() => void check.run()} /></View>;
}
