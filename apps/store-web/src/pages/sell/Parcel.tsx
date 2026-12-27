import { useState } from "react";
import { endpoints as E, formatMoney, StoreApiError, type CarrierId, type Order } from "@whsto/store-api";
import { PROVIDER_NAMES } from "@whsto/store-shared";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useAction, useLoad } from "../../lib/util";
import { Dialog, ErrorNote, Load, onSubmit, Select, Submit, useToast } from "../../ui";
import type { Panel } from "./Manage";

/** إرسال الطلب إلى شركة توصيل مربوطة، ثم متابعة طرده */
export function Parcel({ s, o, set, reload, write }: { s: Panel["s"]; o: Order; set(o: Order): void; reload(): Promise<void>; write: boolean }) {
  const { t } = useT(), params = { storeId: s.id, orderId: o.id }, ready = write && o.status === "confirmed" && o.shipping.kind !== "pickup" && o.address?.country === "DZ", k = o.parcel, [to, setTo] = useState<CarrierId>();
  const l = useLoad(`pc${s.id}${ready}`, async () => (ready ? (await store.call(E.connections, { params: { storeId: s.id } })).items : [])), refresh = useAction(async () => set((await store.call(E.refreshParcel, { params })).order));
  const list = (l.data ?? []).flatMap((c) => (c.provider !== "chargily" && c.active ? [c.provider] : []));
  return <>{k?.status === "created" && <div><div className="acts">{k.label && <a className="btn" href={k.label} target="_blank" rel="noopener noreferrer">{t("parcel.label")}</a>}<button className="btn" disabled={refresh.busy} onClick={() => void refresh.run()}>{t("parcel.refresh")}</button></div>{k.state && <p role="status">{t("parcel.state", { state: `\u2068${k.state}\u2069` })}</p>}<ErrorNote error={refresh.error} /></div>}
    {ready && k && <p className="note bad">{t("parcel.unknown", { name: PROVIDER_NAMES[k.provider] })}</p>}
    {ready && !!list.length && <div className="acts nexts">{list.map((p) => <button key={p} className="btn main" onClick={() => setTo(p)}>{t("parcel.send", { name: PROVIDER_NAMES[p] })}</button>)}</div>}
    {to && <Send o={o} to={to} params={params} close={() => setTo(undefined)} set={set} reload={reload} />}</>;
}
function Send({ o, to, params, close, set, reload }: { o: Order; to: CarrierId; params: { storeId: string; orderId: string }; close(): void; set(o: Order): void; reload(): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), name = PROVIDER_NAMES[to], desk = to === "yalidine" && o.shipping.kind === "desk", [office, setOffice] = useState(""), l = useLoad(`of${o.id}${desk}`, async () => (desk ? (await store.call(E.parcelOffices, { params })).items : []));
  const go = useAction(async () => {
    try { set((await store.call(E.sendParcel, { params, body: { provider: to, office: office || undefined, again: !!o.parcel } })).order); toast(t("parcel.sent")); close(); }
    catch (e) { if (e instanceof StoreApiError && ["parcel_unknown", "order_status_changed"].includes(e.code)) { await reload(); close(); } throw e; }
  });
  return <Dialog title={t("parcel.send", { name })} onClose={close}><form className="form" onSubmit={onSubmit(go.run)}><p>{t("parcel.lead", { name })}</p><p><b>{o.paymentStatus === "paid" ? t("parcel.collect_none") : t("parcel.collect", { total: formatMoney(o.total, lang) })}</b></p>
    <Load of={l}>{(offices) => <>{desk && (offices.length ? <Select label={t("parcel.office")} value={office} onText={setOffice}><option value="">{t("parcel.pick")}</option>{offices.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select> : <p className="note bad">{t("parcel.no_office")}</p>)}
      <ErrorNote error={go.error} /><Submit busy={go.busy} disabled={desk && !office}>{t(o.parcel ? "parcel.again" : "parcel.send", { name })}</Submit></>}</Load></form></Dialog>;
}
