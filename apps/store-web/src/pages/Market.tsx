import { useState, type CSSProperties } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { endpoints as E } from "@whsto/store-api";
import { distanceText, kmBetween, pick, placeLabel, rough } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useT } from "../lib/i18n";
import { usePlace } from "../lib/place";
import { countries, countryName, useLoad, usePages } from "../lib/util";
import { PlaceDialog } from "../Places";
import { ProductGrid } from "../ProductGrid";
import { Shopfront } from "../Shopfront";
import { Icon, Load, More, useTitle } from "../ui";

const at = (i: number) => ({ "--i": Math.min(i, 7) }) as CSSProperties;
export default function Market() {
  const { t, lang } = useT(), [sp, setSp] = useSearchParams(), { place } = usePlace(), [asking, setAsking] = useState(false);
  const q = sp.get("q")?.slice(0, 100) || undefined, categoryId = sp.get("category") || undefined, country = sp.get("country") || undefined;
  const near = sp.get("near") === "1" && place ? place : null, pos = near ? rough(near) : {}, key = JSON.stringify([q, categoryId, country, pos]);
  useTitle(q ? t("market.results", { q }) : undefined);
  const cats = useLoad("cats", () => store.call(E.categories, {}));
  const stores = usePages(`s${JSON.stringify([q, country, pos])}`, (cursor) => store.call(E.marketplaceStores, { query: { q, country, ...pos, cursor, limit: 12 } }));
  const items = usePages(`p${key}`, (cursor) => store.call(E.marketplaceProducts, { query: { q, categoryId, country, ...pos, cursor, limit: 24 } }));
  const set = (k: string, v: string) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; });
  const filtered = !!(q || categoryId || country), empty = !!stores.data && !stores.data.items.length && !filtered && !near, here = near ? placeLabel(near, lang) : "";
  return <>
    <section className="street" aria-labelledby="street-h">
      <div className="wrap sky"><h1 id="street-h">{q ? t("market.results", { q }) : near ? t("market.near_stores", { place: here }) : stores.data || stores.error ? t(empty ? "market.first" : "market.lead") : "\u00a0"}</h1>
        <div className="sort" role="group" aria-label={t("market.sort")}><button aria-pressed={!near} onClick={() => set("near", "")}>{t("market.newest")}</button><button aria-pressed={!!near} onClick={() => (place ? set("near", "1") : setAsking(true))}><Icon name="pin" />{t("market.nearest")}</button></div></div>
      <Load of={stores}>{(d) => d.items.length ? <ul className="row">{d.items.map((s, i) => <li key={s.id} style={at(i)}><Shopfront store={s} to={`/s/${s.slug}`} place={near && s.location ? distanceText(t, kmBetween(near, s.location)) : countryName(s.country, lang)} /></li>)}
          {d.nextCursor && <li className="next"><button className="btn" disabled={stores.busy} onClick={() => void stores.more()}>{t("c.more")}</button></li>}</ul>
        : near ? <p className="wrap none">{t("market.no_near")}</p> : filtered ? <p className="wrap none">{t("market.no_stores")}</p> : <FirstShop />}</Load>
      <div className="pavement" />
    </section>
    <section className="wrap" aria-labelledby="prod-h">
      <div className="bar"><h2 id="prod-h">{near ? t("market.near_products", { place: here }) : t("market.products")}</h2>
        <select aria-label={t("market.country")} value={country ?? ""} onChange={(e) => set("country", e.target.value)}><option value="">{t("market.everywhere")}</option>{countries(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
      {!!cats.data?.items.length && <div className="cats" role="group" aria-label={t("prod.category")}><button aria-pressed={!categoryId} onClick={() => set("category", "")}>{t("market.all")}</button>{cats.data.items.map((c) => <button key={c.id} aria-pressed={categoryId === c.id} onClick={() => set("category", c.id)}>{pick(c.name, lang)}</button>)}</div>}
      <Load of={items}>{(d) => d.items.length ? <ProductGrid items={d.items} showStore from={near} /> : <div className="empty"><p>{t(near ? "market.no_near" : filtered ? "market.no_results" : "market.no_products")}</p>{filtered && <button className="btn" onClick={() => setSp({})}>{t("market.clear")}</button>}</div>}</Load>
      <More of={items} />
    </section>
    {asking && <PlaceDialog close={() => setAsking(false)} done={() => set("near", "1")} />}
  </>;
}
/** شارع لم يفتح فيه أحد بعد: محلات مغلقة، وواحد مضاء ينتظر صاحبه */
function FirstShop() {
  const { t } = useT(), shut = (slug: string, accent: string, i: number) => <li key={slug} style={at(i)} aria-hidden="true"><Shopfront shut store={{ slug, name: " ", theme: { template: "classic", accent }, logoUrl: null, coverUrl: null }} /></li>;
  return <ul className="row lone">{shut("a", "#0b6e4f", 0)}{shut("b", "#b3261e", 0)}
    <li style={at(1)}><Shopfront store={{ slug: "x", name: t("sell.name_sample"), theme: { template: "classic", accent: "#5b34c4" }, logoUrl: null, coverUrl: null }} /></li>
    <li className="invite"><Link className="btn gold" to="/sell/new">{t("market.open_store")}</Link></li>{shut("c", "#0f5c8c", 0)}</ul>;
}
