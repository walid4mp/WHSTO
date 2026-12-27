import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { endpoints as E, StoreApiError, type PublicRate, type PublicStore } from "@whsto/store-api";
import { BROWSE, browseQuery, distanceText, join, kmBetween, mapLink, pick } from "@whsto/store-shared";
import { BrowseBar } from "../Browse";
import { store } from "../lib/api";
import { useT } from "../lib/i18n";
import { useDz, usePlace } from "../lib/place";
import { countryName, useAction, useLoad, usePages } from "../lib/util";
import { ProductGrid } from "../ProductGrid";
import { Reviews, Score } from "../Reviews";
import { Report } from "../Report";
import { frontStyle } from "../Shopfront";
import { Icon, Load, More, useTitle, useToast } from "../ui";

export default function StorePage() {
  const slug = useParams().slug!, nav = useNavigate(), { t } = useT(), [q, setQ] = useState(""), [typed, setTyped] = useState(""), [b, setB] = useState(BROWSE);
  const l = useLoad(slug, () => store.call(E.storeBySlug, { params: { slug } }));
  const { currency: _one, ...f } = browseQuery(b, l.data?.store.currency ?? "DZD"); // متجر واحد = عملة واحدة
  const items = usePages(JSON.stringify([slug, q, f]), (cursor) => store.call(E.storeProducts, { params: { slug }, query: { ...f, q: q || undefined, cursor, limit: 24 } }));
  const moved = l.data?.movedTo;
  useEffect(() => { if (moved) nav(`/s/${moved}`, { replace: true }); }, [moved]);
  useEffect(() => { setQ(""); setTyped(""); setB(BROWSE); }, [slug]);
  useTitle(l.data?.store.name);
  if (l.error instanceof StoreApiError && (l.error.status === 404 || l.error.status === 400)) return <div className="empty"><h1>{t("store.gone")}</h1><Link className="btn" to="/">{t("c.go_market")}</Link></div>;
  return <Load of={l}>{({ store: s, products, delivery }) => <div className={`shop ${s.theme.template}`} style={frontStyle(s)}>
      <header className={s.coverUrl ? "stage" : "stage bare"}>
        {s.coverUrl && <img className="cover" src={s.coverUrl} alt="" />}
        <span className="awning" aria-hidden="true" />
        <div className="wrap"><span className="logo" aria-hidden="true">{s.logoUrl ? <img src={s.logoUrl} alt="" /> : [...s.name.trim()][0]}</span><div><h1>{s.name}</h1><Where s={s} short /></div></div>
      </header>
      <div className="wrap">
        <Profile s={s} products={products} delivery={delivery} />
        <div className="bar"><h2>{t("store.products")}</h2>
          <form role="search" className="find" onSubmit={(e) => { e.preventDefault(); setQ(typed.trim()); }}><input type="search" maxLength={100} aria-label={t("store.search")} placeholder={t("store.search")} value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value) setQ(""); }} /><button aria-label={t("nav.search_go")}><Icon name="search" /></button></form></div>
        <BrowseBar currency={s.currency} value={b} onChange={setB} />
        <Load of={items}>{(d) => d.items.length ? <ProductGrid items={d.items} /> : <div className="empty"><p>{t(q || b !== BROWSE ? "market.no_results" : "store.empty")}</p>{(q || b !== BROWSE) && <button className="btn" onClick={() => { setQ(""); setTyped(""); setB(BROWSE); }}>{t("market.clear")}</button>}</div>}</Load>
        <More of={items} />
        <Reviews of={{ slug: s.slug }} />
        <p className="more"><Report label={t("report.store")} storeId={s.id} /></p>
      </div>
    </div>}</Load>;
}
/** «باب الزوار، الجزائر» والمسافة إن عُرف مكان الزائر */
function Where({ s, short }: { s: PublicStore; short?: boolean }) {
  const { t, lang } = useT(), dz = useDz(), { place } = usePlace(), l = s.location, name = l?.commune ? dz?.communeLabel(l.commune, lang) : countryName(s.country, lang);
  return <p>{name}{place && l && <> <span className="away">{t("store.away", { d: distanceText(t, kmBetween(place, l)) })}</span></>}{!short && l?.note && <><br />{l.note}</>}</p>;
}
function Profile({ s, products, delivery }: { s: PublicStore; products: number; delivery: PublicRate[] }) {
  const { t, lang } = useT(), dz = useDz(), toast = useToast(), about = pick(s.description, lang, s.defaultLocale), l = s.location;
  const share = useAction(async () => {
    const url = `${location.origin}/s/${s.slug}`;
    if (navigator.share) { await navigator.share({ title: s.name, url }).catch((e) => { if (e?.name !== "AbortError") throw e; }); return; }
    await navigator.clipboard.writeText(url); toast(t("store.copied"));
  });
  const to = dz?.deliveryPlaces(delivery, lang, t), abroad = [...new Set(delivery.flatMap((r) => r.countries))].filter((c) => c !== "DZ").map((c) => countryName(c, lang));
  const names = to ? [...to.names.slice(0, 6), to.names.length > 6 && t("store.more_places", { n: to.names.length - 6 }), ...abroad.slice(0, 4)] : [];
  return <section className="profile" aria-label={t("store.about")}>
    <div className="bio">{about && <p className="about">{about}</p>}
      <div className="acts"><Link className="btn main" to={`/chats/${s.id}`}><Icon name="chat" />{t("store.message")}</Link>
        {l?.exact && <a className="btn" href={mapLink(l)} target="_blank" rel="noopener noreferrer"><Icon name="pin" />{t("store.directions")}</a>}
        <button className="btn" onClick={() => void share.run()}><Icon name="share" />{t("store.share")}</button></div></div>
    <dl>{s.rating.count > 0 && <div><dt>{t("sell.tab.reviews")}</dt><dd><Score value={s.rating.average} count={s.rating.count} /></dd></div>}<div><dt>{t("store.count")}</dt><dd>{new Intl.NumberFormat(lang === "ar" ? "ar-DZ" : lang).format(products)}</dd></div>
      <div><dt>{t("store.since")}</dt><dd>{new Intl.DateTimeFormat(lang === "ar" ? "ar-DZ" : lang, { month: "long", year: "numeric" }).format(new Date(s.createdAt))}</dd></div>
      {l && <div><dt>{t("store.where")}</dt><dd><Where s={s} /></dd></div>}
      <div><dt>{t("store.delivers")}</dt><dd>{delivery.some((r) => !r.countries.length) ? t("ship.everywhere") : names.some(Boolean) ? join(names, lang) : t("store.no_delivery")}</dd></div></dl>
  </section>;
}
