import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { endpoints as E, StoreApiError, type Result } from "@whsto/store-api";
import { asksArrival, dateTime, noticeLink, noticeText } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useT } from "../lib/i18n";
import { useAction, useLoad, usePages } from "../lib/util";
import { ErrorNote, Load, More, useTitle, useToast } from "../ui";

export default function Notifications() {
  const { t, lang } = useT(); useTitle(t("nav.notifications"));
  const inv = useLoad("inv", () => store.call(E.invites, {})), l = usePages("n", (cursor) => store.call(E.notifications, { query: { cursor } }));
  const unread = l.data?.unread;
  useEffect(() => { if (unread) store.call(E.readNotifications, { body: {} }).then(() => window.dispatchEvent(new Event("store:read")), () => {}); }, [unread]);
  return <div className="wrap narrow"><h1>{t("nav.notifications")}</h1>
    {!!inv.data?.items.length && <><h2>{t("notif.invites")}</h2><ul className="lines">{inv.data.items.map((i) => <Invite key={i.storeId} i={i} done={inv.reload} />)}</ul></>}
    <Load of={l}>{(d) => d.items.length ? <ul className="lines">{d.items.map((n) => <li key={n.id} className={n.readAt ? "" : "new"}><div>{noticeLink(n) ? <Link to={noticeLink(n)!}>{noticeText(n, t, lang)}</Link> : noticeText(n, t, lang)}<p className="dim">{dateTime(n.createdAt, lang)}</p></div>{asksArrival(n, d.items) ? <Arrived id={(n.data as { orderId: string }).orderId} storeId={n.storeId!} /> : n.type === "rate_ask" && <Link className="btn" to={noticeLink(n)!}>{t("notif.rate_now")}</Link>}</li>)}</ul> : <div className="empty"><p>{t("notif.empty")}</p></div>}</Load><More of={l} />
  </div>;
}
/** جواب «هل وصلك طلبك؟» من الإشعار نفسه */
function Arrived({ id, storeId }: { id: string; storeId: string }) {
  const { t } = useT(), nav = useNavigate(), toast = useToast(), [got, setGot] = useState(false);
  const yes = useAction(async () => {
    try { await store.call(E.receiveOrder, { params: { id } }); toast(t("order.received_done")); setGot(true); }
    catch (e) { if (e instanceof StoreApiError && (e.status === 409 || e.status === 404)) nav(`/orders/${id}`); else throw e; } // أُجيب من قبل: صفحة الطلب تقول الباقي
  });
  return got ? <Link className="btn" to={`/orders/${id}`}>{t("notif.rate_now")}</Link> : <div className="acts"><button className="btn main" disabled={yes.busy} onClick={() => void yes.run()}>{t("notif.order_ask_yes")}</button><Link className="btn" to={`/chats/${storeId}`}>{t("notif.order_ask_no")}</Link><ErrorNote error={yes.error} /></div>;
}
function Invite({ i, done }: { i: Result<typeof E.invites>["items"][number]; done(): Promise<void> }) {
  const { t } = useT(), nav = useNavigate(), toast = useToast(), params = { storeId: i.storeId };
  const yes = useAction(async () => { await store.call(E.acceptInvite, { params }); toast(t("notif.accepted")); nav(`/sell/${i.storeId}`); }), no = useAction(async () => { await store.call(E.leaveStore, { params }); await done(); });
  return <li><div>{t("notif.invite", { store: i.storeName, role: t(`role.${i.role}`) })}<ErrorNote error={yes.error ?? no.error} /></div><div className="acts"><button className="btn main" disabled={yes.busy || no.busy} onClick={() => void yes.run()}>{t("notif.accept")}</button><button className="btn" disabled={yes.busy || no.busy} onClick={() => void no.run()}>{t("notif.decline")}</button></div></li>;
}
