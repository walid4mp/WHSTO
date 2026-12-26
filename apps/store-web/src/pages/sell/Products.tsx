import { useState } from "react";
import { Link } from "react-router-dom";
import { can, endpoints as E, formatMoney } from "@whsto/store-api";
import { pick } from "@whsto/store-shared";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { usePages } from "../../lib/util";
import { Icon, Load, More } from "../../ui";
import type { Panel } from "./Manage";

const ST = ["draft", "active", "archived"] as const;
export default function Products({ s, locked, lang }: Panel) {
  const { t } = useT(), [q, setQ] = useState(""), [typed, setTyped] = useState(""), [status, setStatus] = useState<"" | (typeof ST)[number]>("");
  const l = usePages(JSON.stringify([s.id, q, status]), (cursor) => store.call(E.merchantProducts, { params: { storeId: s.id }, query: { q: q || undefined, status: status || undefined, cursor } }));
  return <><div className="bar">
      <form role="search" className="find" onSubmit={(e) => { e.preventDefault(); setQ(typed.trim()); }}><input type="search" maxLength={100} aria-label={t("prod.search")} placeholder={t("prod.search")} value={typed} onChange={(e) => { setTyped(e.target.value); if (!e.target.value) setQ(""); }} /><button aria-label={t("nav.search_go")}><Icon name="search" /></button></form>
      <select aria-label={t("prod.any_status")} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="">{t("prod.any_status")}</option>{ST.map((x) => <option key={x} value={x}>{t(`prod.status.${x}`)}</option>)}</select>
      {!locked && can(s.role, "products.write") && <Link className="btn main" to="new"><Icon name="plus" />{t("prod.new")}</Link>}</div>
    <Load of={l}>{(d) => d.items.length ? <ul className="lines goods">{d.items.map((p) => {
      const v = p.variants.filter((x) => x.active), stock = v.every((x) => x.trackStock) ? v.reduce((n, x) => n + x.stock, 0) : null, low = v.length ? Math.min(...v.map((x) => x.price.amount)) : null;
      return <li key={p.id}><Link to={p.id}><span className="ph">{p.images[0] && <img src={p.images[0].url} alt="" loading="lazy" />}</span><span><b>{pick(p.title, lang, s.defaultLocale)}</b>
        <small>{low !== null && formatMoney({ amount: low, currency: s.currency }, lang)}{stock !== null && <span className={stock ? "" : "out"}>{stock ? t("prod.on_hand", { n: stock }) : t("product.out")}</span>}</small></span>
        <span className={`tag ${p.moderation === "removed" ? "bad" : p.status}`}>{p.moderation === "removed" ? t("prod.removed", { reason: p.moderationReason ?? "" }) : t(`prod.status.${p.status}`)}</span></Link></li>;
    })}</ul> : <div className="empty"><p>{t(q || status ? "market.no_results" : "prod.empty")}</p></div>}</Load><More of={l} /></>;
}
