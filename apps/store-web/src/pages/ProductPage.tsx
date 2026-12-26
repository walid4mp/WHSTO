import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { endpoints as E, formatMoney, ratesFor, StoreApiError, type PublicProduct, type PublicRate } from "@whsto/store-api";
import { days, join, pick, placeLabel } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useCart } from "../lib/cart";
import { useT } from "../lib/i18n";
import { usePlace } from "../lib/place";
import { useAction, useLoad } from "../lib/util";
import { PlaceButton } from "../Places";
import { Qty } from "../Qty";
import { Report } from "../Report";
import { ErrorNote, Icon, Load, useTitle } from "../ui";

export default function ProductPage() {
  const id = useParams().id!, { t, lang } = useT(), l = useLoad(id, () => store.call(E.product, { params: { id } }));
  useTitle(l.data && pick(l.data.product.title, lang));
  if (l.error instanceof StoreApiError && (l.error.status === 404 || l.error.status === 400)) return <div className="empty"><h1>{t("product.gone")}</h1><Link className="btn" to="/">{t("c.go_market")}</Link></div>;
  return <Load of={l}>{(d) => <View key={d.product.id} p={d.product} delivery={d.delivery} />}</Load>;
}
/** هل يصل المنتج إلى مكان الزائر، وبكم */
function Reach({ rates }: { rates: PublicRate[] }) {
  const { t, lang } = useT(), { place } = usePlace();
  if (!place) return <div className="reach"><p>{t("product.reach_ask")}</p><PlaceButton /></div>;
  const list = ratesFor(rates, { country: "DZ", wilaya: place.wilaya, commune: place.commune }), name = placeLabel(place, lang);
  return <div className="reach"><p>{list.some((r) => r.kind !== "pickup") ? <b>{t("product.reach_yes", { place: name })}</b> : t("product.reach_no", { place: name })}</p>
    {!!list.length && <ul>{list.map((r) => <li key={r.id}><span>{r.name}<small>{join([r.name !== t(`ship.kind.${r.kind}`) && t(`ship.kind.${r.kind}`), days(t, r)], lang)}</small></span><b>{r.price.amount ? formatMoney(r.price, lang) : t("cart.free")}</b></li>)}</ul>}
    <PlaceButton className="link" change /></div>;
}
function View({ p, delivery }: { p: PublicProduct; delivery: PublicRate[] }) {
  const { t, lang } = useT(), names = [...new Set(p.variants.flatMap((v) => Object.keys(v.options)))];
  const first = p.variants.find((v) => v.inStock) ?? p.variants[0];
  const [sel, setSel] = useState<Record<string, string>>(first?.options ?? {}), [img, setImg] = useState(0);
  const v = names.length ? p.variants.find((x) => names.every((n) => x.options[n] === sel[n])) : first;
  // اختيار قيمة لا تتوافق مع البقية ينتقل إلى أقرب تركيبة موجودة بدل طريق مسدود
  const choose = (n: string, val: string) => { const next = { ...sel, [n]: val }; setSel((p.variants.find((x) => names.every((m) => x.options[m] === next[m])) ?? p.variants.filter((x) => x.options[n] === val).sort((a, b) => Number(b.inStock) - Number(a.inStock))[0])?.options ?? next); };
  const { me } = useAuth(), nav = useNavigate(), { setCount } = useCart(), [qty, setQty] = useState(1), [added, setAdded] = useState(false);
  const add = useAction(async () => {
    if (!me) return nav(`/login?next=${encodeURIComponent(`/p/${p.id}`)}`);
    setAdded(false); setCount((await store.call(E.addToCart, { body: { variantId: v!.id, qty } })).count); setAdded(true); setQty(1);
  });
  const about = pick(p.description, lang);
  return <article className="wrap product">
    <div className="gallery"><div className="big">{p.images[img] && <img className="glow" src={p.images[img].url} alt="" />}{p.images[img] ? <img src={p.images[img].url} alt={pick(p.title, lang)} /> : <span>{t("product.no_image")}</span>}</div>
      {p.images.length > 1 && <ul>{p.images.map((x, i) => <li key={x.mediaId}><button aria-label={t("product.image", { n: i + 1 })} aria-pressed={i === img} onClick={() => setImg(i)}><img src={x.url} alt="" /></button></li>)}</ul>}</div>
    <div className="buy">
      <Link className="by" to={`/s/${p.store.slug}`}>{p.store.name}</Link>
      <h1>{pick(p.title, lang)}</h1>
      <div aria-live="polite">{v ? <><p className="price">{formatMoney(v.price, lang)}{v.compareAt && <s><span className="sr">{t("product.was")} </span>{formatMoney(v.compareAt, lang)}</s>}</p><p className={v.inStock ? "yes" : "out"}>{t(v.inStock ? "product.in_stock" : "product.out")}</p></> : <p className="out">{t("product.no_combo")}</p>}</div>
      {names.map((n) => <fieldset key={n} className="opts"><legend>{n}</legend>{[...new Set(p.variants.map((x) => x.options[n]).filter(Boolean))].map((val) => <label key={val}><input type="radio" name={n} checked={sel[n] === val} onChange={() => choose(n, val)} /><span>{val}</span></label>)}</fieldset>)}
      {!p.store.acceptsOrders ? <p className="note">{t("product.no_orders")}</p> : v?.inStock && <div className="acts"><Qty value={qty} label={t("prod.stock")} onChange={setQty} /><button className="btn main" disabled={add.busy} onClick={() => void add.run()}>{t("product.add")}</button></div>}
      {p.store.acceptsOrders && <Reach rates={delivery} />}
      <ErrorNote error={add.error} /><div role="status">{added && <p className="note">{t("product.added")} <Link to="/cart">{t("cart.view")}</Link></p>}</div>
      {about && <p className="about">{about}</p>}
      <div className="acts"><Link className="btn" to={`/chats/${p.store.id}?product=${p.id}`}><Icon name="chat" />{t("product.ask")}</Link><Link className="btn" to={`/s/${p.store.slug}`}>{t("product.visit")}</Link></div>
      <Report label={t("report.product")} storeId={p.store.id} productId={p.id} />
    </div>
  </article>;
}
