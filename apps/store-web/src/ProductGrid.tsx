import { Link } from "react-router-dom";
import { formatMoney, type PublicProduct } from "@whsto/store-api";
import { distanceText, kmBetween, pick } from "@whsto/store-shared";
import { useT } from "./lib/i18n";

export function ProductGrid({ items, showStore, from }: { items: PublicProduct[]; showStore?: boolean; /** لعرض المسافة */ from?: { lat: number; lng: number } | null }) {
  const { t, lang } = useT();
  return <ul className="grid">{items.map((p) => {
    // السعر الأدنى بين المتوفر، وإلا بين الكل
    const pool = p.variants.some((v) => v.inStock) ? p.variants.filter((v) => v.inStock) : p.variants;
    const low = pool.reduce((a, b) => (b.price.amount < a.price.amount ? b : a), pool[0]), varies = pool.some((v) => v.price.amount !== low?.price.amount);
    const title = pick(p.title, lang), off = !varies && low?.compareAt ? Math.round((1 - low.price.amount / low.compareAt.amount) * 100) : 0;
    return <li key={p.id}><Link to={`/p/${p.id}`}>
      <span className="ph">{p.images[0] ? <img src={p.images[0].url} alt="" loading="lazy" /> : <span>{t("product.no_image")}</span>}{off > 0 && <em>{t("product.off", { n: off })}</em>}</span>
      <span className="ttl">{title}</span>
      {low && <span className="price">{varies ? t("product.from", { price: formatMoney(low.price, lang) }) : formatMoney(low.price, lang)}{!varies && low.compareAt && <s><span className="sr">{t("product.was")} </span>{formatMoney(low.compareAt, lang)}</s>}</span>}
      {!p.variants.some((v) => v.inStock) && <span className="out">{t("product.out")}</span>}
      {showStore && <span className="by">{p.store.name}{from && p.store.location && <span>{distanceText(t, kmBetween(from, p.store.location))}</span>}</span>}
    </Link></li>;
  })}</ul>;
}
