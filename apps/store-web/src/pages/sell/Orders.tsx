import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { awaitsPayment, can, endpoints as E, formatMoney, moneyStep, nextSteps, ORDER_STATUSES, StoreApiError, type Order, type OrderStatus, type Result } from "@whsto/store-api";
import { CARRIERS, dateTime } from "@whsto/store-shared";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useAction, useLoad, usePages } from "../../lib/util";
import { OrderBody, StatusTag, Thumbs } from "../../OrderParts";
import { Area, Check, Dialog, ErrorNote, Icon, Input, Load, More, onSubmit, Submit, useToast } from "../../ui";
import type { Panel } from "./Manage";
import { Parcel } from "./Parcel";

type Next = Exclude<OrderStatus, "placed">;
export default function Orders({ s, lang }: Panel) {
  const { t } = useT(), [q, setQ] = useState(""), [typed, setTyped] = useState(""), [status, setStatus] = useState<OrderStatus | "">("");
  const l = usePages<Result<typeof E.merchantOrders>["items"][number], Result<typeof E.merchantOrders>>(JSON.stringify(["o", s.id, q, status]), (cursor) => store.call(E.merchantOrders, { params: { storeId: s.id }, query: { q: q || undefined, status: status || undefined, cursor } }));
  return <><div className="bar"><form role="search" className="find" onSubmit={(e) => { e.preventDefault(); setQ(typed.trim()); }}><input type="search" maxLength={100} aria-label={t("so.search")} placeholder={t("so.search")} value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value) setQ(""); }} /><button aria-label={t("nav.search_go")}><Icon name="search" /></button></form>
      <select aria-label={t("prod.any_status")} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="">{t("prod.any_status")}</option>{ORDER_STATUSES.map((x) => <option key={x} value={x}>{t(`order.status.${x}`)}</option>)}</select></div>
    <Load of={l}>{(d) => <>{d.waiting > 0 && status !== "placed" && !q && <p className="note">{t("so.waiting", { n: d.waiting })} <button className="link" onClick={() => setStatus("placed")}>{t("so.show_waiting")}</button></p>}
      {d.items.length ? <ul className="lines orders">{d.items.map((o) => <li key={o.id}><Link to={o.id}><span><b>{o.recipient ?? t("so.erased")}</b>{awaitsPayment(o) ? <span className="tag">{t("pay.awaiting")}</span> : <StatusTag s={o.status} />}<small><bdi>{o.number}</bdi> <span>{o.city}</span> <span>{dateTime(o.createdAt, lang)}</span></small></span><Thumbs items={o.items} /><b>{formatMoney(o.total, lang)}</b></Link></li>)}</ul>
        : <div className="empty"><p>{t(q || status ? "market.no_results" : "so.empty")}</p></div>}</>}</Load><More of={l} /></>;
}
export function SellerOrder({ s }: Panel) {
  const orderId = useParams().orderId!, { t } = useT(), params = { storeId: s.id, orderId }, l = useLoad(orderId, () => store.call(E.merchantOrder, { params }));
  if (l.error instanceof StoreApiError && (l.error.status === 404 || l.error.status === 400)) return <div className="empty"><p>{t("order.gone")}</p><Link className="btn" to={`/sell/${s.id}/orders`}>{t("sell.tab.orders")}</Link></div>;
  return <Load of={l}>{({ order }) => <View s={s} o={order} set={(o) => l.set({ order: o })} reload={l.reload} />}</Load>;
}
function View({ s, o, set, reload }: { s: Panel["s"]; o: Order; set(o: Order): void; reload(): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), params = { storeId: s.id, orderId: o.id }, [ask, setAsk] = useState<Next>(), write = can(s.role, "orders.write");
  const move = useAction(async (status: Next, x: { note?: string; tracking?: { carrier: string; number: string; url: string | null }; restock?: boolean } = {}) => {
    try { set((await store.call(E.moveOrder, { params, body: { status, ...x } })).order); setAsk(undefined); toast(t("so.moved", { status: t(`order.status.${status}`) })); }
    catch (e) { if (e instanceof StoreApiError && e.code === "order_status_changed") { setAsk(undefined); await reload(); } throw e; } // غيّره الزبون أو زميل
  });
  const pay = useAction(async (status: "paid" | "refunded") => { if (!confirm(t(status === "paid" ? "so.paid_ask" : "so.refunded_ask", { total: formatMoney(o.total, lang) }))) return; set((await store.call(E.recordPayment, { params, body: { status } })).order); toast(t(`order.event.${status}`)); });
  const go = (n: OrderStatus) => { if (n === "confirmed" || n === "delivered") void move.run(n); else setAsk(n as Next); };
  const money = moneyStep(o), next = nextSteps(o);
  return <><p><Link to={`/sell/${s.id}/orders`}>{t("sell.tab.orders")}</Link></p><div className="mhead"><h2>{t("order.one")} <bdi>{o.number}</bdi></h2>{awaitsPayment(o) ? <span className="tag">{t("pay.awaiting")}</span> : <StatusTag s={o.status} />}</div>
    {awaitsPayment(o) && <p className="note">{t("so.await_pay")}</p>}{money === "refunded" && o.paymentMethod === "online" && <p className="note">{t("so.refund_online")}</p>}
    <Parcel s={s} o={o} set={set} reload={reload} write={write} />
    {!ask && <ErrorNote error={move.error ?? pay.error} />}
    {write && (next.length > 0 || money) && <div className="acts nexts">{money && <button className="btn main" disabled={pay.busy} onClick={() => void pay.run(money)}>{t(`so.do.${money}`)}</button>}
      {next.map((n, i) => <button key={n} className={`btn ${n === "cancelled" || n === "returned" ? "risk" : i === 0 && !money ? "main" : ""}`} disabled={move.busy} onClick={() => go(n)}>{t(`so.do.${n as Next}`)}</button>)}</div>}
    <OrderBody seller o={o} link={(i) => `/sell/${s.id}/products/${i.productId}`} />
    {ask && <Ask to={ask} busy={move.busy} error={move.error} close={() => { setAsk(undefined); move.setError(undefined); }} go={(x) => void move.run(ask, x)} />}</>;
}
function Ask({ to, busy, error, close, go }: { to: Next; busy: boolean; error: unknown; close(): void; go(x: { note?: string; tracking?: { carrier: string; number: string; url: string | null }; restock?: boolean }): void }) {
  const { t } = useT(), [note, setNote] = useState(""), [restock, setRestock] = useState(true), [k, setK] = useState({ carrier: "", number: "", url: "" });
  const track = !!(k.carrier.trim() || k.number.trim() || k.url.trim());
  return <Dialog title={t(`so.do.${to}`)} onClose={close}><form className="form" onSubmit={onSubmit(() => go({ note: note.trim() || undefined, restock, ...(to === "shipped" && track ? { tracking: { carrier: k.carrier, number: k.number, url: k.url.trim() || null } } : {}) }))}>
    {to === "shipped" && <><p>{t("so.track_lead")}</p><datalist id="carriers">{CARRIERS.map((c) => <option key={c} value={c} />)}</datalist><div className="two"><Input label={t("so.carrier")} optional={!track} maxLength={60} list="carriers" value={k.carrier} onText={(carrier) => setK({ ...k, carrier })} /><Input label={t("so.track_no")} optional={!track} dir="ltr" maxLength={80} value={k.number} onText={(number) => setK({ ...k, number })} /></div>
      <Input label={t("so.track_url")} optional type="url" dir="ltr" pattern="https://.+" maxLength={500} value={k.url} onText={(url) => setK({ ...k, url })} /></>}
    {to === "cancelled" ? <Area label={t("so.cancel_reason")} hint={t("so.buyer_sees")} required maxLength={500} value={note} onText={setNote} /> : <Area label={t("stock.note")} hint={t("so.buyer_sees")} optional maxLength={500} value={note} onText={setNote} />}
    {to === "returned" && <Check label={t("so.restock")} checked={restock} onChange={setRestock} />}
    <ErrorNote error={error} /><Submit busy={busy} className={to === "shipped" ? "btn main" : "btn risk"}>{t(`so.do.${to}`)}</Submit></form></Dialog>;
}
