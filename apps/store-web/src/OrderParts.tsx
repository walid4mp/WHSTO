import { Link } from "react-router-dom";
import { formatMoney, type Order, type OrderStatus } from "@whsto/store-api";
import { dateTime, days, eventText, join, options, orderTone, payText, pick } from "@whsto/store-shared";
import { useT } from "./lib/i18n";
import { countryName } from "./lib/util";

type Line = Order["items"][number];
export const StatusTag = ({ s }: { s: OrderStatus }) => { const { t } = useT(); return <span className={`tag ${{ good: "active", bad: "bad", plain: "" }[orderTone(s)]}`}>{t(`order.status.${s}`)}</span>; };

/** صور الطلب مصغّرة في القوائم */
export const Thumbs = ({ items }: { items: Line[] }) => <span className="thumbs">{items.slice(0, 4).map((i) => <span key={i.id} className="ph">{i.image && <img src={i.image} alt="" loading="lazy" />}</span>)}</span>;

export function OrderBody({ o, link, seller }: { /** كما يراه البائع */ seller?: boolean; o: Order; /** رابط كل صنف: صفحة المنتج للزبون، ومحرره للبائع */ link(i: Line): string }) {
  const { t, lang } = useT(), m = (x: Order["total"]) => formatMoney(x, lang), a = o.address;
  return <>
    <ul className="lines items">{o.items.map((i) => <li key={i.id}><Link className="ph" to={link(i)} tabIndex={-1} aria-hidden="true">{i.image && <img src={i.image} alt="" loading="lazy" />}</Link>
      <div><Link to={link(i)}>{pick(i.title, lang)}</Link><p className="dim">{join([options(i.options), t("cart.qty_n", { n: i.qty })], lang)}</p></div><b>{m({ ...i.price, amount: i.price.amount * i.qty })}</b></li>)}</ul>
    <dl className="sums"><dt>{t("cart.subtotal")}</dt><dd>{m(o.subtotal)}</dd>{o.discount?.amount > 0 && <><dt>{t("coupon.discount")} <small><bdi dir="ltr">{o.coupon}</bdi></small></dt><dd className="yes"><bdi>-{m(o.discount)}</bdi></dd></>}<dt>{o.shipping.name}{days(t, o.shipping) && <small> ({days(t, o.shipping)})</small>}</dt><dd>{o.shippingPrice.amount ? m(o.shippingPrice) : t("cart.free")}</dd><dt><b>{t("cart.total")}</b></dt><dd><b>{m(o.total)}</b></dd>
      <dt>{t("order.payment")}</dt><dd>{payText(t, o)}</dd></dl>
    <div className="two facts"><section><h2>{t("order.deliver_to")}</h2>{a ? <address><b>{a.recipient}</b><br />{join([a.line1, a.line2], lang)}<br />{join([a.city, a.region, a.postalCode, countryName(a.country, lang)], lang)}<br /><a href={`tel:${a.phone}`}><bdi dir="ltr">{a.phone}</bdi></a></address> : <p className="dim">{t("order.erased")}</p>}
      {seller && o.guest && <p className="note">{t("guest.no_chat")}</p>}{o.note && <p className="note">{o.note}</p>}
      {o.tracking && <p>{t("order.tracking")}: {o.tracking.carrier}, {o.tracking.url ? <a href={o.tracking.url} target="_blank" rel="noopener noreferrer nofollow"><bdi>{o.tracking.number}</bdi></a> : <bdi>{o.tracking.number}</bdi>}</p>}</section>
    <section><h2>{t("order.history")}</h2><ol className="track">{o.events.map((e) => <li key={e.id} className={e.type === "cancelled" || e.type === "returned" ? "stop" : ""}><b>{eventText(t, e)}</b><span className="dim">{dateTime(e.createdAt, lang)}</span>{e.note && <p>{e.note}</p>}</li>)}</ol></section></div>
  </>;
}
