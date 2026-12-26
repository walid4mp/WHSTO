import { Link, useSearchParams } from "react-router-dom";
import { endpoints as E } from "@whsto/store-api";
import { pick } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useT } from "../lib/i18n";
import { countries, countryName, useLoad, usePages } from "../lib/util";
import { ProductGrid } from "../ProductGrid";
import { Shopfront } from "../Shopfront";
import { Load, More, useTitle } from "../ui";

export default function Market() {
  const { t, lang } = useT(), [sp, setSp] = useSearchParams();
  const q = sp.get("q")?.slice(0, 100) || undefined, categoryId = sp.get("category") || undefined, country = sp.get("country") || undefined, key = JSON.stringify([q, categoryId, country]);
  useTitle(q ? t("market.results", { q }) : undefined);
  const cats = useLoad("cats", () => store.call(E.categories, {}));
  const stores = usePages(`s${JSON.stringify([q, country])}`, (cursor) => store.call(E.marketplaceStores, { query: { q, country, cursor, limit: 12 } }));
  const items = usePages(`p${key}`, (cursor) => store.call(E.marketplaceProducts, { query: { q, categoryId, country, cursor, limit: 24 } }));
  const set = (k: string, v: string) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; });
  const filtered = !!(q || categoryId || country);
  return <>
    <section className="street" aria-labelledby="street-h">
      <div className="wrap"><h1 id="street-h">{q ? t("market.results", { q }) : t("market.lead")}</h1></div>
      <Load of={stores}>{(d) => d.items.length ? <ul className="row">{d.items.map((s) => <li key={s.id}><Shopfront store={s} to={`/s/${s.slug}`} place={countryName(s.country, lang)} /></li>)}
          {d.nextCursor && <li className="next"><button className="btn" disabled={stores.busy} onClick={() => void stores.more()}>{t("c.more")}</button></li>}</ul>
        : !filtered ? <div className="row lone"><Shopfront store={{ slug: "x", name: t("sell.name_sample"), theme: { template: "classic", accent: "#5b34c4" }, logoUrl: null, coverUrl: null }} /><div><p>{t("market.no_stores")}</p><Link className="btn main" to="/sell/new">{t("market.open_store")}</Link></div></div> : <p className="wrap none">{t("market.no_stores")}</p>}</Load>
      <div className="pavement" />
    </section>
    <section className="wrap" aria-labelledby="prod-h">
      <div className="bar"><h2 id="prod-h">{t("market.products")}</h2>
        {!!cats.data?.items.length && <select aria-label={t("prod.category")} value={categoryId ?? ""} onChange={(e) => set("category", e.target.value)}><option value="">{t("market.all")}</option>{cats.data.items.map((c) => <option key={c.id} value={c.id}>{pick(c.name, lang)}</option>)}</select>}
        <select aria-label={t("market.country")} value={country ?? ""} onChange={(e) => set("country", e.target.value)}><option value="">{t("market.everywhere")}</option>{countries(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
      </div>
      <Load of={items}>{(d) => d.items.length ? <ProductGrid items={d.items} showStore /> : <div className="empty"><p>{t(filtered ? "market.no_results" : "market.no_products")}</p>{filtered && <button className="btn" onClick={() => setSp({})}>{t("market.clear")}</button>}</div>}</Load>
      <More of={items} />
    </section>
  </>;
}
