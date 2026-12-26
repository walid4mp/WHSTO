import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { endpoints as E, StoreApiError } from "@whsto/store-api";
import { pick } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useT } from "../lib/i18n";
import { countryName, useLoad, usePages } from "../lib/util";
import { ProductGrid } from "../ProductGrid";
import { Report } from "../Report";
import { frontStyle } from "../Shopfront";
import { Icon, Load, More, useTitle } from "../ui";

export default function StorePage() {
  const slug = useParams().slug!, nav = useNavigate(), { t, lang } = useT(), [q, setQ] = useState(""), [typed, setTyped] = useState("");
  const l = useLoad(slug, () => store.call(E.storeBySlug, { params: { slug } }));
  const items = usePages(`${slug}|${q}`, (cursor) => store.call(E.storeProducts, { params: { slug }, query: { q: q || undefined, cursor, limit: 24 } }));
  const moved = l.data?.movedTo;
  useEffect(() => { if (moved) nav(`/s/${moved}`, { replace: true }); }, [moved]);
  useEffect(() => { setQ(""); setTyped(""); }, [slug]);
  useTitle(l.data?.store.name);
  if (l.error instanceof StoreApiError && (l.error.status === 404 || l.error.status === 400)) return <div className="empty"><h1>{t("store.gone")}</h1><Link className="btn" to="/">{t("c.go_market")}</Link></div>;
  return <Load of={l}>{({ store: s }) => {
    const about = pick(s.description, lang, s.defaultLocale);
    return <div className={`shop ${s.theme.template}`} style={frontStyle(s)}>
      <header className="facade">
        {s.coverUrl && <img className="cover" src={s.coverUrl} alt="" />}
        <div className="wrap">{s.logoUrl && <img className="logo" src={s.logoUrl} alt="" />}<h1>{s.name}</h1><p>{countryName(s.country, lang)}</p></div>
        <span className="awning" aria-hidden="true" />
      </header>
      <div className="wrap">
        {about && <p className="about">{about}</p>}
        <div className="bar"><h2>{t("store.products")}</h2>
          <form role="search" className="find" onSubmit={(e) => { e.preventDefault(); setQ(typed.trim()); }}><input type="search" maxLength={100} aria-label={t("store.search")} placeholder={t("store.search")} value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value) setQ(""); }} /><button aria-label={t("nav.search_go")}><Icon name="search" /></button></form></div>
        <Load of={items}>{(d) => d.items.length ? <ProductGrid items={d.items} /> : <div className="empty"><p>{t(q ? "market.no_results" : "store.empty")}</p></div>}</Load>
        <More of={items} />
        <p className="more"><Report label={t("report.store")} storeId={s.id} /></p>
      </div>
    </div>;
  }}</Load>;
}
