import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { endpoints as E, formatMoney, ratesFor, StoreApiError, type PublicProduct, type PublicRate } from "@whsto/store-api";
import { days, join, offOf, pick, placeLabel, short } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useCart } from "../lib/cart";
import { Heart } from "../lib/favorites";
import { useT } from "../lib/i18n";
import { usePlace } from "../lib/place";
import { useAction, useLoad } from "../lib/util";
import { PlaceButton } from "../Places";
import { RailSection } from "../ProductGrid";
import { Qty } from "../Qty";
import { Reviews, Score } from "../Reviews";
import { Report } from "../Report";
import { frontStyle } from "../Shopfront";
import { useShare } from "../share";
import { PostToWhsto } from "../Social";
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
  const { t, lang } = useT(), { me } = useAuth(), names = [...new Set(p.variants.flatMap((v) => Object.keys(v.options)))];
  const first = p.variants.find((v) => v.inStock) ?? p.variants[0];
  const [sel, setSel] = useState<Record<string, string>>(first?.options ?? {}), [img, setImg] = useState(0);
  const v = names.length ? p.variants.find((x) => names.every((n) => x.options[n] === sel[n])) : first;
  // اختيار قيمة لا تتوافق مع البقية ينتقل إلى أقرب تركيبة موجودة بدل طريق مسدود
  const choose = (n: string, val: string) => { const next = { ...sel, [n]: val }; setSel((p.variants.find((x) => names.every((m) => x.options[m] === next[m])) ?? p.variants.filter((x) => x.options[n] === val).sort((a, b) => Number(b.inStock) - Number(a.inStock))[0])?.options ?? next); };
  const share = useShare(), nav = useNavigate(), cart = useCart(), [qty, setQty] = useState(1), [added, setAdded] = useState(false), off = offOf(v), can = p.store.acceptsOrders && !!v?.inStock;
  const add = useAction(async () => { setAdded(false); await cart.add(v!.id, qty); setAdded(true); setQty(1); });
  const buy = useAction(async () => { await cart.add(v!.id, qty); nav(`/checkout?store=${p.store.id}`); });
  const about = pick(p.description, lang), accent = frontStyle({ slug: p.store.slug, theme: { template: "classic", accent: p.store.accent ?? undefined } });
  return <><article className="wrap product">
    <div className="gallery"><div className="big">{p.images[img] && <img className="glow" src={p.images[img].url} alt="" />}{p.images[img] ? <img src={p.images[img].url} alt={pick(p.title, lang)} /> : <span>{t("product.no_image")}</span>}{p.images.length > 1 && <small aria-hidden="true">{t("product.n_of", { a: img + 1, b: p.images.length })}</small>}</div>
      {p.images.length > 1 && <ul>{p.images.map((x, i) => <li key={x.mediaId}><button aria-label={t("product.image", { n: i + 1 })} aria-pressed={i === img} onClick={() => setImg(i)}><img src={x.url} alt="" /></button></li>)}</ul>}</div>
    <div className="buy">
      <div className="top-acts"><Heart id={p.id} className="round" /><button className="round" aria-label={t("c.share")} title={t("c.share")} onClick={() => void share(pick(p.title, lang), `/p/${p.id}`)}><Icon name="share" /></button></div><div aria-live="polite">{v ? <p className={off ? "price off" : "price"}>{formatMoney(v.price, lang)}{v.compareAt && <s><span className="sr">{t("product.was")} </span>{formatMoney(v.compareAt, lang)}</s>}{!!off && <em>{t("product.off", { n: off })}</em>}</p> : <p className="out">{t("product.no_combo")}</p>}</div>
      <h1>{pick(p.title, lang)}</h1>
      <p className="meta"><Score value={p.rating.average} count={p.rating.count} />{p.sold > 0 && <span>{t("product.sold", { n: short(p.sold) })}</span>}{v && <span className={v.inStock ? "yes" : "out"}>{t(v.inStock ? "product.in_stock" : "product.out")}</span>}</p>
      {names.map((n) => <fieldset key={n} className="opts"><legend>{n}</legend>{[...new Set(p.variants.map((x) => x.options[n]).filter(Boolean))].map((val) => <label key={val}><input type="radio" name={n} checked={sel[n] === val} onChange={() => { setAdded(false); choose(n, val); }} /><span>{val}</span></label>)}</fieldset>)}
      {!p.store.acceptsOrders ? <p className="note">{t("product.no_orders")}</p> : v?.inStock && <div className="opts"><b>{t("prod.stock")}</b><Qty value={qty} label={t("prod.stock")} onChange={setQty} /></div>}
      {can && <div className="buybar"><button className="btn" disabled={add.busy || buy.busy} onClick={() => void add.run()}>{t("product.add")}</button><button className="btn main" disabled={add.busy || buy.busy} onClick={() => void buy.run()}>{t("product.buy")}</button></div>}
      <ErrorNote error={add.error ?? buy.error} /><div role="status">{added && <p className="note">{t("product.added")} <Link to="/cart">{t("cart.view")}</Link></p>}</div>
      {p.store.acceptsOrders && <><Reach rates={delivery} /><p className="fact"><Icon name="cash" />{t("product.cod")}</p></>}
      <div className="seller" style={accent}><span className="logo" aria-hidden="true">{[...p.store.name.trim()][0]}</span><div><Link to={`/s/${p.store.slug}`}>{p.store.name}</Link><Score value={p.store.rating.average} count={p.store.rating.count} /></div><Link className="btn" to={`/chats/${p.store.id}?product=${p.id}`}><Icon name="chat" />{t("product.ask")}</Link></div>
      {me && <PostToWhsto id={p.id} title={pick(p.title, lang)} />}
    </div>
    <div className="rest">{about && <section><h2>{t("product.about")}</h2><p className="about">{about}</p></section>}<Reviews of={{ product: p.id }} /><Report label={t("report.product")} storeId={p.store.id} productId={p.id} /></div>
  </article><Similar p={p} /></>;
}
function Similar({ p }: { p: PublicProduct }) {
  const { t } = useT(), cat = p.categoryId, l = useLoad(`sim${p.id}`, async () => (cat ? (await store.call(E.marketplaceProducts, { query: { categoryId: cat, limit: 12 } })).items.filter((x) => x.id !== p.id) : []));
  return <RailSection title={t("product.similar")} all={`/?category=${cat}`} items={l.data ?? []} />;
}
