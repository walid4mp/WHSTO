import { Link, useParams } from "react-router-dom";
import { customerCanCancel, endpoints as E, formatMoney, StoreApiError, type ShopperOrder } from "@whsto/store-api";
import { dateTime } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useT } from "../lib/i18n";
import { useAction, useLoad, usePages } from "../lib/util";
import { OrderBody, StatusTag, Thumbs } from "../OrderParts";
import { Report } from "../Report";
import { ErrorNote, Load, More, useTitle, useToast } from "../ui";

export default function Orders() {
  const { t, lang } = useT(), l = usePages("orders", (cursor) => store.call(E.orders, { query: { cursor } })); useTitle(t("order.mine"));
  return <div className="wrap narrow"><h1>{t("order.mine")}</h1><Load of={l}>{(d) => d.items.length ? <ul className="lines orders">{d.items.map((o) => <li key={o.id}><Link to={`/orders/${o.id}`}><span><b>{o.store.name}</b><StatusTag s={o.status} /><small><bdi>{o.number}</bdi> <span>{dateTime(o.createdAt, lang)}</span></small></span><Thumbs items={o.items} /><b>{formatMoney(o.total, lang)}</b></Link></li>)}</ul>
    : <div className="empty"><p>{t("order.none")}</p><Link className="btn" to="/">{t("c.go_market")}</Link></div>}</Load><More of={l} /></div>;
}
export function OrderPage() {
  const id = useParams().id!, { t } = useT(), l = useLoad(id, () => store.call(E.order, { params: { id } }));
  if (l.error instanceof StoreApiError && (l.error.status === 404 || l.error.status === 400)) return <div className="empty"><h1>{t("order.gone")}</h1><Link className="btn" to="/orders">{t("order.mine")}</Link></div>;
  return <Load of={l}>{(d) => <View o={d.order} set={(order) => l.set({ order })} reload={l.reload} />}</Load>;
}
function View({ o, set, reload }: { o: ShopperOrder; set(o: ShopperOrder): void; reload(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), params = { id: o.id }; useTitle(`${t("order.one")} ${o.number}`);
  const stale = async (e: unknown) => { if (e instanceof StoreApiError && e.code === "order_status_changed") await reload(); throw e; };
  const cancel = useAction(async () => { if (!confirm(t("order.cancel_ask"))) return; set((await store.call(E.cancelOrder, { params }).catch(stale))!.order); toast(t("order.cancelled")); });
  const got = useAction(async () => { set((await store.call(E.receiveOrder, { params }).catch(stale))!.order); toast(t("order.received_done")); });
  return <div className="wrap narrow"><p><Link to="/orders">{t("order.mine")}</Link></p>
    <header className="mhead"><h1>{t("order.one")} <bdi>{o.number}</bdi></h1><StatusTag s={o.status} /></header>
    <p>{t(`order.say.${o.status}`, { store: o.store.name })}</p>
    <ErrorNote error={cancel.error ?? got.error} />
    <div className="acts">{o.status === "shipped" && <button className="btn main" disabled={got.busy} onClick={() => void got.run()}>{t("order.received")}</button>}{customerCanCancel(o.status) && <button className="btn risk" disabled={cancel.busy} onClick={() => void cancel.run()}>{t("order.cancel")}</button>}</div>
    <OrderBody o={o} link={(i) => `/p/${i.productId}`} />
    <h2>{t("order.seller")}</h2><p>{o.slug ? <Link to={`/s/${o.slug}`}>{o.store.name}</Link> : o.store.name}{o.contact.phone && <> <a href={`tel:${o.contact.phone}`}><bdi dir="ltr">{o.contact.phone}</bdi></a></>}{o.contact.email && <> <a href={`mailto:${o.contact.email}`}><bdi>{o.contact.email}</bdi></a></>}</p>
    <Report label={t("report.order")} storeId={o.store.id} orderId={o.id} /></div>;
}
