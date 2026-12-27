import type { CSSProperties } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { endpoints as E, SORTS } from "@whsto/store-api";
import { BROWSE, browseQuery, distanceText, kmBetween, pick, placeLabel, rough, type Browse } from "@whsto/store-shared";
import { BrowseBar, CategoryDots } from "../Browse";
import { store } from "../lib/api";
import { useT } from "../lib/i18n";
import { usePlace } from "../lib/place";
import { countries, countryName, useLoad, usePages } from "../lib/util";
import { ProductGrid, RailSection } from "../ProductGrid";
import { Shopfront } from "../Shopfront";
import { Load, More, useTitle } from "../ui";

const at = (i: number) => ({ "--i": Math.min(i, 7) }) as CSSProperties;
/** الترتيب والتصفية في الرابط: زر الرجوع والمشاركة يعملان */
function useBrowse(): [Browse, URLSearchParams, (b: Browse) => void, (k: string, v: string) => void] {
  const [sp, setSp] = useSearchParams(), { place } = usePlace(), s = sp.get("sort"), on = (k: string) => sp.get(k) === "1", num = (k: string) => (sp.get(k) ?? "").slice(0, 12);
  const b: Browse = { sort: on("near") && place ? "near" : SORTS.find((x) => x === s) ?? BROWSE.sort, min: num("min"), max: num("max"), sale: on("sale"), stock: on("stock"), stars: on("stars") };
  const put = (e: Record<string, string>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(e)) if (v) n.set(k, v); else n.delete(k); return n; }, { preventScrollReset: true }), flag = (v: boolean) => (v ? "1" : "");
  return [b, sp, (x) => put({ near: flag(x.sort === "near"), sort: x.sort === "near" || x.sort === "new" ? "" : x.sort, min: x.min.trim(), max: x.max.trim(), sale: flag(x.sale), stock: flag(x.stock), stars: flag(x.stars) }), (k, v) => put({ [k]: v })];
}
export default function Market() {
  const { t, lang } = useT(), { place } = usePlace(), [b, sp, setB, set] = useBrowse();
  const q = sp.get("q")?.slice(0, 100) || undefined, categoryId = sp.get("category") || undefined, country = sp.get("country") || undefined, near = b.sort === "near" ? place : null, pos = near ? rough(near) : {};
  const f = { ...browseQuery(b, "DZD", near && rough(near)), q, categoryId, country }, home = !q && !categoryId && !country && !b.sale && !b.stock && !b.stars && !b.min && !b.max, filtered = !home;
  const cats = useLoad("cats", () => store.call(E.categories, {})), cat = cats.data?.items.find((x) => x.id === categoryId), subs = cats.data?.items.filter((x) => x.parentId === categoryId && categoryId) ?? [];
  const stores = usePages(`s${JSON.stringify([q, country, pos])}`, (cursor) => store.call(E.marketplaceStores, { query: { q, country, ...pos, cursor, limit: 12 } }));
  const items = usePages(`p${JSON.stringify(f)}`, (cursor) => store.call(E.marketplaceProducts, { query: { ...f, cursor, limit: 24 } }));
  const deals = useLoad(home ? "deals" : "-", async () => (home ? store.call(E.marketplaceProducts, { query: { sale: "1", stock: "1", limit: 12 } }) : null)), top = useLoad(home ? "top" : "-", async () => (home ? store.call(E.marketplaceProducts, { query: { sort: "rating", stars: 4, limit: 12 } }) : null));
  const here = near ? placeLabel(near, lang) : "", title = q ? t("market.results", { q }) : cat ? pick(cat.name, lang) : b.sale ? t("home.deals") : near ? t("market.near_products", { place: here }) : t("home.for_you"), empty = home && !near && !!stores.data && !stores.data.items.length;
  useTitle(q || cat || b.sale ? title : undefined);
  const row = (d: NonNullable<typeof stores.data>) => <ul className="row">{d.items.map((s, i) => <li key={s.id} style={at(i)}><Shopfront store={s} to={`/s/${s.slug}`} place={near && s.location ? distanceText(t, kmBetween(near, s.location)) : countryName(s.country, lang)} /></li>)}{d.nextCursor && <li className="next"><button className="btn" disabled={stores.busy} onClick={() => void stores.more()}>{t("c.more")}</button></li>}</ul>;
  const street = <section className="street" aria-labelledby="street-h"><div className="wrap sky"><h1 id="street-h">{near ? t("market.near_stores", { place: here }) : stores.data || stores.error ? t(empty ? "market.first" : "market.lead") : "\u00a0"}</h1></div>
    <Load of={stores}>{(d) => d.items.length ? row(d) : near ? <p className="wrap none">{t("market.no_near")}</p> : <FirstShop />}</Load><div className="pavement" /></section>;
  return <div className="market">
    <div className="hang" aria-hidden="true"><span className="awning" /></div>
    {!!cats.data?.items.length && <div className="wrap"><CategoryDots items={cats.data.items} current={cat?.parentId ?? categoryId} /></div>}
    {home && <><RailSection title={t("home.deals")} all="/?sale=1" items={deals.data?.items ?? []} />{street}<RailSection title={t("home.top")} all="/?sort=rating&stars=1" items={top.data?.items ?? []} /></>}
    {filtered && !!q && !!stores.data?.items.length && <section className="street slim" aria-label={t("search.stores")}>{row(stores.data)}</section>}
    <section className="wrap sect" aria-labelledby="prod-h">
      <div className="shead">{home ? <h2 id="prod-h">{title}</h2> : <h1 id="prod-h">{title}</h1>}<select aria-label={t("market.country")} value={country ?? ""} onChange={(e) => set("country", e.target.value)}><option value="">{t("market.everywhere")}</option>{countries(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
      {!!subs.length && <div className="cats" role="group" aria-label={t("prod.category")}>{subs.map((c) => <button key={c.id} onClick={() => set("category", c.id)}>{pick(c.name, lang)}</button>)}</div>}
      <BrowseBar market currency="DZD" value={b} onChange={setB} />
      <Load of={items}>{(d) => d.items.length ? <ProductGrid items={d.items} showStore from={near} /> : <div className="empty"><p>{t(near ? "market.no_near" : cat && !q && !country ? "cats.empty" : filtered ? "market.no_results" : "market.no_products")}</p>{(filtered || near) && <Link className="btn" to="/">{t("market.clear")}</Link>}</div>}</Load>
      <More of={items} />
    </section>
  </div>;
}
/** شارع لم يفتح فيه أحد بعد: محلات مغلقة، وواحد مضاء ينتظر صاحبه */
function FirstShop() {
  const { t } = useT(), shut = (slug: string, accent: string, i: number) => <li key={slug} style={at(i)} aria-hidden="true"><Shopfront shut store={{ slug, name: " ", theme: { template: "classic", accent }, logoUrl: null, coverUrl: null }} /></li>;
  return <ul className="row lone">{shut("a", "#0b6e4f", 0)}{shut("b", "#b3261e", 0)}
    <li style={at(1)}><Shopfront store={{ slug: "x", name: t("sell.name_sample"), theme: { template: "classic", accent: "#5b34c4" }, logoUrl: null, coverUrl: null }} /></li>
    <li className="invite"><Link className="btn gold" to="/sell/new">{t("market.open_store")}</Link></li>{shut("c", "#0f5c8c", 0)}</ul>;
}
