import { Link } from "react-router-dom";
import { endpoints as E } from "@whsto/store-api";
import { store } from "../lib/api";
import { useFavorites } from "../lib/favorites";
import { useT } from "../lib/i18n";
import { useLoad } from "../lib/util";
import { ProductGrid } from "../ProductGrid";
import { Load, useTitle } from "../ui";

export default function Favorites() {
  const { t } = useT(), l = useLoad("fav", () => store.call(E.favorites, {})), { has } = useFavorites(); useTitle(t("fav.title"));
  return <div className="wrap"><h1>{t("fav.title")}</h1><Load of={l}>{(d) => { const items = d.items.filter((p) => has(p.id)); return items.length ? <ProductGrid items={items} showStore /> : <div className="empty"><p>{t("fav.empty")}</p><Link className="btn" to="/">{t("c.go_market")}</Link></div>; }}</Load></div>;
}
