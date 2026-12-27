import { useState } from "react";
import { Linking, View } from "react-native";
import { endpoints as E, formatMoney, StoreApiError, type CarrierId, type MerchantStore, type Order } from "@whsto/store-api";
import { PROVIDER_NAMES } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useAction, useLoad } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { Btn, ErrorNote, LinkTxt, Load, Note, Row, Select, Sheet, Txt, useToast } from "./ui";

/** إرسال الطلب إلى شركة توصيل مربوطة، ثم متابعة طرده. الربط نفسه من الموقع */
export function Parcel({ s, o, set, reload, write }: { s: MerchantStore; o: Order; set(o: Order): void; reload(): Promise<void>; write: boolean }) {
  const { t } = useT(), params = { storeId: s.id, orderId: o.id }, ready = write && o.status === "confirmed" && o.shipping.kind !== "pickup" && o.address?.country === "DZ", k = o.parcel, [to, setTo] = useState<CarrierId>();
  const l = useLoad(`pc${s.id}${ready}`, async () => (ready ? (await store.call(E.connections, { params: { storeId: s.id } })).items : []), true), refresh = useAction(async () => set((await store.call(E.refreshParcel, { params })).order));
  const list = (l.data ?? []).flatMap((c) => (c.provider !== "chargily" && c.active ? [c.provider] : []));
  return <>{k?.status === "created" && <View style={{ gap: 6 }}><Row style={{ gap: 20 }}>{k.label && <LinkTxt onPress={() => void Linking.openURL(k.label!)}>{t("parcel.label")}</LinkTxt>}<LinkTxt onPress={() => void refresh.run()}>{t("parcel.refresh")}</LinkTxt></Row>{k.state && <Txt>{t("parcel.state", { state: `\u2068${k.state}\u2069` })}</Txt>}<ErrorNote error={refresh.error} /></View>}
    {ready && k && <Note bad>{t("parcel.unknown", { name: PROVIDER_NAMES[k.provider] })}</Note>}
    {ready && list.map((p) => <Btn key={p} kind="main" title={t("parcel.send", { name: PROVIDER_NAMES[p] })} onPress={() => setTo(p)} />)}
    {to && <Send o={o} to={to} params={params} close={() => setTo(undefined)} set={set} reload={reload} />}</>;
}
function Send({ o, to, params, close, set, reload }: { o: Order; to: CarrierId; params: { storeId: string; orderId: string }; close(): void; set(o: Order): void; reload(): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), name = PROVIDER_NAMES[to], desk = to === "yalidine" && o.shipping.kind === "desk", [office, setOffice] = useState(""), l = useLoad(`of${o.id}${desk}`, async () => (desk ? (await store.call(E.parcelOffices, { params })).items : []));
  const go = useAction(async () => {
    try { set((await store.call(E.sendParcel, { params, body: { provider: to, office: office || undefined, again: !!o.parcel } })).order); toast(t("parcel.sent")); close(); }
    catch (e) { if (e instanceof StoreApiError && ["parcel_unknown", "order_status_changed"].includes(e.code)) { await reload(); close(); } throw e; }
  });
  return <Sheet title={t("parcel.send", { name })} close={close}><Txt>{t("parcel.lead", { name })}</Txt><Txt w={700}>{o.paymentStatus === "paid" ? t("parcel.collect_none") : t("parcel.collect", { total: formatMoney(o.total, lang) })}</Txt>
    <Load of={l}>{(offices) => <>{desk && (offices.length ? <Select label={t("parcel.office")} value={office} onChange={setOffice} empty={t("parcel.pick")} options={offices.map((x) => ({ value: x.id, label: x.name }))} /> : <Note bad>{t("parcel.no_office")}</Note>)}
      <ErrorNote error={go.error} /><Btn kind="main" title={t(o.parcel ? "parcel.again" : "parcel.send", { name })} busy={go.busy} disabled={desk && !office} onPress={() => void go.run()} /></>}</Load></Sheet>;
}
