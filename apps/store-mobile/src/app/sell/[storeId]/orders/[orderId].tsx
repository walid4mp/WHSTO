import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { awaitsPayment, can, endpoints as E, formatMoney, moneyStep, nextSteps, StoreApiError, type MerchantStore, type Order, type OrderStatus } from "@whsto/store-api";
import { CARRIERS, isGone } from "@whsto/store-shared";
import { Parcel } from "../../../../components/parcel";
import { Gate, OrderBody, OrderTag } from "../../../../components/shop";
import { Btn, Check, Empty, ErrorNote, Field, Load, Note, Row, Screen, Sheet, Txt, useToast } from "../../../../components/ui";
import { store } from "../../../../lib/api";
import { useAuth } from "../../../../lib/auth";
import { confirm } from "../../../../lib/confirm";
import { useAction, useLoad } from "../../../../lib/hooks";
import { useT } from "../../../../lib/i18n";
import { useC } from "../../../../lib/theme";

type Next = Exclude<OrderStatus, "placed">;
type Extra = { note?: string; tracking?: { carrier: string; number: string; url: string | null }; restock?: boolean };
export default function SellerOrder() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen title={t("order.one")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const params = useLocalSearchParams<{ storeId: string; orderId: string }>(), { storeId, orderId } = params, { t } = useT();
  const l = useLoad(orderId, async () => { const [a, b] = await Promise.all([store.call(E.merchantStore, { params: { storeId } }), store.call(E.merchantOrder, { params: { storeId, orderId } })]); return { s: a.store, o: b.order }; }, true);
  return <Screen title={l.data ? `${t("order.one")} ${l.data.o.number}` : t("order.one")} of={l}>{isGone(l.error) ? <Empty text={t("order.gone")} /> : <Load of={l}>{(d) => <View_ s={d.s} o={d.o} set={(o) => l.set({ ...d, o })} reload={l.reload} />}</Load>}</Screen>;
}
function View_({ s, o, set, reload }: { s: MerchantStore; o: Order; set(o: Order): void; reload(): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), params = { storeId: s.id, orderId: o.id }, [ask, setAsk] = useState<Next>();
  const move = useAction(async (status: Next, x: Extra = {}) => {
    try { set((await store.call(E.moveOrder, { params, body: { status, ...x } })).order); setAsk(undefined); toast(t("so.moved", { status: t(`order.status.${status}`) })); }
    catch (e) { if (e instanceof StoreApiError && e.code === "order_status_changed") { setAsk(undefined); await reload(); } throw e; } // غيّره الزبون أو زميل
  });
  const pay = useAction(async (status: "paid" | "refunded") => { if (!await confirm(t(status === "paid" ? "so.paid_ask" : "so.refunded_ask", { total: formatMoney(o.total, lang) }), t(`so.do.${status}`), t("c.back"))) return; set((await store.call(E.recordPayment, { params, body: { status } })).order); toast(t(`order.event.${status}`)); });
  const money = moneyStep(o), write = can(s.role, "orders.write");
  return <><OrderTag o={o} />{awaitsPayment(o) && <Note>{t("so.await_pay")}</Note>}{money === "refunded" && o.paymentMethod === "online" && <Note>{t("so.refund_online")}</Note>}<Parcel s={s} o={o} set={set} reload={reload} write={write} />{!ask && <ErrorNote error={move.error ?? pay.error} />}{write && <View style={{ gap: 10 }}>{money && <Btn kind="main" title={t(`so.do.${money}`)} busy={pay.busy} onPress={() => void pay.run(money)} />}
      {nextSteps(o).map((n, i) => <Btn key={n} kind={n === "cancelled" || n === "returned" ? "risk" : i === 0 && !money ? "main" : "plain"} title={t(`so.do.${n as Next}`)} busy={move.busy} onPress={() => (n === "confirmed" || n === "delivered" ? void move.run(n) : setAsk(n as Next))} />)}</View>}
    <OrderBody seller o={o} open={(i) => router.push(`/sell/${s.id}/products/${i.productId}`)} />{ask && <Ask to={ask} busy={move.busy} error={move.error} close={() => { setAsk(undefined); move.setError(undefined); }} go={(x) => void move.run(ask, x)} />}</>;
}
function Ask({ to, busy, error, close, go }: { to: Next; busy: boolean; error: unknown; close(): void; go(x: Extra): void }) {
  const { t } = useT(), c = useC(), [note, setNote] = useState(""), [restock, setRestock] = useState(true), [k, setK] = useState({ carrier: "", number: "", url: "" }), url = k.url.trim(), track = !!(k.carrier.trim() || k.number.trim() || url), cancel = to === "cancelled";
  const on = (n: keyof typeof k) => ({ value: k[n], onChangeText: (v: string) => setK((p) => ({ ...p, [n]: v })) }), ok = cancel ? !!note.trim() : to !== "shipped" || !track || (!!k.carrier.trim() && !!k.number.trim() && (!url || /^https:\/\/\S+$/.test(url)));
  return <Sheet title={t(`so.do.${to}`)} close={close}>{to === "shipped" && <><Txt dim>{t("so.track_lead")}</Txt><Field label={t("so.carrier")} optional={!track} maxLength={60} {...on("carrier")} />{!k.carrier.trim() && <Row style={{ gap: 6 }}>{CARRIERS.map((x) => <Pressable key={x} accessibilityRole="button" onPress={() => setK((p) => ({ ...p, carrier: x }))} style={{ minHeight: 36, justifyContent: "center", paddingHorizontal: 12, borderWidth: 1.5, borderColor: c.line, borderRadius: 18 }}><Txt size={14}>{x}</Txt></Pressable>)}</Row>}<Field label={t("so.track_no")} optional={!track} ltr autoCapitalize="characters" maxLength={80} {...on("number")} /><Field label={t("so.track_url")} optional ltr keyboardType="url" autoCapitalize="none" placeholder="https://" maxLength={500} {...on("url")} /></>}
    <Field label={t(cancel ? "so.cancel_reason" : "stock.note")} hint={t("so.buyer_sees")} optional={!cancel} multiline maxLength={500} value={note} onChangeText={setNote} />{to === "returned" && <Check label={t("so.restock")} checked={restock} onChange={setRestock} />}<ErrorNote error={error} />
    <Btn kind={to === "shipped" ? "main" : "risk"} title={t(`so.do.${to}`)} busy={busy} disabled={!ok} onPress={() => go({ note: note.trim() || undefined, restock, ...(to === "shipped" && track ? { tracking: { carrier: k.carrier, number: k.number, url: url || null } } : {}) })} /></Sheet>;
}
