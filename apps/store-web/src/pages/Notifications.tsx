import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { endpoints as E, type Result } from "@whsto/store-api";
import { store } from "../lib/api";
import { hasKey, useT } from "../lib/i18n";
import { dateTime, useAction, useLoad, usePages } from "../lib/util";
import { ErrorNote, Load, More, useTitle, useToast } from "../ui";

type N = Result<typeof E.notifications>["items"][number];
export default function Notifications() {
  const { t, lang } = useT(); useTitle(t("nav.notifications"));
  const inv = useLoad("inv", () => store.call(E.invites, {})), l = usePages("n", (cursor) => store.call(E.notifications, { query: { cursor } }));
  const unread = l.data?.unread;
  useEffect(() => { if (unread) store.call(E.readNotifications, { body: {} }).then(() => window.dispatchEvent(new Event("store:read")), () => {}); }, [unread]);
  const line = (n: N) => {
    const d = n.data as Record<string, string | undefined>, suffix = n.type === "moderation" ? (d.moderation === "ok" ? "_ok" : "_bad") : n.type === "marketplace" ? `_${d.marketplaceStatus}` : n.type === "product_moderation" ? `_${d.moderation}` : "", k = `notif.${n.type}${suffix}`, role = `role.${d.role}`;
    return hasKey(k) ? t(k, { store: d.storeName ?? "", reason: d.reason ?? "", role: hasKey(role) ? t(role) : "" }) : n.type;
  };
  return <div className="wrap narrow"><h1>{t("nav.notifications")}</h1>
    {!!inv.data?.items.length && <><h2>{t("notif.invites")}</h2><ul className="lines">{inv.data.items.map((i) => <Invite key={i.storeId} i={i} done={inv.reload} />)}</ul></>}
    <Load of={l}>{(d) => d.items.length ? <ul className="lines">{d.items.map((n) => <li key={n.id} className={n.readAt ? "" : "new"}><div>{n.storeId && n.type !== "store_invite" ? <Link to={`/sell/${n.storeId}`}>{line(n)}</Link> : line(n)}<p className="dim">{dateTime(n.createdAt, lang)}</p></div></li>)}</ul> : <div className="empty"><p>{t("notif.empty")}</p></div>}</Load><More of={l} />
  </div>;
}
function Invite({ i, done }: { i: Result<typeof E.invites>["items"][number]; done(): Promise<void> }) {
  const { t } = useT(), nav = useNavigate(), toast = useToast(), params = { storeId: i.storeId };
  const yes = useAction(async () => { await store.call(E.acceptInvite, { params }); toast(t("notif.accepted")); nav(`/sell/${i.storeId}`); }), no = useAction(async () => { await store.call(E.leaveStore, { params }); await done(); });
  return <li><div>{t("notif.invite", { store: i.storeName, role: t(`role.${i.role}`) })}<ErrorNote error={yes.error ?? no.error} /></div><div className="acts"><button className="btn main" disabled={yes.busy || no.busy} onClick={() => void yes.run()}>{t("notif.accept")}</button><button className="btn" disabled={yes.busy || no.busy} onClick={() => void no.run()}>{t("notif.decline")}</button></div></li>;
}
