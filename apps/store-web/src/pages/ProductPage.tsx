import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { endpoints as E, formatMoney, StoreApiError, type PublicProduct } from "@whsto/store-api";
import { store } from "../lib/api";
import { useT } from "../lib/i18n";
import { pick, useLoad } from "../lib/util";
import { Load, useTitle } from "../ui";

export default function ProductPage() {
  const id = useParams().id!, { t, lang } = useT(), l = useLoad(id, () => store.call(E.product, { params: { id } }));
  useTitle(l.data && pick(l.data.product.title, lang));
  if (l.error instanceof StoreApiError && (l.error.status === 404 || l.error.status === 400)) return <div className="empty"><h1>{t("product.gone")}</h1><Link className="btn" to="/">{t("c.go_market")}</Link></div>;
  return <Load of={l}>{(d) => <View key={d.product.id} p={d.product} />}</Load>;
}
function View({ p }: { p: PublicProduct }) {
  const { t, lang } = useT(), names = [...new Set(p.variants.flatMap((v) => Object.keys(v.options)))];
  const first = p.variants.find((v) => v.inStock) ?? p.variants[0];
  const [sel, setSel] = useState<Record<string, string>>(first?.options ?? {}), [img, setImg] = useState(0);
  const v = names.length ? p.variants.find((x) => names.every((n) => x.options[n] === sel[n])) : first;
  // اختيار قيمة لا تتوافق مع البقية ينتقل إلى أقرب تركيبة موجودة بدل طريق مسدود
  const choose = (n: string, val: string) => { const next = { ...sel, [n]: val }; setSel((p.variants.find((x) => names.every((m) => x.options[m] === next[m])) ?? p.variants.filter((x) => x.options[n] === val).sort((a, b) => Number(b.inStock) - Number(a.inStock))[0])?.options ?? next); };
  const about = pick(p.description, lang);
  return <article className="wrap product">
    <div className="gallery"><div className="big">{p.images[img] ? <img src={p.images[img].url} alt={pick(p.title, lang)} /> : <span>{t("product.no_image")}</span>}</div>
      {p.images.length > 1 && <ul>{p.images.map((x, i) => <li key={x.mediaId}><button aria-label={t("product.image", { n: i + 1 })} aria-pressed={i === img} onClick={() => setImg(i)}><img src={x.url} alt="" /></button></li>)}</ul>}</div>
    <div className="buy">
      <Link className="by" to={`/s/${p.store.slug}`}>{p.store.name}</Link>
      <h1>{pick(p.title, lang)}</h1>
      <div aria-live="polite">{v ? <><p className="price">{formatMoney(v.price, lang)}{v.compareAt && <s><span className="sr">{t("product.was")} </span>{formatMoney(v.compareAt, lang)}</s>}</p><p className={v.inStock ? "yes" : "out"}>{t(v.inStock ? "product.in_stock" : "product.out")}</p></> : <p className="out">{t("product.no_combo")}</p>}</div>
      {names.map((n) => <fieldset key={n} className="opts"><legend>{n}</legend>{[...new Set(p.variants.map((x) => x.options[n]).filter(Boolean))].map((val) => <label key={val}><input type="radio" name={n} checked={sel[n] === val} onChange={() => choose(n, val)} /><span>{val}</span></label>)}</fieldset>)}
      <p className="note">{t("product.no_orders")}</p>
      {about && <p className="about">{about}</p>}
      <Link className="btn" to={`/s/${p.store.slug}`}>{t("product.visit")}</Link>
    </div>
  </article>;
}
