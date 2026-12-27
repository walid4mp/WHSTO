import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { formatMoney, type PublicProduct } from "@whsto/store-api";
import { cardOf, distanceText, kmBetween, pick, short } from "@whsto/store-shared";
import { useCart } from "./lib/cart";
import { Heart } from "./lib/favorites";
import { useT } from "./lib/i18n";
import { useAction } from "./lib/util";
import { Score } from "./Reviews";
import { Icon, useToast } from "./ui";

type Near = { lat: number; lng: number } | null;
/** بطاقة منتج: صورة كبيرة، ثم السعر أوضح ما فيها. لا تعرض رقماً أو خصماً غير حقيقي */
function Card({ p, showStore, from, small }: { p: PublicProduct; showStore?: boolean; from?: Near; small?: boolean }) {
  const { t, lang } = useT(), toast = useToast(), nav = useNavigate(), { add } = useCart(), { low, varies, off, stock, quick } = cardOf(p), title = pick(p.title, lang);
  const go = useAction(async () => { try { await add(quick!.id, 1); toast(t("product.added")); } catch { nav(`/p/${p.id}`); } });
  return <li className="pcard"><Link to={`/p/${p.id}`}>
      <span className="ph">{p.images[0] ? <img src={p.images[0].url} alt="" loading="lazy" /> : <Icon name="image" />}{!stock && <strong>{t("product.out")}</strong>}{!!off && <em><bdi dir="ltr">-{off}%</bdi></em>}</span>
      <span className="ttl">{title}</span>
      {low && <span className={off ? "price off" : "price"}>{varies ? t("product.from", { price: formatMoney(low.price, lang) }) : formatMoney(low.price, lang)}{!!off && <s><span className="sr">{t("product.was")} </span>{formatMoney(low.compareAt!, lang)}</s>}</span>}
      {!small && (p.rating.count > 0 || p.sold > 0) && <span className="meta"><Score value={p.rating.average} />{p.sold > 0 && <span>{t("product.sold", { n: short(p.sold) })}</span>}</span>}
      {showStore && !small && <span className="by">{p.store.name}{from && p.store.location && <span>{distanceText(t, kmBetween(from, p.store.location))}</span>}</span>}
    </Link>{!small && <Heart id={p.id} />}{quick && !small && <button className="quick" aria-label={t("product.quick", { name: title })} disabled={go.busy} aria-busy={go.busy} onClick={() => void go.run()}><Icon name="cart" /></button>}</li>;
}
export const ProductGrid = ({ items, showStore, from }: { items: PublicProduct[]; showStore?: boolean; /** لعرض المسافة */ from?: Near }) => <ul className="grid">{items.map((p) => <Card key={p.id} {...{ p, showStore, from }} />)}</ul>;
/** قسم بشريط أفقي من المنتجات */
export function RailSection({ title, all, items, children }: { title: string; all?: string; items?: PublicProduct[]; children?: ReactNode }) {
  const { t } = useT();
  return items && !items.length ? null : <section className="wrap sect"><div className="shead"><h2>{title}</h2>{all && <Link to={all}>{t("home.all")}<Icon name="next" /></Link>}</div>{items ? <ul className="rail">{items.map((p) => <Card key={p.id} p={p} small />)}</ul> : children}</section>;
}
