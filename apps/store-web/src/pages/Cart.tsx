import { Link } from "react-router-dom";
import { endpoints as E, formatMoney, type Cart as CartData } from "@whsto/store-api";
import { options, pick } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useCart } from "../lib/cart";
import { useT } from "../lib/i18n";
import { useAction, useLoad } from "../lib/util";
import { Qty } from "../Qty";
import { ErrorNote, Load, useTitle } from "../ui";

type Item = CartData["stores"][number]["items"][number];
export default function Cart() {
  const { t, lang } = useT(), l = useLoad("cart", () => store.call(E.cart, {})); useTitle(t("cart.title"));
  return <div className="wrap narrow"><h1>{t("cart.title")}</h1><Load of={l}>{({ cart }) => {
    const bad = cart.stores.some((s) => s.items.some((i) => i.state !== "ok"));
    return cart.stores.length ? <>
      {cart.stores.map((s) => <section key={s.store.id} className="parcel"><h2><Link to={`/s/${s.store.slug}`}>{s.store.name}</Link></h2>
        <ul className="lines items">{s.items.map((i) => <Line key={i.variantId} i={i} reload={l.reload} />)}</ul>
        <dl className="sums"><dt>{t("cart.subtotal")}</dt><dd><b>{formatMoney(s.subtotal, lang)}</b></dd></dl></section>)}
      {cart.stores.length > 1 && <p className="dim">{t("cart.separate")}</p>}
      {bad && <p className="note bad" role="status">{t("cart.fix")}</p>}
      <div className="savebar">{bad ? <button className="btn main" disabled>{t("cart.checkout")}</button> : <Link className="btn main" to="/checkout">{t("cart.checkout")}</Link>}<span className="dim">{t("cart.ship_later")}</span></div>
    </> : <div className="empty"><p>{t("cart.empty")}</p><Link className="btn" to="/">{t("c.go_market")}</Link></div>;
  }}</Load></div>;
}
function Line({ i, reload }: { i: Item; reload(): Promise<void> }) {
  const { t, lang } = useT(), { setCount } = useCart(), name = pick(i.title, lang);
  const put = useAction(async (qty: number) => { setCount((await store.call(E.setCartItem, { params: { variantId: i.variantId }, body: { qty } })).count); await reload(); });
  return <li className={i.state === "ok" ? "" : "wrong"}><Link className="ph" to={`/p/${i.productId}`} tabIndex={-1} aria-hidden="true">{i.image && <img src={i.image} alt="" />}</Link>
    <div><Link to={`/p/${i.productId}`}>{name}</Link>{options(i.options) && <p className="dim">{options(i.options)}</p>}<p>{formatMoney(i.price, lang)}</p>
      {i.state !== "ok" && <p className="out">{i.state === "gone" ? t("cart.gone") : t("cart.short", { n: i.available ?? 0 })}</p>}<ErrorNote error={put.error} /></div>
    <div className="acts">{i.state !== "gone" && <Qty value={i.qty} label={t("cart.qty_of", { name })} busy={put.busy} onChange={(n) => void put.run(n)} />}
      {i.state === "short" && !!i.available && <button className="btn" disabled={put.busy} onClick={() => void put.run(i.available!)}>{t("cart.take", { n: i.available })}</button>}
      <button className="link" aria-label={t("cart.remove_of", { name })} disabled={put.busy} onClick={() => void put.run(0)}>{t("c.remove")}</button></div></li>;
}
