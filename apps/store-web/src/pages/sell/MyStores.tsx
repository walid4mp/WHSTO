import { Link } from "react-router-dom";
import { endpoints as E } from "@whsto/store-api";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useLoad } from "../../lib/util";
import { Shopfront } from "../../Shopfront";
import { Icon, Load, useTitle } from "../../ui";

export default function MyStores() {
  const { t } = useT(), l = useLoad("mine", () => store.call(E.myStores, {})); useTitle(t("sell.title"));
  return <div className="wrap"><div className="bar"><h1>{t("sell.title")}</h1><Link className="btn main" to="/sell/new"><Icon name="plus" />{t("sell.new")}</Link></div>
    <Load of={l}>{(d) => d.items.length ? <ul className="mine">{d.items.map((s) => <li key={s.id}><Shopfront store={s} to={`/sell/${s.id}`} place={`${t(`role.${s.role}`)} (${t(`sell.status.${s.status}`)})`} /></li>)}</ul> : <div className="empty"><p>{t("sell.empty")}</p></div>}</Load></div>;
}
