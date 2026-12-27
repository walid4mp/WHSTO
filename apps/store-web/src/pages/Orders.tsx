import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { awaitsPayment, customerCanCancel, endpoints as E, formatMoney, StoreApiError, type Result, type ShopperOrder } from "@whsto/store-api";
import { dateTime } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useCart } from "../lib/cart";
import { useT } from "../lib/i18n";
import { useAction, useLoad, usePages } from "../lib/util";
import { OrderBody, StatusTag, Thumbs } from "../OrderParts";
import { RateOrder } from "../Reviews";
import { Report } from "../Report";
import { ErrorNote, Load, More, useTitle, useToast } from "../ui";

export default function Orders() {
  const { t } = useT(), { guest, keys } = useCart(); useTitle(t("order.mine"));
  return <div className="wrap narrow"><h1>{t("order.mine")}</h1>{guest ? <Guest /> : <Mine key={keys.length} />}</div>;
}
const List = ({ items }: { items: ShopperOrder[] | Result<typeof E.orders>["items"] }) => { const { t, lang } = useT(); return <ul className="lines orders panel">{items.map((o) => <li key={o.id}><Link to={`/orders/${o.id}`}><span><b>{o.store.name}</b>{awaitsPayment(o) ? <span className="tag">{t("pay.awaiting")}</span> : <StatusTag s={o.status} />}<small><bdi>{o.number}</bdi> <span>{dateTime(o.createdAt, lang)}</span></small></span><Thumbs items={o.items} /><b>{formatMoney(o.total, lang)}</b></Link></li>)}</ul>; };
const None = ({ login }: { login?: boolean }) => { const { t } = useT(); return <div className="empty"><p>{t("order.none")}</p><Link className="btn" to="/">{t("c.go_market")}</Link>{login && <> <Link className="btn" to="/login?next=/orders">{t("auth.login")}</Link></>}</div>; };
function Mine() { const l = usePages("orders", (cursor) => store.call(E.orders, { query: { cursor } })); return <><Load of={l}>{(d) => d.items.length ? <List items={d.items} /> : <None />}</Load><More of={l} /></>; }
function Guest() {
  const { t } = useT(), { guestOrders, keys } = useCart(), l = useLoad(`g${keys.length}`, guestOrders);
  return <Load of={l}>{(d) => d.length ? <><List items={d} /><p className="note">{t("guest.keep")} <Link to="/register?next=/orders">{t("auth.register")}</Link></p></> : <None login />}</Load>;
}
type Mine_ = ShopperOrder & { /** اشتُري بلا حساب من هذا المتصفح */ key?: string };
export function OrderPage() { const id = useParams().id!, { guest, keys } = useCart(); return <One key={`${id}${guest ? "g" : keys.length}`} id={id} />; }
function One({ id }: { id: string }) {
  const { t } = useT(), { guest, guestOrders } = useCart();
  const l = useLoad(id, async (): Promise<{ order: Mine_ }> => { if (!guest) return store.call(E.order, { params: { id } }); const order = (await guestOrders()).find((o) => o.id === id); if (!order) throw new StoreApiError(404, "order_not_found", ""); return { order }; });
  if (l.error instanceof StoreApiError && (l.error.status === 404 || l.error.status === 400)) return <div className="empty"><h1>{t("order.gone")}</h1><Link className="btn" to="/orders">{t("order.mine")}</Link>{guest && <> <Link className="btn" to={`/login?next=${encodeURIComponent(`/orders/${id}`)}`}>{t("auth.login")}</Link></>}</div>;
  return <Load of={l}>{(d) => <View o={d.order} set={(order) => l.set({ order: { ...order, key: d.order.key } })} reload={l.reload} />}</Load>;
}
function View({ o, set, reload }: { o: Mine_; set(o: ShopperOrder): void; reload(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), params = { id: o.id }; useTitle(`${t("order.one")} ${o.number}`);
  const stale = async (e: unknown) => { if (e instanceof StoreApiError && e.code === "order_status_changed") await reload(); throw e; };
  const cancel = useAction(async () => { if (!confirm(t("order.cancel_ask"))) return; set((await (o.key ? store.call(E.guestCancel, { params, body: { key: o.key } }) : store.call(E.cancelOrder, { params })).catch(stale))!.order); toast(t("order.cancelled")); });
  const got = useAction(async () => { set((await (o.key ? store.call(E.guestReceive, { params, body: { key: o.key } }) : store.call(E.receiveOrder, { params })).catch(stale))!.order); toast(t("order.received_done")); });
  return <div className="wrap narrow"><p><Link to="/orders">{t("order.mine")}</Link></p>
    <header className="mhead"><h1>{t("order.one")} <bdi>{o.number}</bdi></h1>{awaitsPayment(o) ? <span className="tag">{t("pay.awaiting")}</span> : <StatusTag s={o.status} />}</header>
    {awaitsPayment(o) ? <Pay o={o} set={set} /> : <p>{t(`order.say.${o.status}`, { store: o.store.name })}</p>}
    {o.status === "cancelled" && o.paymentStatus === "paid" && <p className="note">{t("pay.refund_wait")}</p>}
    <ErrorNote error={cancel.error ?? got.error} />
    <div className="acts">{o.status === "shipped" && <button className="btn main" disabled={got.busy} onClick={() => void got.run()}>{t("order.received")}</button>}{customerCanCancel(o.status) && <button className="btn risk" disabled={cancel.busy} onClick={() => void cancel.run()}>{t("order.cancel")}</button>}</div>
    {o.status === "delivered" && (o.key ? <p className="note">{t("review.guest")} <Link to={`/register?next=${encodeURIComponent(`/orders/${o.id}`)}`}>{t("auth.register")}</Link></p> : <RateOrder o={o} reload={reload} />)}
    <OrderBody o={o} link={(i) => `/p/${i.productId}`} />
    <h2>{t("order.seller")}</h2><p>{o.slug ? <Link to={`/s/${o.slug}`}>{o.store.name}</Link> : o.store.name}{o.contact.phone && <> <a href={`tel:${o.contact.phone}`}><bdi dir="ltr">{o.contact.phone}</bdi></a></>}{o.contact.email && <> <a href={`mailto:${o.contact.email}`}><bdi>{o.contact.email}</bdi></a></>}</p>
    {!o.key && <Report label={t("report.order")} storeId={o.store.id} orderId={o.id} />}</div>;
}
/** طلب بالبطاقة لم يتأكد دفعه. بعد العودة من صفحة المزود يُسأل تلقائياً بضع مرات */
function Pay({ o, set }: { o: ShopperOrder; set(o: ShopperOrder): void }) {
  const { t, lang } = useT(), toast = useToast(), [qs, setQs] = useSearchParams(), back = qs.has("paid"), [asked, setAsked] = useState(false), params = { id: o.id };
  const ask = async () => { const { order } = await store.call(E.checkPayment, { params }); if (order.paymentStatus === "paid") { toast(t("pay.done")); setQs({}, { replace: true }); } setAsked(true); set(order); return order.paymentStatus === "paid" || !awaitsPayment(order); };
  const go = useAction(async () => { const { url } = await store.call(E.payOrder, { params, body: { locale: lang } }); if (url) location.assign(url); else await ask(); }), check = useAction(ask);
  useEffect(() => {
    if (!back) return;
    let n = 0, timer: ReturnType<typeof setTimeout>, off = false;
    const next = async () => { const done = await ask().catch(() => false); if (!off && !done && ++n < 5) timer = setTimeout(() => void next(), 4000); };
    void next(); return () => { off = true; clearTimeout(timer); };
  }, [back, o.id]);
  return <><p className="note" role="status">{t(back && asked ? "pay.not_yet" : "pay.waiting")}</p><ErrorNote error={go.error ?? check.error} />
    <div className="acts"><button className="btn main" disabled={go.busy} onClick={() => void go.run()}>{t("pay.now")}</button><button className="btn" disabled={check.busy} onClick={() => void check.run()}>{t("pay.recheck")}</button></div></>;
}
